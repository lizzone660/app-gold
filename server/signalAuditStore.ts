import fs from 'node:fs';
import path from 'node:path';
import type { NormalizedCandle, TimeframeKey } from '../src/shared/marketTypes.ts';
import {
  DEFAULT_NEWS_BLACKOUT_CONFIG,
  DEFAULT_RISK_CONFIG,
  type NewsBlackoutConfig,
  type RiskManagementConfig,
  type SignalAuditRecord,
  type SignalDecisionSnapshot,
} from '../src/shared/signalTypes.ts';

interface PersistedAuditState {
  riskConfig: RiskManagementConfig;
  blackoutConfig: NewsBlackoutConfig;
  records: SignalAuditRecord[];
}

export class SignalAuditStore {
  private readonly filePath: string;
  private riskConfig: RiskManagementConfig = { ...DEFAULT_RISK_CONFIG };
  private blackoutConfig: NewsBlackoutConfig = { ...DEFAULT_NEWS_BLACKOUT_CONFIG };
  private records: SignalAuditRecord[] = [];
  private lastGateSignature = new Map<string, string>();

  constructor(dataDir = path.resolve(process.cwd(), 'data')) {
    this.filePath = path.join(dataDir, 'signal-audit.json');
    this.load();
  }

  private load(): void {
    try {
      if (!fs.existsSync(this.filePath)) return;
      const raw = fs.readFileSync(this.filePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<PersistedAuditState>;
      if (parsed.riskConfig) {
        this.riskConfig = { ...DEFAULT_RISK_CONFIG, ...parsed.riskConfig };
      }
      if (parsed.blackoutConfig) {
        this.blackoutConfig = { ...DEFAULT_NEWS_BLACKOUT_CONFIG, ...parsed.blackoutConfig };
      }
      if (Array.isArray(parsed.records)) {
        this.records = parsed.records.slice(0, 500);
      }
    } catch {
      // Fall back to clean defaults if file is missing/corrupt
    }
  }

  private save(): void {
    try {
      const dir = path.dirname(this.filePath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      const payload: PersistedAuditState = {
        riskConfig: this.riskConfig,
        blackoutConfig: this.blackoutConfig,
        records: this.records.slice(0, 500),
      };
      fs.writeFileSync(this.filePath, JSON.stringify(payload, null, 2), 'utf8');
    } catch {
      // Non-fatal persistence error
    }
  }

  getRiskConfig(): RiskManagementConfig {
    return { ...this.riskConfig };
  }

  updateRiskConfig(partial: Partial<RiskManagementConfig>): RiskManagementConfig {
    this.riskConfig = {
      ...this.riskConfig,
      ...partial,
    };
    this.save();
    return this.getRiskConfig();
  }

  getBlackoutConfig(): NewsBlackoutConfig {
    return { ...this.blackoutConfig };
  }

  updateBlackoutConfig(partial: Partial<NewsBlackoutConfig>): NewsBlackoutConfig {
    this.blackoutConfig = {
      ...this.blackoutConfig,
      ...partial,
    };
    this.save();
    return this.getBlackoutConfig();
  }

  getRecords(timeframe?: TimeframeKey): SignalAuditRecord[] {
    if (!timeframe) return [...this.records];
    return this.records.filter((r) => r.timeframe === timeframe);
  }

  getDailyRealizedPnlUsd(utcDate = new Date().toISOString().slice(0, 10)): number {
    return this.records
      .filter(
        (r) =>
          r.source === 'LIVE_ENGINE' &&
          r.realizedPnlUsd !== null &&
          r.timestamp.startsWith(utcDate)
      )
      .reduce((sum, r) => sum + (r.realizedPnlUsd ?? 0), 0);
  }

  /**
   * Non-repainting append-only signal logger:
   * - Confirmed BUY/SELL signals lock once per (timeframe, barTime) and are NEVER modified retroactively.
   * - Safety gate blocks (NO TRADE) are logged when the gate reason changes so audit history captures every block without flooding duplicates.
   */
  recordSnapshot(snapshot: SignalDecisionSnapshot): { inserted: boolean; record: SignalAuditRecord | null } {
    if (snapshot.decision === 'BUY' || snapshot.decision === 'SELL') {
      const existing = this.records.find(
        (r) =>
          r.timeframe === snapshot.timeframe &&
          r.barTime === snapshot.barTime &&
          (r.decision === 'BUY' || r.decision === 'SELL')
      );
      if (existing) {
        return { inserted: false, record: existing };
      }

      const rec: SignalAuditRecord = {
        id: snapshot.id,
        timestamp: snapshot.timestamp,
        barTime: snapshot.barTime,
        barOpenTime: snapshot.barOpenTime,
        timeframe: snapshot.timeframe,
        decision: snapshot.decision,
        entryPrice: snapshot.entryPrice,
        stopLoss: snapshot.stopLoss,
        tp1: snapshot.tp1,
        tp2: snapshot.tp2,
        tp3: snapshot.tp3,
        recommendedLots: snapshot.recommendedLots,
        riskUsd: snapshot.riskUsd,
        buyPowerPct: snapshot.marketPower.buyPowerPct,
        sellPowerPct: snapshot.marketPower.sellPowerPct,
        confluenceScore: snapshot.marketPower.confluenceScore,
        adaptiveThreshold: snapshot.marketPower.adaptiveThreshold,
        regime: snapshot.marketPower.regime,
        rationale: snapshot.rationale,
        invalidationCondition: snapshot.invalidationCondition,
        blockedReasons: [],
        outcome: 'OPEN',
        outcomeUpdatedAt: null,
        exitPrice: null,
        realizedPnlUsd: null,
        realizedR: null,
        source: 'LIVE_ENGINE',
      };

      this.records = [rec, ...this.records].slice(0, 500);
      this.lastGateSignature.delete(snapshot.timeframe);
      this.save();
      return { inserted: true, record: rec };
    }

    if (snapshot.decision === 'NO TRADE') {
      const sigKey = `${snapshot.blockedReasons.join('|')}`;
      if (this.lastGateSignature.get(snapshot.timeframe) === sigKey) {
        return { inserted: false, record: null };
      }
      this.lastGateSignature.set(snapshot.timeframe, sigKey);

      const rec: SignalAuditRecord = {
        id: `${snapshot.id}-${Date.now()}`,
        timestamp: snapshot.timestamp,
        barTime: snapshot.barTime,
        barOpenTime: snapshot.barOpenTime,
        timeframe: snapshot.timeframe,
        decision: 'NO TRADE',
        entryPrice: null,
        stopLoss: null,
        tp1: null,
        tp2: null,
        tp3: null,
        recommendedLots: null,
        riskUsd: null,
        buyPowerPct: snapshot.marketPower.buyPowerPct,
        sellPowerPct: snapshot.marketPower.sellPowerPct,
        confluenceScore: snapshot.marketPower.confluenceScore,
        adaptiveThreshold: snapshot.marketPower.adaptiveThreshold,
        regime: snapshot.marketPower.regime,
        rationale: snapshot.rationale,
        invalidationCondition: snapshot.invalidationCondition,
        blockedReasons: snapshot.blockedReasons,
        outcome: 'NOT_ENTERED',
        outcomeUpdatedAt: snapshot.timestamp,
        exitPrice: null,
        realizedPnlUsd: null,
        realizedR: null,
        source: 'LIVE_ENGINE',
      };
      this.records = [rec, ...this.records].slice(0, 500);
      this.save();
      return { inserted: true, record: rec };
    }

    this.lastGateSignature.delete(snapshot.timeframe);
    return { inserted: false, record: null };
  }

  /**
   * Chronologically resolves OPEN BUY/SELL signals against subsequent closed candles
   * without touching any original signal price, timestamp, or rationale.
   */
  reconcileOpenSignals(candles: NormalizedCandle[], timeframe: TimeframeKey): void {
    let changed = false;
    for (const rec of this.records) {
      if (
        rec.timeframe !== timeframe ||
        rec.outcome !== 'OPEN' ||
        (rec.decision !== 'BUY' && rec.decision !== 'SELL') ||
        rec.entryPrice === null ||
        rec.stopLoss === null ||
        rec.tp1 === null
      ) {
        continue;
      }

      const futureBars = candles.filter((c) => c.time > rec.barTime && !c.isOpen);
      if (futureBars.length === 0) continue;

      const isBuy = rec.decision === 'BUY';
      const slDist = Math.max(0.01, Math.abs(rec.entryPrice - rec.stopLoss));
      const riskUsd = rec.riskUsd ?? 100;
      let tp1Hit = false;
      let tp2Hit = false;

      for (const bar of futureBars) {
        if (isBuy) {
          if (bar.low <= (tp1Hit ? rec.entryPrice : rec.stopLoss)) {
            rec.outcome = tp2Hit ? 'TP2_HIT' : tp1Hit ? 'TP1_HIT' : 'SL_HIT';
            rec.exitPrice = tp1Hit ? rec.entryPrice : rec.stopLoss;
            rec.realizedR = tp2Hit ? 1.5 : tp1Hit ? 0.5 : -1.0;
            rec.realizedPnlUsd = Math.round(riskUsd * rec.realizedR * 100) / 100;
            rec.outcomeUpdatedAt = bar.openTime;
            changed = true;
            break;
          }
          if (bar.high >= rec.tp1) tp1Hit = true;
          if (rec.tp2 !== null && bar.high >= rec.tp2) tp2Hit = true;
          if (rec.tp3 !== null && bar.high >= rec.tp3) {
            rec.outcome = 'TP3_HIT';
            rec.exitPrice = rec.tp3;
            rec.realizedR = Math.round(((rec.tp3 - rec.entryPrice) / slDist) * 100) / 100;
            rec.realizedPnlUsd = Math.round(riskUsd * rec.realizedR * 100) / 100;
            rec.outcomeUpdatedAt = bar.openTime;
            changed = true;
            break;
          }
        } else {
          if (bar.high >= (tp1Hit ? rec.entryPrice : rec.stopLoss)) {
            rec.outcome = tp2Hit ? 'TP2_HIT' : tp1Hit ? 'TP1_HIT' : 'SL_HIT';
            rec.exitPrice = tp1Hit ? rec.entryPrice : rec.stopLoss;
            rec.realizedR = tp2Hit ? 1.5 : tp1Hit ? 0.5 : -1.0;
            rec.realizedPnlUsd = Math.round(riskUsd * rec.realizedR * 100) / 100;
            rec.outcomeUpdatedAt = bar.openTime;
            changed = true;
            break;
          }
          if (bar.low <= rec.tp1) tp1Hit = true;
          if (rec.tp2 !== null && bar.low <= rec.tp2) tp2Hit = true;
          if (rec.tp3 !== null && bar.low <= rec.tp3) {
            rec.outcome = 'TP3_HIT';
            rec.exitPrice = rec.tp3;
            rec.realizedR = Math.round(((rec.entryPrice - rec.tp3) / slDist) * 100) / 100;
            rec.realizedPnlUsd = Math.round(riskUsd * rec.realizedR * 100) / 100;
            rec.outcomeUpdatedAt = bar.openTime;
            changed = true;
            break;
          }
        }
      }

      if (rec.outcome === 'OPEN' && futureBars.length >= 60) {
        const lastClose = futureBars[futureBars.length - 1].close;
        const rawR = isBuy
          ? (lastClose - rec.entryPrice) / slDist
          : (rec.entryPrice - lastClose) / slDist;
        rec.outcome = tp2Hit ? 'TP2_HIT' : tp1Hit ? 'TP1_HIT' : 'EXPIRED';
        rec.exitPrice = lastClose;
        rec.realizedR = Math.round(rawR * 100) / 100;
        rec.realizedPnlUsd = Math.round(riskUsd * rec.realizedR * 100) / 100;
        rec.outcomeUpdatedAt = futureBars[futureBars.length - 1].openTime;
        changed = true;
      }
    }

    if (changed) {
      this.save();
    }
  }
}
