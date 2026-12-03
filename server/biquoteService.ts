import { EventEmitter } from 'node:events';
import * as signalR from '@microsoft/signalr';
import {
  BiQuoteSubscriptionStateSchema,
  BiQuoteSymbolMetaSchema,
  DEFAULT_FRESHNESS_POLICY,
  TIMEFRAME_MAP,
  type BiQuoteSymbolMeta,
  type ConnectionHealth,
  type FreshnessPolicy,
  type FreshnessPolicyUpdateInput,
  type MarketSnapshotPayload,
  type NormalizedCandle,
  type NormalizedTick,
  type TimeframeKey,
  type TransportType,
} from '../src/shared/marketTypes.ts';
import {
  applyTickToCandles,
  evaluateFreshnessStatus,
  normalizeOhlcResponse,
  validateAndNormalizeTick,
} from './marketEngine.ts';
import { computeAllIndicators } from '../src/shared/indicators.ts';
import type {
  FullIndicatorEvaluation,
  IndicatorBarInput,
  IndicatorParams,
  MultiTimeframeIndicatorRow,
} from '../src/shared/indicatorTypes.ts';
import { evaluate200Methods } from '../src/shared/analysis200Registry.ts';
import type {
  Analysis200Evaluation,
  EconomicCalendarEvent,
  ExternalAssetSummary,
  MacroCrossMarketContext,
  SmcEvaluation,
} from '../src/shared/analysisTypes.ts';
import type {
  GeminiAnalystBriefing,
  GoldNewsIntelligencePayload,
} from '../src/shared/newsTypes.ts';
import type {
  AiProviderId,
  AndroidOverlaySettings,
  MultiAiConfig,
  MultiAiOrchestratorSnapshot,
  VoiceAnnouncementEvent,
  VoiceEventType,
  VoiceSettingsConfig,
} from '../src/shared/multiAiTypes.ts';
import { evaluateM1EntryDecision } from '../src/shared/signalEngine.ts';
import type {
  ExecutionEngineMode,
  MobileAgentActionCommand,
  MobileAgentObservation,
  MobileAgentStatus,
  MobileAgentUiNode,
  Mt5BridgeStatus,
  Mt5ExecutionMode,
  Mt5ExecutionReceipt,
  NewsBlackoutConfig,
  RiskManagementConfig,
  SignalAuditRecord,
  SignalDecisionSnapshot,
} from '../src/shared/signalTypes.ts';
import { evaluateSmcAndStructure } from '../src/shared/smcEngine.ts';
import { AdminAuthService } from './adminAuth.ts';
import { CredentialVault } from './credentialVault.ts';
import { generateGoldAnalystBriefing } from './geminiAnalyst.ts';
import { observeMt5Screen } from './geminiVisionAgent.ts';
import { MobileAgentService } from './mobileAgentService.ts';
import { Mt5ExecutionService } from './mt5Service.ts';
import { MultiAIOrchestrator } from './multiAiOrchestrator.ts';
import { GoldNewsService } from './newsService.ts';
import { SignalAuditStore } from './signalAuditStore.ts';

const BIQUOTE_BASE = 'https://biquote.io';
const SYMBOL = 'XAUUSD';

function unavailableAsset(symbol: string): ExternalAssetSummary {
  return {
    symbol,
    available: false,
    mid: null,
    dayDiffPercent: null,
    timestamp: null,
    source: null,
    closes: [],
    barsTimestamp: null,
  };
}

function parseCalendarArray(raw: unknown): EconomicCalendarEvent[] {
  if (!Array.isArray(raw)) return [];
  const out: EconomicCalendarEvent[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    if (typeof rec.id !== 'string' || typeof rec.time !== 'string' || typeof rec.name !== 'string') {
      continue;
    }
    const imp =
      rec.importance === 'high' || rec.importance === 'medium' || rec.importance === 'low'
        ? rec.importance
        : 'medium';
    out.push({
      id: rec.id,
      eventId: typeof rec.eventId === 'string' ? rec.eventId : rec.id,
      time: rec.time,
      countryCode: typeof rec.countryCode === 'string' ? rec.countryCode : 'US',
      currency: typeof rec.currency === 'string' ? rec.currency : 'USD',
      name: rec.name,
      importance: imp,
      type: typeof rec.type === 'string' ? rec.type : 'indicator',
      actual: typeof rec.actual === 'number' && Number.isFinite(rec.actual) ? rec.actual : null,
      forecast: typeof rec.forecast === 'number' && Number.isFinite(rec.forecast) ? rec.forecast : null,
      previous: typeof rec.previous === 'number' && Number.isFinite(rec.previous) ? rec.previous : null,
      unit: typeof rec.unit === 'string' ? rec.unit : '',
      multiplier: typeof rec.multiplier === 'string' ? rec.multiplier : '',
      timeMode: typeof rec.timeMode === 'string' ? rec.timeMode : 'exact',
      sourceUrl: typeof rec.sourceUrl === 'string' ? rec.sourceUrl : null,
      source: typeof rec.source === 'string' ? rec.source : 'biquote',
    });
  }
  return out;
}

export class BiQuoteService extends EventEmitter {
  private policy: FreshnessPolicy = { ...DEFAULT_FRESHNESS_POLICY };
  private hubConnection: signalR.HubConnection | null = null;
  private transport: TransportType = 'offline';
  private isConnecting = true;
  private marketState: 'open' | 'closed' | 'unknown' = 'unknown';

  private symbolMeta: BiQuoteSymbolMeta | null = null;
  private symbolVerified = false;
  private xauusdInActiveList = false;

  private latestTick: NormalizedTick | null = null;
  private recentTicks: NormalizedTick[] = [];
  private candlesM1: NormalizedCandle[] = [];
  private candleGapsDetected = 0;

  private ticksReceived = 0;
  private duplicatesRejected = 0;
  private outOfOrderRejected = 0;
  private invalidPayloadsRejected = 0;
  private reconnectCount = 0;
  private restFallbackActive = false;
  private lastError: string | null = null;

  private restFallbackTimer: NodeJS.Timeout | null = null;
  private healthHeartbeatTimer: NodeJS.Timeout | null = null;
  private ohlcSyncTimer: NodeJS.Timeout | null = null;
  private signalEvalTimer: NodeJS.Timeout | null = null;
  private ohlcCache = new Map<TimeframeKey, { fetchedAt: number; candles: NormalizedCandle[] }>();
  private macroCache: { fetchedAt: number; data: MacroCrossMarketContext } | null = null;
  private mtfCache: { fetchedAt: number; rows: MultiTimeframeIndicatorRow[] } | null = null;
  private auditStore = new SignalAuditStore();
  private newsService = new GoldNewsService();
  private mt5 = new Mt5ExecutionService();
  private mobileAgent = new MobileAgentService();
  readonly adminAuth = new AdminAuthService();
  readonly vault = new CredentialVault();
  private multiAi = new MultiAIOrchestrator({ vault: this.vault });
  private latestSignals = new Map<TimeframeKey, SignalDecisionSnapshot>();
  private activeConfirmedByTf = new Map<TimeframeKey, SignalDecisionSnapshot>();
  private announcedConfirmedAlertIds = new Set<string>();
  private lastHealthStatus: ConnectionHealth['status'] = 'CONNECTING';
  private lastConnectionAlertMs = 0;
  private autoExecutedAlertIds = new Set<string>();
  private started = false;

  async start(): Promise<void> {
    if (this.started) return;
    this.started = true;
    this.isConnecting = true;

    await this.verifySymbolAndActiveList();
    await this.fetchInitialRestSeed();
    await this.refreshM1Ohlc(300);
    await this.startSignalR();
    void this.multiAi.refreshCatalogs(false).catch(() => undefined);

    // Emit health evaluation every 1000ms so quoteAge updates continuously even if stream goes silent
    this.healthHeartbeatTimer = setInterval(() => {
      const health = this.getHealth();
      if (
        health.status === 'STALE' &&
        !this.restFallbackActive &&
        this.marketState !== 'closed'
      ) {
        this.enableRestFallback('Stream silent beyond block threshold');
      }
      this.checkHealthTransitionForVoice(health);
      this.emit('health', health);
    }, 1000);

    // Periodically reconcile M1 OHLC bars every 60s to prevent tick drift
    this.ohlcSyncTimer = setInterval(() => {
      void this.refreshM1Ohlc(300);
    }, 60_000);

    // Continuously evaluate M1 scalping engine & log non-repainting signals while connected
    void this.evaluateSignalDecision('M1').catch(() => undefined);
    this.signalEvalTimer = setInterval(() => {
      void this.evaluateSignalDecision('M1')
        .then((res) => {
          this.emit('signal', res);
        })
        .catch(() => undefined);
    }, 15_000);
  }

  async stop(): Promise<void> {
    if (this.restFallbackTimer) clearInterval(this.restFallbackTimer);
    if (this.healthHeartbeatTimer) clearInterval(this.healthHeartbeatTimer);
    if (this.ohlcSyncTimer) clearInterval(this.ohlcSyncTimer);
    if (this.signalEvalTimer) clearInterval(this.signalEvalTimer);
    this.restFallbackTimer = null;
    this.healthHeartbeatTimer = null;
    this.ohlcSyncTimer = null;
    this.signalEvalTimer = null;
    if (this.hubConnection) {
      try {
        await this.hubConnection.stop();
      } catch {
        // Ignore shutdown errors
      }
      this.hubConnection = null;
    }
    this.started = false;
  }

  getPolicy(): FreshnessPolicy {
    return { ...this.policy };
  }

  updatePolicy(input: FreshnessPolicyUpdateInput): FreshnessPolicy {
    const nextTarget =
      typeof input.targetLiveAgeMs === 'number' && input.targetLiveAgeMs >= 500
        ? Math.min(10_000, Math.round(input.targetLiveAgeMs))
        : this.policy.targetLiveAgeMs;
    const nextWarn =
      typeof input.warnAfterMs === 'number' && input.warnAfterMs >= 500
        ? Math.min(15_000, Math.round(input.warnAfterMs))
        : this.policy.warnAfterMs;
    const nextBlock =
      typeof input.blockSignalsAfterMs === 'number' && input.blockSignalsAfterMs >= nextWarn
        ? Math.min(30_000, Math.round(input.blockSignalsAfterMs))
        : Math.max(nextWarn, this.policy.blockSignalsAfterMs);

    this.policy = {
      targetLiveAgeMs: nextTarget,
      warnAfterMs: nextWarn,
      blockSignalsAfterMs: nextBlock,
    };
    this.emit('health', this.getHealth());
    return this.getPolicy();
  }

  async verifySymbolAndActiveList(): Promise<void> {
    try {
      const [metaRes, activeRes] = await Promise.all([
        fetch(`${BIQUOTE_BASE}/api/symbols/${SYMBOL}`),
        fetch(`${BIQUOTE_BASE}/api/active`),
      ]);

      if (metaRes.ok) {
        const metaJson = await metaRes.json();
        const parsed = BiQuoteSymbolMetaSchema.safeParse(metaJson);
        if (parsed.success && parsed.data.name === SYMBOL && parsed.data.hasData) {
          this.symbolMeta = parsed.data;
          this.symbolVerified = true;
        }
      }

      if (activeRes.ok) {
        const activeList = (await activeRes.json()) as Array<{ name?: string }>;
        if (Array.isArray(activeList)) {
          this.xauusdInActiveList = activeList.some((item) => item?.name === SYMBOL);
        }
      }
    } catch (err) {
      this.lastError = `Symbol verification error: ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  private async fetchInitialRestSeed(): Promise<void> {
    try {
      // Try strict live endpoint first; fall back to allowStale=true if market is closed so we distinguish closed vs offline
      let res = await fetch(`${BIQUOTE_BASE}/api/${SYMBOL}?allowStale=false`);
      if (res.status === 404) {
        res = await fetch(`${BIQUOTE_BASE}/api/${SYMBOL}?allowStale=true`);
      }
      if (!res.ok) {
        this.lastError = `REST seed HTTP ${res.status}`;
        return;
      }
      const raw = await res.json();
      this.handleIncomingTick(raw, 'rest_seed');
    } catch (err) {
      this.lastError = `REST seed failed: ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  async refreshM1Ohlc(limit = 300): Promise<NormalizedCandle[]> {
    try {
      const candles = await this.fetchOhlc('M1', limit);
      if (candles.length > 0) {
        // Preserve live tick updates on the active open bar if newer
        if (this.latestTick) {
          this.candlesM1 = applyTickToCandles(candles, this.latestTick, 60, 400);
        } else {
          this.candlesM1 = candles;
        }
        this.emit('ohlc', { timeframe: 'M1', candles: this.candlesM1, gapsDetected: this.candleGapsDetected });
      }
      return this.candlesM1;
    } catch (err) {
      this.lastError = `M1 OHLC refresh failed: ${err instanceof Error ? err.message : String(err)}`;
      return this.candlesM1;
    }
  }

  async fetchOhlc(timeframe: TimeframeKey, limit = 300): Promise<NormalizedCandle[]> {
    const tf = TIMEFRAME_MAP[timeframe];

    if (timeframe !== 'M1') {
      const cached = this.ohlcCache.get(timeframe);
      if (cached && Date.now() - cached.fetchedAt < 25_000 && cached.candles.length >= Math.min(limit, 100)) {
        return this.latestTick
          ? applyTickToCandles(cached.candles, this.latestTick, tf.seconds, 400)
          : cached.candles;
      }
    }

    const clampedLimit = Math.max(1, Math.min(1000, limit));
    const url = `${BIQUOTE_BASE}/api/${SYMBOL}/ohlc?interval=${tf.apiInterval}&limit=${clampedLimit}`;
    const res = await fetch(url);
    if (!res.ok) {
      throw new Error(`OHLC HTTP ${res.status} for ${timeframe}`);
    }
    const raw = await res.json();
    const normalized = normalizeOhlcResponse(raw, tf.seconds);
    if (timeframe === 'M1') {
      this.candleGapsDetected = normalized.gapsDetected;
    }
    const merged = this.latestTick
      ? applyTickToCandles(normalized.candles, this.latestTick, tf.seconds, 400)
      : normalized.candles;
    this.ohlcCache.set(timeframe, { fetchedAt: Date.now(), candles: normalized.candles });
    return merged;
  }

  async evaluateIndicators(
    timeframe: TimeframeKey,
    params?: Partial<IndicatorParams>
  ): Promise<FullIndicatorEvaluation> {
    if (timeframe === 'M1' && this.candlesM1.length < 50) {
      await this.refreshM1Ohlc(300);
    }
    const candles = timeframe === 'M1' ? this.candlesM1 : await this.fetchOhlc(timeframe, 300);
    const bars: IndicatorBarInput[] = candles.map((c) => ({
      time: c.time,
      openTime: c.openTime,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
      volume: 0,
      tickVolume: c.tickVolume,
    }));
    return computeAllIndicators(bars, params);
  }

  async evaluateMultiTimeframe(
    params?: Partial<IndicatorParams>
  ): Promise<MultiTimeframeIndicatorRow[]> {
    if (this.candlesM1.length < 50) {
      await this.refreshM1Ohlc(300);
    }
    const timeframes: TimeframeKey[] = ['M1', 'M5', 'M15', 'M30', 'H1', 'H4', 'D1'];
    const results = await Promise.all(
      timeframes.map(async (tf): Promise<MultiTimeframeIndicatorRow> => {
        const candles = tf === 'M1' ? this.candlesM1 : await this.fetchOhlc(tf, 300);
        const bars: IndicatorBarInput[] = candles.map((c) => ({
          time: c.time,
          openTime: c.openTime,
          open: c.open,
          high: c.high,
          low: c.low,
          close: c.close,
          volume: 0,
          tickVolume: c.tickVolume,
        }));
        const evalRes = computeAllIndicators(bars, params);
        const byId = new Map(evalRes.snapshots.map((s) => [s.id, s]));

        return {
          timeframe: tf,
          barCount: evalRes.barCount,
          latestClose: evalRes.latestClose,
          lastBarTime: candles[candles.length - 1]?.openTime ?? null,
          ema20Bias: byId.get('ema20')?.bias ?? 'NEUTRAL',
          ema50Bias: byId.get('ema50')?.bias ?? 'NEUTRAL',
          supertrendBias: byId.get('supertrend')?.bias ?? 'NEUTRAL',
          rsiValue: byId.get('rsi')?.numericValue ?? null,
          rsiBias: byId.get('rsi')?.bias ?? 'NEUTRAL',
          macdBias: byId.get('macd')?.bias ?? 'NEUTRAL',
          stochBias: byId.get('stochastic')?.bias ?? 'NEUTRAL',
          adxValue: byId.get('adx')?.numericValue ?? null,
          dmiBias: byId.get('dmi')?.bias ?? 'NEUTRAL',
          atrValue: byId.get('atr')?.numericValue ?? null,
          bbBias: byId.get('bollinger')?.bias ?? 'NEUTRAL',
          chopValue: byId.get('choppiness')?.numericValue ?? null,
          consensusBias: evalRes.agreement.correlationAdjustedBias,
          bullishCount: evalRes.agreement.bullishCount,
          bearishCount: evalRes.agreement.bearishCount,
          neutralCount: evalRes.agreement.neutralCount,
        };
      })
    );
    return results;
  }

  async fetchMacroCrossMarketContext(): Promise<MacroCrossMarketContext> {
    if (this.macroCache && Date.now() - this.macroCache.fetchedAt < 60_000) {
      return this.macroCache.data;
    }

    const fetchedAt = new Date().toISOString();
    const xagusd = unavailableAsset('XAGUSD');
    const dxy = unavailableAsset('DXY');
    let xauusdD1Bars: MacroCrossMarketContext['xauusdD1Bars'] = [];
    let calendarEvents: EconomicCalendarEvent[] = [];
    let calendarAvailable = false;
    let calendarError: string | null = null;

    const [latestRes, xagOhlcRes, dxyOhlcRes, d1OhlcRes, calRecentRes, calUpcomingRes] =
      await Promise.allSettled([
        fetch(`${BIQUOTE_BASE}/api/latest?symbols=XAGUSD&symbols=DXY`, {
          signal: AbortSignal.timeout(6000),
        }),
        fetch(`${BIQUOTE_BASE}/api/XAGUSD/ohlc?interval=15m&limit=60`, {
          signal: AbortSignal.timeout(6000),
        }),
        fetch(`${BIQUOTE_BASE}/api/DXY/ohlc?interval=15m&limit=60`, {
          signal: AbortSignal.timeout(6000),
        }),
        this.fetchOhlc('D1', 30),
        fetch(`${BIQUOTE_BASE}/api/calendar?limit=40&countries=US&importance=medium`, {
          signal: AbortSignal.timeout(6000),
        }),
        fetch(`${BIQUOTE_BASE}/api/calendar/upcoming?limit=30&countries=US&importance=medium`, {
          signal: AbortSignal.timeout(6000),
        }),
      ]);

    if (latestRes.status === 'fulfilled' && latestRes.value.ok) {
      try {
        const json = (await latestRes.value.json()) as Record<string, Record<string, unknown>>;
        const mapQuote = (target: ExternalAssetSummary, rawQuote?: Record<string, unknown>) => {
          if (!rawQuote) return;
          const bid = typeof rawQuote.bid === 'number' ? rawQuote.bid : null;
          const ask = typeof rawQuote.ask === 'number' ? rawQuote.ask : null;
          const midRaw = typeof rawQuote.mid === 'number' ? rawQuote.mid : null;
          const mid =
            midRaw && Number.isFinite(midRaw) && midRaw > 0
              ? midRaw
              : bid !== null && ask !== null
                ? (bid + ask) / 2
                : null;
          if (mid === null || !Number.isFinite(mid)) return;
          target.available = true;
          target.mid = mid;
          target.dayDiffPercent =
            typeof rawQuote.dayDiffPercent === 'number' && Number.isFinite(rawQuote.dayDiffPercent)
              ? rawQuote.dayDiffPercent
              : null;
          target.timestamp = typeof rawQuote.timestamp === 'string' ? rawQuote.timestamp : null;
          target.source = typeof rawQuote.source === 'string' ? rawQuote.source : null;
        };
        mapQuote(xagusd, json?.XAGUSD);
        mapQuote(dxy, json?.DXY);
      } catch {
        // Leave unavailable
      }
    }

    const extractOhlcCloses = async (
      resPromise: PromiseSettledResult<Response>,
      target: ExternalAssetSummary
    ) => {
      if (resPromise.status !== 'fulfilled' || !resPromise.value.ok) return;
      try {
        const raw = await resPromise.value.json();
        const norm = normalizeOhlcResponse(raw, 900);
        if (norm.candles.length > 0) {
          target.closes = norm.candles.map((c) => c.close);
          target.barsTimestamp = norm.candles[norm.candles.length - 1].openTime;
        }
      } catch {
        // Leave empty closes
      }
    };

    await Promise.all([
      extractOhlcCloses(xagOhlcRes, xagusd),
      extractOhlcCloses(dxyOhlcRes, dxy),
    ]);

    if (d1OhlcRes.status === 'fulfilled') {
      xauusdD1Bars = d1OhlcRes.value.map((c) => ({
        time: c.time,
        openTime: c.openTime,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
      }));
    }

    const mergedMap = new Map<string, EconomicCalendarEvent>();
    for (const calPromise of [calRecentRes, calUpcomingRes]) {
      if (calPromise.status === 'fulfilled' && calPromise.value.ok) {
        try {
          const json = await calPromise.value.json();
          const parsed = parseCalendarArray(json);
          calendarAvailable = true;
          for (const ev of parsed) {
            mergedMap.set(ev.id, ev);
          }
        } catch (err) {
          calendarError = err instanceof Error ? err.message : 'Calendar parse error';
        }
      } else if (calPromise.status === 'rejected') {
        calendarError =
          calPromise.reason instanceof Error
            ? calPromise.reason.message
            : 'Calendar fetch failed';
      } else if (calPromise.status === 'fulfilled' && !calPromise.value.ok) {
        calendarError = `Calendar HTTP ${calPromise.value.status}`;
      }
    }

    if (calendarAvailable) {
      calendarError = null;
      calendarEvents = Array.from(mergedMap.values()).sort(
        (a, b) => Date.parse(a.time) - Date.parse(b.time)
      );
    }

    const result: MacroCrossMarketContext = {
      fetchedAt,
      xagusd,
      dxy,
      xauusdD1Bars,
      calendarEvents,
      calendarAvailable,
      calendarError,
    };

    this.macroCache = { fetchedAt: Date.now(), data: result };
    return result;
  }

  async evaluateAnalysis200(
    timeframe: TimeframeKey,
    params?: Partial<IndicatorParams>
  ): Promise<{
    symbol: string;
    timeframe: TimeframeKey;
    candlesCount: number;
    health: ConnectionHealth;
    smc: SmcEvaluation;
    macro: MacroCrossMarketContext;
    analysis200: Analysis200Evaluation;
  }> {
    if (timeframe === 'M1' && this.candlesM1.length < 50) {
      await this.refreshM1Ohlc(300);
    }
    const candles = timeframe === 'M1' ? this.candlesM1 : await this.fetchOhlc(timeframe, 300);
    const bars: IndicatorBarInput[] = candles.map((c) => ({
      time: c.time,
      openTime: c.openTime,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
      volume: 0,
      tickVolume: c.tickVolume,
      isOpen: c.isOpen,
    }));

    const [macro] = await Promise.all([this.fetchMacroCrossMarketContext()]);
    const indicators = computeAllIndicators(bars, params);
    const smc = evaluateSmcAndStructure(bars, timeframe, macro.xauusdD1Bars);
    const health = this.getHealth();
    const analysis200 = evaluate200Methods({
      bars,
      timeframe,
      tick: this.latestTick,
      indicators,
      smc,
      macro,
      health,
    });

    return {
      symbol: SYMBOL,
      timeframe,
      candlesCount: candles.length,
      health,
      smc,
      macro,
      analysis200,
    };
  }

  getRiskConfig(): RiskManagementConfig {
    return this.auditStore.getRiskConfig();
  }

  updateRiskConfig(partial: Partial<RiskManagementConfig>): RiskManagementConfig {
    return this.auditStore.updateRiskConfig(partial);
  }

  getBlackoutConfig(): NewsBlackoutConfig {
    return this.auditStore.getBlackoutConfig();
  }

  updateBlackoutConfig(partial: Partial<NewsBlackoutConfig>): NewsBlackoutConfig {
    return this.auditStore.updateBlackoutConfig(partial);
  }

  getSignalAuditHistory(timeframe?: TimeframeKey): SignalAuditRecord[] {
    return this.auditStore.getRecords(timeframe);
  }

  private async getCachedMtf(params?: Partial<IndicatorParams>): Promise<MultiTimeframeIndicatorRow[]> {
    if (!params && this.mtfCache && Date.now() - this.mtfCache.fetchedAt < 20_000) {
      return this.mtfCache.rows;
    }
    const rows = await this.evaluateMultiTimeframe(params);
    if (!params) {
      this.mtfCache = { fetchedAt: Date.now(), rows };
    }
    return rows;
  }

  async evaluateSignalDecision(
    timeframe: TimeframeKey = 'M1',
    params?: Partial<IndicatorParams>
  ): Promise<{
    snapshot: SignalDecisionSnapshot;
    auditHistory: SignalAuditRecord[];
    riskConfig: RiskManagementConfig;
    blackoutConfig: NewsBlackoutConfig;
  }> {
    if (timeframe === 'M1' && this.candlesM1.length < 50) {
      await this.refreshM1Ohlc(300);
    }
    const candles = timeframe === 'M1' ? this.candlesM1 : await this.fetchOhlc(timeframe, 300);
    const bars: IndicatorBarInput[] = candles.map((c) => ({
      time: c.time,
      openTime: c.openTime,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
      volume: 0,
      tickVolume: c.tickVolume,
      isOpen: c.isOpen,
    }));

    const [macro, mtfRows] = await Promise.all([
      this.fetchMacroCrossMarketContext(),
      this.getCachedMtf(params),
    ]);

    const indicators = computeAllIndicators(bars, params);
    const smc = evaluateSmcAndStructure(bars, timeframe, macro.xauusdD1Bars);
    const health = this.getHealth();
    const analysis200 = evaluate200Methods({
      bars,
      timeframe,
      tick: this.latestTick,
      indicators,
      smc,
      macro,
      health,
    });

    const riskConfig = this.auditStore.getRiskConfig();
    const blackoutConfig = this.auditStore.getBlackoutConfig();
    this.auditStore.reconcileOpenSignals(candles, timeframe);

    const combinedDailyPnl =
      this.auditStore.getDailyRealizedPnlUsd() + this.mt5.getDailyRealizedPnlUsd();

    const snapshot = evaluateM1EntryDecision({
      bars,
      timeframe,
      tick: this.latestTick,
      health,
      indicators,
      smc,
      analysis200,
      mtfRows,
      calendarEvents: macro.calendarEvents,
      riskConfig,
      blackoutConfig,
      dailyRealizedPnlUsd: combinedDailyPnl,
    });

    this.auditStore.recordSnapshot(snapshot);
    this.latestSignals.set(timeframe, snapshot);
    this.trackSignalVoiceTransitions(timeframe, snapshot);

    // Non-blocking event-triggered Multi-AI orchestration (honors contextHash & analysisIntervalMs)
    if (timeframe === 'M1') {
      void this.newsService
        .buildIntelligencePayload({
          calendarEvents: macro.calendarEvents,
          calendarAvailable: macro.calendarAvailable,
          calendarError: macro.calendarError,
          blackoutConfig,
        })
        .then((newsPayload) =>
          this.multiAi.maybeEvaluate({
            timeframe,
            tick: this.latestTick,
            health,
            indicators,
            smc,
            analysis200,
            mtfRows,
            signalSnapshot: snapshot,
            riskConfig,
            newsItems: newsPayload.articles,
          })
        )
        .then((aiSnap) => {
          this.emit('multiAi', aiSnap);
        })
        .catch(() => undefined);
    }

    // Optional guarded auto-execution on confirmed M1 signals when user explicitly enabled Auto Execution
    const mt5Status = this.mt5.getStatus(this.latestTick);
    if (
      timeframe === 'M1' &&
      mt5Status.settings.autoExecutionEnabled &&
      !mt5Status.settings.emergencyStop &&
      snapshot.buttonState === 'CONFIRMED' &&
      (snapshot.decision === 'BUY' || snapshot.decision === 'SELL') &&
      !this.autoExecutedAlertIds.has(snapshot.alertId)
    ) {
      this.autoExecutedAlertIds.add(snapshot.alertId);
      if (this.autoExecutedAlertIds.size > 300) {
        const oldest = this.autoExecutedAlertIds.values().next().value;
        if (oldest) this.autoExecutedAlertIds.delete(oldest);
      }
      const autoReceipt = this.mt5.executeSignalOrder({
        snapshot,
        tick: this.latestTick,
        health,
        riskConfig,
      });
      this.emitMt5ReceiptVoiceEvent(autoReceipt, snapshot);
      this.emit('mt5', this.mt5.getStatus(this.latestTick));
    }

    return {
      snapshot,
      auditHistory: this.auditStore.getRecords(timeframe),
      riskConfig,
      blackoutConfig,
    };
  }

  private publishVoiceEvent(params: {
    type: VoiceEventType;
    timeframe?: TimeframeKey;
    decision?: SignalDecisionSnapshot['decision'];
    entryPrice?: number | null;
    stopLoss?: number | null;
    takeProfit?: number | null;
    projectedPips?: number | null;
    qualityScore?: number | null;
    ticketId?: string | null;
    reason: string;
    mt5ConfirmedOnly?: boolean;
  }): void {
    try {
      const { emit, event } = this.multiAi.recordVoiceEvent(params);
      if (emit) {
        this.emit('voiceAlert', event);
      }
    } catch {
      // Blocked unconfirmed trade execution voice alerts intentionally
    }
  }

  private checkHealthTransitionForVoice(health: ConnectionHealth): void {
    const prev = this.lastHealthStatus;
    this.lastHealthStatus = health.status;
    if (
      prev === 'LIVE' &&
      (health.status === 'DISCONNECTED' || health.status === 'STALE') &&
      Date.now() - this.lastConnectionAlertMs > 30_000
    ) {
      this.lastConnectionAlertMs = Date.now();
      this.publishVoiceEvent({
        type: 'CONNECTION_LOST',
        timeframe: 'M1',
        decision: 'NO TRADE',
        reason: health.lastError ?? `XAUUSD feed transitioned from LIVE to ${health.status}.`,
      });
    }
  }

  private trackSignalVoiceTransitions(
    timeframe: TimeframeKey,
    snapshot: SignalDecisionSnapshot
  ): void {
    if (timeframe !== 'M1') return;
    const prevConfirmed = this.activeConfirmedByTf.get(timeframe) ?? null;

    if (
      snapshot.buttonState === 'CONFIRMED' &&
      (snapshot.decision === 'BUY' || snapshot.decision === 'SELL')
    ) {
      this.activeConfirmedByTf.set(timeframe, snapshot);
      if (!this.announcedConfirmedAlertIds.has(snapshot.alertId)) {
        this.announcedConfirmedAlertIds.add(snapshot.alertId);
        if (this.announcedConfirmedAlertIds.size > 300) {
          const oldest = this.announcedConfirmedAlertIds.values().next().value;
          if (oldest) this.announcedConfirmedAlertIds.delete(oldest);
        }
        this.publishVoiceEvent({
          type: snapshot.decision === 'BUY' ? 'BUY_CONFIRMED' : 'SELL_CONFIRMED',
          timeframe,
          decision: snapshot.decision,
          entryPrice: snapshot.entryPrice,
          stopLoss: snapshot.stopLoss,
          takeProfit: snapshot.tp2 ?? snapshot.tp1,
          projectedPips: snapshot.projectedMovePips,
          qualityScore: snapshot.marketPower.confluenceScore,
          reason: snapshot.rationale[0] ?? `${snapshot.decision} setup confirmed on M1.`,
        });
      }
      return;
    }

    if (prevConfirmed) {
      this.activeConfirmedByTf.delete(timeframe);
      const expired =
        prevConfirmed.expiresAt !== null && Date.now() >= Date.parse(prevConfirmed.expiresAt);
      this.publishVoiceEvent({
        type: expired ? 'SIGNAL_EXPIRED' : 'SIGNAL_INVALIDATED',
        timeframe,
        decision: snapshot.decision,
        entryPrice: prevConfirmed.entryPrice,
        stopLoss: prevConfirmed.stopLoss,
        takeProfit: prevConfirmed.tp2 ?? prevConfirmed.tp1,
        projectedPips: prevConfirmed.projectedMovePips,
        qualityScore: snapshot.marketPower.confluenceScore,
        reason:
          snapshot.blockedReasons[0] ??
          (expired ? 'Signal TTL expired before entry.' : 'Market conditions invalidated prior confirmed setup.'),
      });
    }
  }

  private emitMt5ReceiptVoiceEvent(
    receipt: Mt5ExecutionReceipt,
    snapshot?: SignalDecisionSnapshot | null
  ): void {
    // STRICT GUARD: ONLY speak TRADE_EXECUTED when MT5 / DEMO confirmed actual fill!
    if (receipt.status === 'FILLED_DEMO' || receipt.status === 'FILLED_MT5') {
      this.publishVoiceEvent({
        type: 'TRADE_EXECUTED',
        timeframe: snapshot?.timeframe ?? 'M1',
        decision: receipt.side,
        entryPrice: receipt.executedPrice,
        stopLoss: receipt.stopLoss,
        takeProfit: receipt.takeProfit,
        projectedPips: snapshot?.projectedMovePips ?? null,
        qualityScore: snapshot?.marketPower.confluenceScore ?? null,
        ticketId: receipt.ticketId,
        reason: receipt.message,
        mt5ConfirmedOnly: true,
      });
    } else if (receipt.status === 'REJECTED') {
      this.publishVoiceEvent({
        type: 'TRADE_REJECTED',
        timeframe: snapshot?.timeframe ?? 'M1',
        decision: 'NO TRADE',
        reason: receipt.message,
      });
    }
  }

  getMt5Status(): Mt5BridgeStatus {
    return this.mt5.getStatus(this.latestTick);
  }

  updateMt5Controls(input: {
    signalAlertsEnabled?: boolean;
    autoExecutionEnabled?: boolean;
    executionMode?: Mt5ExecutionMode;
    confirmLiveAuthorization?: string;
    emergencyStop?: boolean;
  }): { ok: boolean; error?: string; status: Mt5BridgeStatus } {
    const res = this.mt5.updateControlSettings({
      ...input,
      tick: this.latestTick,
    });
    this.emit('mt5', res.status);
    return res;
  }

  async executeSignalOnMt5(input: {
    timeframe?: TimeframeKey;
    requestedSide?: 'BUY' | 'SELL';
    requestedLots?: number;
  }): Promise<{ receipt: Mt5ExecutionReceipt; status: Mt5BridgeStatus }> {
    const tf = input.timeframe ?? 'M1';
    const evalRes = await this.evaluateSignalDecision(tf);
    const receipt = this.mt5.executeSignalOrder({
      snapshot: evalRes.snapshot,
      tick: this.latestTick,
      health: this.getHealth(),
      riskConfig: evalRes.riskConfig,
      requestedSide: input.requestedSide,
      requestedLots: input.requestedLots,
    });
    this.emitMt5ReceiptVoiceEvent(receipt, evalRes.snapshot);
    const status = this.mt5.getStatus(this.latestTick);
    this.emit('mt5', status);
    return { receipt, status };
  }

  closeDemoPosition(ticketId: string): { ok: boolean; error?: string; status: Mt5BridgeStatus } {
    const res = this.mt5.closeDemoPosition(ticketId, this.latestTick);
    this.emit('mt5', res.status);
    return res;
  }

  triggerEmergencyStop(): Mt5BridgeStatus {
    const status = this.mt5.triggerEmergencyStop(this.latestTick);
    const mobileStatus = this.mobileAgent.triggerEmergencyStop();
    this.emit('mt5', status);
    this.emit('mobileAgent', mobileStatus);
    return status;
  }

  getMobileAgentStatus(): MobileAgentStatus {
    return this.mobileAgent.getStatus();
  }

  setExecutionEngineMode(mode: ExecutionEngineMode): MobileAgentStatus {
    const status = this.mobileAgent.setPreferredExecutionMode(mode);
    this.emit('mobileAgent', status);
    return status;
  }

  startTradingOnPhone(input: {
    autoExecutePhoneOrders?: boolean;
    safetyMode?: 'DEMO' | 'LIVE_AUTHORIZED';
    confirmLivePhrase?: string;
  }): { ok: boolean; error?: string; status: MobileAgentStatus } {
    const res = this.mobileAgent.startTradingOnPhone(input);
    this.emit('mobileAgent', res.status);
    return res;
  }

  stopPhoneAgent(reason?: string): MobileAgentStatus {
    const status = this.mobileAgent.stopPhoneAgent(reason);
    this.emit('mobileAgent', status);
    return status;
  }

  clearMobileAgentEmergencyStop(): MobileAgentStatus {
    const status = this.mobileAgent.clearEmergencyStop();
    this.emit('mobileAgent', status);
    return status;
  }

  resetMobileDemoChecklist(): MobileAgentStatus {
    const status = this.mobileAgent.resetDemoChecklist();
    this.emit('mobileAgent', status);
    return status;
  }

  recordMobileHeartbeat(payload: {
    deviceModel: string;
    accessibilityEnabled: boolean;
    mediaProjectionActive: boolean;
    overlayPermissionGranted: boolean;
    overlayRunning: boolean;
    notificationPermissionGranted?: boolean;
    batteryOptimizationExempt?: boolean;
    androidVersion?: string | null;
    lastSignalIdReceived?: string | null;
    screenUnlocked: boolean;
    mt5Installed: boolean;
    mt5Foreground: boolean;
  }): MobileAgentStatus {
    const status = this.mobileAgent.recordDeviceHeartbeat(payload);
    this.emit('mobileAgent', status);
    return status;
  }

  async observeMobileScreen(payload: {
    detectedAppPackage: string | null;
    uiNodes: MobileAgentUiNode[];
    screenshotBase64?: string;
    screenshotMimeType?: 'image/jpeg' | 'image/png';
    useGeminiVision?: boolean;
    timeframe?: TimeframeKey;
  }): Promise<{
    observation: MobileAgentObservation;
    status: MobileAgentStatus;
    nextCommand: MobileAgentActionCommand | null;
  }> {
    const observation = await observeMt5Screen({
      detectedAppPackage: payload.detectedAppPackage,
      uiNodes: payload.uiNodes,
      screenshotBase64: payload.screenshotBase64,
      screenshotMimeType: payload.screenshotMimeType,
      useGeminiVision: payload.useGeminiVision,
    });
    const tf = payload.timeframe ?? 'M1';
    const signal = this.latestSignals.get(tf) ?? this.latestSignals.get('M1') ?? null;
    const riskConfig = this.auditStore.getRiskConfig();
    const openPositionsCount = this.mt5.getStatus(this.latestTick).openPositions.length;

    const processed = this.mobileAgent.processObservation({
      observation,
      tick: this.latestTick,
      health: this.getHealth(),
      signal,
      riskConfig,
      openPositionsCount,
    });

    if (observation.screenType === 'DIALOG_RESULT' && observation.orderResultText) {
      const lowerRes = observation.orderResultText.toLowerCase();
      if (/invalid|no money|not enough|rejected|closed|requote/.test(lowerRes)) {
        this.publishVoiceEvent({
          type: 'TRADE_REJECTED',
          timeframe: tf,
          decision: 'NO TRADE',
          reason: `MT5 Mobile rejected order: ${observation.orderResultText}`,
        });
      } else if (observation.ticketNumberVisible || /done|open|accepted/i.test(lowerRes)) {
        this.publishVoiceEvent({
          type: 'TRADE_EXECUTED',
          timeframe: tf,
          decision: signal?.decision ?? 'BUY',
          entryPrice: observation.visibleBid ?? this.latestTick?.mid ?? null,
          stopLoss: signal?.stopLoss ?? null,
          takeProfit: signal?.tp2 ?? signal?.tp1 ?? null,
          projectedPips: signal?.projectedMovePips ?? null,
          qualityScore: signal?.marketPower.confluenceScore ?? null,
          ticketId: observation.ticketNumberVisible,
          reason: `MT5 Mobile confirmed order execution (${observation.orderResultText}).`,
          mt5ConfirmedOnly: true,
        });
      }
    }

    this.emit('mobileAgent', processed.status);
    return {
      observation,
      status: processed.status,
      nextCommand: processed.nextCommand,
    };
  }

  reportMobileDispatch(payload: {
    commandId: string;
    dispatched: boolean;
    uncertainReason?: string;
    alertId?: string;
    side?: 'BUY' | 'SELL';
    lots?: number;
    requestedPrice?: number;
    stopLoss?: number;
    takeProfit?: number;
  }): MobileAgentStatus {
    const status = this.mobileAgent.reportActionDispatchResult(payload);
    this.emit('mobileAgent', status);
    return status;
  }

  reconcileUncertainOrder(payload: {
    uncertainId: string;
    resolution: 'CONFIRMED_FILLED' | 'CONFIRMED_NOT_PLACED';
    ticketId?: string | null;
  }): { ok: boolean; error?: string; status: MobileAgentStatus } {
    const res = this.mobileAgent.reconcileUncertainOrder(payload);
    this.emit('mobileAgent', res.status);
    return res;
  }

  resetDemoAccount(balanceUsd = 10_000): Mt5BridgeStatus {
    const status = this.mt5.resetDemoAccount(balanceUsd, this.latestTick);
    this.emit('mt5', status);
    return status;
  }

  verifyEaSecret(authHeader: string | undefined): boolean {
    return this.mt5.verifyEaSecret(authHeader);
  }

  recordEaHeartbeat(payload: {
    login: string;
    server: string;
    bid: number;
    ask: number;
    balanceUsd: number;
    equityUsd: number;
    freeMarginUsd: number;
  }): Mt5BridgeStatus {
    this.mt5.recordEaHeartbeat(payload);
    const status = this.mt5.getStatus(this.latestTick);
    this.emit('mt5', status);
    return status;
  }

  consumePendingEaOrders() {
    const orders = this.mt5.consumePendingEaOrders();
    this.emit('mt5', this.mt5.getStatus(this.latestTick));
    return orders;
  }

  confirmEaExecution(payload: {
    orderRefId: string;
    alertId: string;
    mt5TicketId: string | null;
    success: boolean;
    executedPrice: number | null;
    side: 'BUY' | 'SELL';
    lots: number;
    stopLoss: number;
    takeProfit: number;
    message: string;
  }): { receipt: Mt5ExecutionReceipt; status: Mt5BridgeStatus } {
    const receipt = this.mt5.confirmEaExecution(payload);
    this.emitMt5ReceiptVoiceEvent(receipt, this.latestSignals.get('M1') ?? null);
    const status = this.mt5.getStatus(this.latestTick);
    this.emit('mt5', status);
    return { receipt, status };
  }

  getMultiAiSnapshot(): MultiAiOrchestratorSnapshot {
    return this.multiAi.getSnapshot();
  }

  updateMultiAiConfig(partial: Partial<MultiAiConfig>): MultiAiOrchestratorSnapshot {
    this.multiAi.updateConfig(partial);
    const snap = this.multiAi.getSnapshot();
    this.emit('multiAi', snap);
    return snap;
  }

  updateVoiceSettings(partial: Partial<VoiceSettingsConfig>): MultiAiOrchestratorSnapshot {
    this.multiAi.updateVoiceSettings(partial);
    const snap = this.multiAi.getSnapshot();
    this.emit('multiAi', snap);
    return snap;
  }

  getRecentVoiceEvents(): VoiceAnnouncementEvent[] {
    return this.multiAi.getRecentVoiceEvents();
  }

  async refreshAiCatalogs(): Promise<MultiAiOrchestratorSnapshot> {
    await this.multiAi.refreshCatalogs(true);
    const snap = this.multiAi.getSnapshot();
    this.emit('multiAi', snap);
    return snap;
  }

  async evaluateMultiAiNow(
    timeframe: TimeframeKey = 'M1',
    force = true
  ): Promise<MultiAiOrchestratorSnapshot> {
    if (timeframe === 'M1' && this.candlesM1.length < 50) {
      await this.refreshM1Ohlc(300);
    }
    const candles = timeframe === 'M1' ? this.candlesM1 : await this.fetchOhlc(timeframe, 300);
    const bars: IndicatorBarInput[] = candles.map((c) => ({
      time: c.time,
      openTime: c.openTime,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
      volume: 0,
      tickVolume: c.tickVolume,
      isOpen: c.isOpen,
    }));

    const [macro, mtfRows, news] = await Promise.all([
      this.fetchMacroCrossMarketContext(),
      this.getCachedMtf(),
      this.getNewsIntelligence(),
    ]);

    const indicators = computeAllIndicators(bars);
    const smc = evaluateSmcAndStructure(bars, timeframe, macro.xauusdD1Bars);
    const health = this.getHealth();
    const analysis200 = evaluate200Methods({
      bars,
      timeframe,
      tick: this.latestTick,
      indicators,
      smc,
      macro,
      health,
    });
    const riskConfig = this.auditStore.getRiskConfig();
    const blackoutConfig = this.auditStore.getBlackoutConfig();
    const signalSnapshot = evaluateM1EntryDecision({
      bars,
      timeframe,
      tick: this.latestTick,
      health,
      indicators,
      smc,
      analysis200,
      mtfRows,
      calendarEvents: macro.calendarEvents,
      riskConfig,
      blackoutConfig,
      dailyRealizedPnlUsd: this.auditStore.getDailyRealizedPnlUsd() + this.mt5.getDailyRealizedPnlUsd(),
    });

    const aiSnap = await this.multiAi.maybeEvaluate({
      timeframe,
      tick: this.latestTick,
      health,
      indicators,
      smc,
      analysis200,
      mtfRows,
      signalSnapshot,
      riskConfig,
      newsItems: news.articles,
      triggerReason: force ? 'Admin Manual Multi-AI Evaluation' : 'Scheduled Market Update',
      force,
    });
    this.emit('multiAi', aiSnap);
    return aiSnap;
  }

  async testAiProvider(
    provider: AiProviderId,
    evaluateHistorical = true
  ): Promise<{
    testResult: unknown;
    snapshot: MultiAiOrchestratorSnapshot;
  }> {
    const cfg = this.multiAi.getConfig();
    const testResult =
      provider === 'groq'
        ? await this.multiAi.groq.testConnection(cfg.groq)
        : await this.multiAi.huggingface.testConnection(cfg.huggingface, evaluateHistorical);
    const snapshot = this.multiAi.getSnapshot();
    this.emit('multiAi', snapshot);
    return { testResult, snapshot };
  }

  getAndroidOverlaySettings(): AndroidOverlaySettings {
    return this.multiAi.getAndroidOverlaySettings();
  }

  updateAndroidOverlaySettings(partial: Partial<AndroidOverlaySettings>): AndroidOverlaySettings {
    const updated = this.multiAi.updateAndroidOverlaySettings(partial);
    this.emit('overlaySettings', updated);
    this.emit('multiAi', this.multiAi.getSnapshot());
    return updated;
  }

  async executeOverlayManualOrder(input: {
    timeframe?: TimeframeKey;
    side: 'BUY' | 'SELL';
    signalId: string;
    confirmedStep2: boolean;
    requestedLots?: number;
  }): Promise<{ ok: boolean; error?: string; receipt?: Mt5ExecutionReceipt; status: Mt5BridgeStatus }> {
    const settings = this.getAndroidOverlaySettings();
    const mt5Status = this.mt5.getStatus(this.latestTick);
    if (settings.overlayOperationMode !== 'TRADING_MODE') {
      return {
        ok: false,
        error: 'Floating overlay is in Signal Mode. Switch to Trading Mode in Settings before initiating orders.',
        status: mt5Status,
      };
    }
    if (!input.confirmedStep2) {
      return {
        ok: false,
        error: '2-step trade confirmation is required before order submission.',
        status: mt5Status,
      };
    }
    if (mt5Status.settings.emergencyStop) {
      return {
        ok: false,
        error: 'Emergency Stop is active. Order initiation blocked.',
        status: mt5Status,
      };
    }

    const tf = input.timeframe ?? 'M1';
    const evalRes = await this.evaluateSignalDecision(tf);
    const snap = evalRes.snapshot;
    if (snap.alertId !== input.signalId) {
      return {
        ok: false,
        error: 'Signal changed or superseded on server before confirmation. Review latest card first.',
        status: this.mt5.getStatus(this.latestTick),
      };
    }
    if (snap.expiresAt && Date.now() > Date.parse(snap.expiresAt)) {
      return {
        ok: false,
        error: 'Signal TTL has already expired. Execution rejected.',
        status: this.mt5.getStatus(this.latestTick),
      };
    }
    if (snap.buttonState !== 'CONFIRMED' || snap.decision !== input.side) {
      return {
        ok: false,
        error: `Current signal is ${snap.buttonState} (${snap.decision}), not a confirmed ${input.side} setup.`,
        status: this.mt5.getStatus(this.latestTick),
      };
    }

    const outcome = await this.executeSignalOnMt5({
      timeframe: tf,
      requestedSide: input.side,
      requestedLots: input.requestedLots,
    });
    return {
      ok: outcome.receipt.status !== 'REJECTED',
      error: outcome.receipt.status === 'REJECTED' ? outcome.receipt.message : undefined,
      receipt: outcome.receipt,
      status: outcome.status,
    };
  }

  getOverlaySnapshot(timeframe: TimeframeKey = 'M1') {
    const health = this.getHealth();
    const sig = this.latestSignals.get(timeframe) ?? this.latestSignals.get('M1') ?? null;
    const mt5Status = this.mt5.getStatus(this.latestTick);
    const mobileStatus = this.mobileAgent.getStatus();
    const voiceEvents = this.multiAi.getRecentVoiceEvents();
    const overlaySettings = this.multiAi.getAndroidOverlaySettings();
    return {
      symbol: SYMBOL,
      generatedAt: new Date().toISOString(),
      bid: this.latestTick?.bid ?? null,
      ask: this.latestTick?.ask ?? null,
      mid: this.latestTick?.mid ?? null,
      spreadUsd: this.latestTick?.spread ?? null,
      dayDiffPercent: this.latestTick?.dayDiffPercent ?? null,
      providerTimestamp: this.latestTick?.providerTimestamp ?? null,
      healthStatus: health.status,
      quoteAgeMs: health.quoteAgeMs,
      marketState: health.marketState,
      signal: sig
        ? {
            timeframe: sig.timeframe,
            alertId: sig.alertId,
            decision: sig.decision,
            buttonState: sig.buttonState,
            expiresAt: sig.expiresAt,
            buyPowerPct: sig.marketPower.buyPowerPct,
            sellPowerPct: sig.marketPower.sellPowerPct,
            confluenceScore: sig.marketPower.confluenceScore,
            adaptiveThreshold: sig.marketPower.adaptiveThreshold,
            projectedMovePips: sig.projectedMovePips,
            entryPrice: sig.entryPrice,
            stopLoss: sig.stopLoss,
            tp1: sig.tp1,
            tp2: sig.tp2,
            recommendedLots: sig.recommendedLots,
            volatilityLabel: sig.volatilityLabel,
            rationale: sig.rationale.slice(0, 3),
            blockedReasons: sig.blockedReasons.slice(0, 3),
          }
        : null,
      execution: {
        executionMode: mt5Status.settings.executionMode,
        signalAlertsEnabled: mt5Status.settings.signalAlertsEnabled,
        autoExecutionEnabled: mt5Status.settings.autoExecutionEnabled,
        emergencyStop: mt5Status.settings.emergencyStop,
        openPositionsCount: mt5Status.openPositions.length,
      },
      mobileAgentSummary: {
        preferredExecutionMode: mobileStatus.preferredExecutionMode,
        agentArmed: mobileStatus.agentArmed,
        currentStep: mobileStatus.currentStep,
        safetyMode: mobileStatus.safetyMode,
        pendingUncertainCount: mobileStatus.uncertainOrders.filter(
          (u) => u.reconciliationStatus === 'PENDING_VERIFICATION'
        ).length,
      },
      voiceSettings: this.multiAi.getVoiceSettings(),
      overlaySettings,
      latestVoiceEvent: voiceEvents[0] ?? null,
    };
  }

  async getNewsIntelligence(): Promise<GoldNewsIntelligencePayload> {
    const macro = await this.fetchMacroCrossMarketContext();
    return this.newsService.buildIntelligencePayload({
      calendarEvents: macro.calendarEvents,
      calendarAvailable: macro.calendarAvailable,
      calendarError: macro.calendarError,
      blackoutConfig: this.auditStore.getBlackoutConfig(),
    });
  }

  async askGeminiAnalyst(
    question?: string,
    timeframe: TimeframeKey = 'M1'
  ): Promise<GeminiAnalystBriefing> {
    if (timeframe === 'M1' && this.candlesM1.length < 50) {
      await this.refreshM1Ohlc(300);
    }
    const candles = timeframe === 'M1' ? this.candlesM1 : await this.fetchOhlc(timeframe, 300);
    const bars: IndicatorBarInput[] = candles.map((c) => ({
      time: c.time,
      openTime: c.openTime,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
      volume: 0,
      tickVolume: c.tickVolume,
      isOpen: c.isOpen,
    }));

    const [macro, mtfRows, news] = await Promise.all([
      this.fetchMacroCrossMarketContext(),
      this.getCachedMtf(),
      this.getNewsIntelligence(),
    ]);

    const indicators = computeAllIndicators(bars);
    const smc = evaluateSmcAndStructure(bars, timeframe, macro.xauusdD1Bars);
    const health = this.getHealth();
    const analysis200 = evaluate200Methods({
      bars,
      timeframe,
      tick: this.latestTick,
      indicators,
      smc,
      macro,
      health,
    });

    const signalSnapshot = evaluateM1EntryDecision({
      bars,
      timeframe,
      tick: this.latestTick,
      health,
      indicators,
      smc,
      analysis200,
      mtfRows,
      calendarEvents: macro.calendarEvents,
      riskConfig: this.auditStore.getRiskConfig(),
      blackoutConfig: this.auditStore.getBlackoutConfig(),
      dailyRealizedPnlUsd: this.auditStore.getDailyRealizedPnlUsd(),
    });

    return generateGoldAnalystBriefing({
      question,
      tick: this.latestTick,
      health,
      indicators,
      smc,
      analysis200,
      signalSnapshot,
      macro,
      news,
    });
  }

  private async startSignalR(): Promise<void> {
    const conn = new signalR.HubConnectionBuilder()
      .withUrl(`${BIQUOTE_BASE}/hubs/tick`)
      .withAutomaticReconnect([0, 1000, 2000, 5000, 10000])
      .configureLogging(signalR.LogLevel.Warning)
      .build();

    conn.on('ReceiveTick', (rawTick: unknown) => {
      this.transport = 'signalr';
      this.disableRestFallback();
      this.handleIncomingTick(rawTick, 'signalr');
    });

    conn.on('ReceiveSubscriptionState', (states: unknown) => {
      if (!Array.isArray(states)) return;
      for (const item of states) {
        const parsed = BiQuoteSubscriptionStateSchema.safeParse(item);
        if (parsed.success && parsed.data.symbol === SYMBOL) {
          this.marketState = parsed.data.state;
          if (parsed.data.state === 'unknown') {
            this.symbolVerified = false;
            this.lastError = 'SignalR reported XAUUSD as unknown on feed';
          }
          this.emit('health', this.getHealth());
        }
      }
    });

    conn.onreconnecting((err) => {
      this.reconnectCount += 1;
      this.isConnecting = true;
      this.lastError = err ? `SignalR reconnecting: ${err.message}` : 'SignalR reconnecting';
      this.enableRestFallback('SignalR reconnecting');
      this.emit('health', this.getHealth());
    });

    conn.onreconnected(async () => {
      this.isConnecting = false;
      this.transport = 'signalr';
      this.lastError = null;
      this.disableRestFallback();
      try {
        await conn.invoke('Subscribe', [SYMBOL]);
      } catch (err) {
        this.lastError = `Resubscribe failed: ${err instanceof Error ? err.message : String(err)}`;
      }
      this.emit('health', this.getHealth());
    });

    conn.onclose((err) => {
      this.isConnecting = false;
      this.transport = 'offline';
      this.lastError = err ? `SignalR closed: ${err.message}` : 'SignalR connection closed';
      this.enableRestFallback('SignalR closed');
      this.emit('health', this.getHealth());
      setTimeout(() => {
        if (this.started) {
          void this.connectSignalRWithRetry(conn);
        }
      }, 5000);
    });

    this.hubConnection = conn;
    await this.connectSignalRWithRetry(conn);
  }

  private async connectSignalRWithRetry(conn: signalR.HubConnection): Promise<void> {
    try {
      this.isConnecting = true;
      await conn.start();
      await conn.invoke('Subscribe', [SYMBOL]);
      this.isConnecting = false;
      this.transport = 'signalr';
      this.lastError = null;
      this.disableRestFallback();
      this.emit('health', this.getHealth());
    } catch (err) {
      this.isConnecting = false;
      this.lastError = `SignalR connect failed: ${err instanceof Error ? err.message : String(err)}`;
      this.enableRestFallback('SignalR unavailable');
      this.emit('health', this.getHealth());
    }
  }

  private enableRestFallback(reason: string): void {
    if (this.restFallbackActive) return;
    this.restFallbackActive = true;
    this.lastError = reason;

    const poll = async () => {
      try {
        let res = await fetch(`${BIQUOTE_BASE}/api/${SYMBOL}?allowStale=false`);
        if (res.status === 404) {
          res = await fetch(`${BIQUOTE_BASE}/api/${SYMBOL}?allowStale=true`);
        }
        if (!res.ok) return;
        const raw = await res.json();
        if (this.transport !== 'signalr') {
          this.transport = 'rest_fallback';
        }
        this.handleIncomingTick(raw, 'rest_fallback');
      } catch (err) {
        this.lastError = `REST fallback error: ${err instanceof Error ? err.message : String(err)}`;
      }
    };

    void poll();
    this.restFallbackTimer = setInterval(() => {
      void poll();
    }, 1500);
  }

  private disableRestFallback(): void {
    if (!this.restFallbackActive) return;
    this.restFallbackActive = false;
    if (this.restFallbackTimer) {
      clearInterval(this.restFallbackTimer);
      this.restFallbackTimer = null;
    }
  }

  private handleIncomingTick(raw: unknown, transport: TransportType): void {
    const nowMs = Date.now();
    const outcome = validateAndNormalizeTick(
      raw,
      nowMs,
      this.latestTick,
      transport,
      this.symbolMeta?.exchange ?? 'OTC'
    );

    if (!outcome.ok) {
      if (outcome.reason === 'duplicate') {
        this.duplicatesRejected += 1;
      } else if (outcome.reason === 'out_of_order') {
        this.outOfOrderRejected += 1;
      } else {
        this.invalidPayloadsRejected += 1;
        this.lastError = outcome.message;
      }
      return;
    }

    const tick = outcome.tick;
    if (tick.marketState === 'closed' || tick.marketState === 'open') {
      this.marketState = tick.marketState;
    }

    this.ticksReceived += 1;
    this.latestTick = tick;
    this.recentTicks = [tick, ...this.recentTicks].slice(0, 60);
    this.candlesM1 = applyTickToCandles(this.candlesM1, tick, 60, 400);
    const { closedSl, closedTp } = this.mt5.markToMarket(tick);
    for (const pos of closedSl) {
      this.publishVoiceEvent({
        type: 'SL_HIT',
        timeframe: 'M1',
        decision: pos.side,
        entryPrice: pos.entryPrice,
        stopLoss: pos.stopLoss,
        takeProfit: pos.takeProfit,
        ticketId: pos.ticketId,
        reason: `Stop-loss hit on ticket ${pos.ticketId} at $${pos.closePrice?.toFixed(2) ?? pos.stopLoss.toFixed(2)}.`,
      });
    }
    for (const pos of closedTp) {
      this.publishVoiceEvent({
        type: 'TP_HIT',
        timeframe: 'M1',
        decision: pos.side,
        entryPrice: pos.entryPrice,
        stopLoss: pos.stopLoss,
        takeProfit: pos.takeProfit,
        ticketId: pos.ticketId,
        reason: `Take-profit hit on ticket ${pos.ticketId} at $${pos.closePrice?.toFixed(2) ?? pos.takeProfit.toFixed(2)}.`,
      });
    }

    const health = this.getHealth();
    this.checkHealthTransitionForVoice(health);
    this.emit('tick', {
      tick,
      latestBarM1: this.candlesM1[this.candlesM1.length - 1] ?? null,
      health,
    });
  }

  getHealth(): ConnectionHealth {
    const nowMs = Date.now();
    const evalResult = evaluateFreshnessStatus({
      latestTick: this.latestTick,
      nowMs,
      policy: this.policy,
      transport: this.transport,
      marketState: this.marketState,
      symbolVerified: this.symbolVerified,
      isConnecting: this.isConnecting,
    });

    const clockSkewMs = this.latestTick
      ? this.latestTick.localReceiveTimestampMs - this.latestTick.providerTimestampMs
      : null;

    return {
      status: evalResult.status,
      transport: this.transport,
      signalGate: evalResult.signalGate,
      provider: 'BiQuote',
      source: this.latestTick?.source ?? this.symbolMeta?.source ?? null,
      exchange: this.latestTick?.exchange ?? this.symbolMeta?.exchange ?? null,
      symbolVerified: this.symbolVerified,
      xauusdInActiveList: this.xauusdInActiveList,
      quoteAgeMs: evalResult.quoteAgeMs,
      providerTimestamp: this.latestTick?.providerTimestamp ?? null,
      localReceiveTimestamp: this.latestTick?.localReceiveTimestamp ?? null,
      clockSkewMs,
      marketState: this.marketState,
      ticksReceived: this.ticksReceived,
      duplicatesRejected: this.duplicatesRejected,
      outOfOrderRejected: this.outOfOrderRejected,
      invalidPayloadsRejected: this.invalidPayloadsRejected,
      reconnectCount: this.reconnectCount,
      restFallbackActive: this.restFallbackActive,
      lastError: this.lastError,
      lastCheckedAt: new Date(nowMs).toISOString(),
      policy: this.getPolicy(),
    };
  }

  getSnapshot(): MarketSnapshotPayload {
    return {
      tick: this.latestTick,
      recentTicks: this.recentTicks,
      candlesM1: this.candlesM1,
      candleGapsDetected: this.candleGapsDetected,
      symbolMeta: this.symbolMeta,
      health: this.getHealth(),
    };
  }
}
