import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { classifyGoldNews } from '../server/newsService.ts';
import { SignalAuditStore } from '../server/signalAuditStore.ts';
import { evaluate200Methods } from '../src/shared/analysis200Registry.ts';
import type { EconomicCalendarEvent } from '../src/shared/analysisTypes.ts';
import { computeAllIndicators } from '../src/shared/indicators.ts';
import type { IndicatorBarInput, MultiTimeframeIndicatorRow } from '../src/shared/indicatorTypes.ts';
import type { ConnectionHealth, NormalizedCandle, NormalizedTick } from '../src/shared/marketTypes.ts';
import { computeMarketPower, evaluateM1EntryDecision, evaluateNewsBlackout } from '../src/shared/signalEngine.ts';
import { DEFAULT_NEWS_BLACKOUT_CONFIG, DEFAULT_RISK_CONFIG } from '../src/shared/signalTypes.ts';
import { evaluateSmcAndStructure } from '../src/shared/smcEngine.ts';

function makeBar(
  idx: number,
  open: number,
  high: number,
  low: number,
  close: number,
  isOpen = false
): IndicatorBarInput {
  const baseSec = Math.floor(Date.parse('2026-12-02T13:00:00Z') / 1000);
  const t = baseSec + idx * 60;
  return {
    time: t,
    openTime: new Date(t * 1000).toISOString(),
    open,
    high,
    low,
    close,
    volume: 0,
    tickVolume: 55,
    isOpen,
  };
}

function makeBullishBars(count = 120): IndicatorBarInput[] {
  const bars: IndicatorBarInput[] = [];
  let price = 3600;
  for (let i = 0; i < count; i++) {
    const phase = (i + 5) % 10;
    const wave = phase < 7 ? 0.95 : -0.85;
    const o = price;
    const c = price + wave;
    const h = Math.max(o, c) + 0.55;
    const l = Math.min(o, c) - 0.45;
    bars.push(makeBar(i, o, h, l, c, false));
    price = c;
  }
  return bars;
}

function makeHealthyTick(bar: IndicatorBarInput, spread = 0.25): { tick: NormalizedTick; health: ConnectionHealth } {
  const bid = Number((bar.close - spread / 2).toFixed(2));
  const ask = Number((bar.close + spread / 2).toFixed(2));
  const tick: NormalizedTick = {
    id: `t-${bar.time}`,
    symbol: 'XAUUSD',
    description: 'Gold vs US Dollar',
    bid,
    ask,
    mid: bar.close,
    spread,
    high: bar.high,
    low: bar.low,
    direction: 'UP',
    dayDiffPercent: 0.35,
    source: 'ScoreCM.com',
    exchange: 'OTC',
    providerTimestamp: bar.openTime,
    providerTimestampMs: bar.time * 1000,
    localReceiveTimestamp: new Date(bar.time * 1000 + 300).toISOString(),
    localReceiveTimestampMs: bar.time * 1000 + 300,
    quoteAgeMs: 300,
    marketState: 'open',
    transport: 'signalr',
  };
  const health: ConnectionHealth = {
    status: 'LIVE',
    transport: 'signalr',
    signalGate: 'READY_PHASE1_MONITORING',
    provider: 'BiQuote',
    source: 'ScoreCM.com',
    exchange: 'OTC',
    symbolVerified: true,
    xauusdInActiveList: true,
    quoteAgeMs: 300,
    providerTimestamp: tick.providerTimestamp,
    localReceiveTimestamp: tick.localReceiveTimestamp,
    clockSkewMs: 300,
    marketState: 'open',
    ticksReceived: 50,
    duplicatesRejected: 0,
    outOfOrderRejected: 0,
    invalidPayloadsRejected: 0,
    reconnectCount: 0,
    restFallbackActive: false,
    lastError: null,
    lastCheckedAt: tick.localReceiveTimestamp,
    policy: { targetLiveAgeMs: 2000, warnAfterMs: 2000, blockSignalsAfterMs: 5000 },
  };
  return { tick, health };
}

function makeMtfRows(bias: 'BULLISH' | 'BEARISH' | 'NEUTRAL'): MultiTimeframeIndicatorRow[] {
  return (['M1', 'M5', 'M15', 'M30', 'H1', 'H4'] as const).map((tf) => ({
    timeframe: tf,
    barCount: 120,
    latestClose: 3650,
    lastBarTime: '2026-12-02T14:59:00Z',
    ema20Bias: bias,
    ema50Bias: bias,
    supertrendBias: bias,
    rsiValue: bias === 'BULLISH' ? 62 : bias === 'BEARISH' ? 38 : 50,
    rsiBias: bias,
    macdBias: bias,
    stochBias: bias,
    adxValue: 28,
    dmiBias: bias,
    atrValue: 1.4,
    bbBias: bias,
    chopValue: 42,
    consensusBias: bias,
    bullishCount: bias === 'BULLISH' ? 18 : 4,
    bearishCount: bias === 'BEARISH' ? 18 : 4,
    neutralCount: 10,
  }));
}

test('evaluateNewsBlackout enforces pre/post windows strictly for exact high-impact USD releases', () => {
  const eventTimeMs = Date.parse('2026-12-02T13:30:00Z');
  const events: EconomicCalendarEvent[] = [
    {
      id: 'ev-nfp',
      eventId: '101',
      time: new Date(eventTimeMs).toISOString(),
      countryCode: 'US',
      currency: 'USD',
      name: 'Nonfarm Payrolls',
      importance: 'high',
      type: 'indicator',
      actual: null,
      forecast: 180,
      previous: 175,
      unit: 'none',
      multiplier: 'thousands',
      timeMode: 'exact',
      source: 'biquote',
    },
    {
      id: 'ev-tentative',
      eventId: '102',
      time: new Date(eventTimeMs).toISOString(),
      countryCode: 'US',
      currency: 'USD',
      name: 'Tentative Fed Speech',
      importance: 'high',
      type: 'speech',
      actual: null,
      forecast: null,
      previous: null,
      unit: '',
      multiplier: '',
      timeMode: 'tentative',
      source: 'biquote',
    },
  ];

  const inside = evaluateNewsBlackout(events, DEFAULT_NEWS_BLACKOUT_CONFIG, eventTimeMs - 10 * 60_000);
  assert.equal(inside.active, true);
  assert.equal(inside.triggerEvent?.id, 'ev-nfp');

  const outside = evaluateNewsBlackout(events, DEFAULT_NEWS_BLACKOUT_CONFIG, eventTimeMs - 25 * 60_000);
  assert.equal(outside.active, false);
  assert.equal(outside.minutesToNextEvent, 25);

  const disabled = evaluateNewsBlackout(
    events,
    { ...DEFAULT_NEWS_BLACKOUT_CONFIG, enabled: false },
    eventTimeMs
  );
  assert.equal(disabled.active, false);
});

test('evaluateM1EntryDecision enforces NO TRADE on stale feed, market closed, wide spread, and active news blackout', () => {
  const bars = makeBullishBars(120);
  const last = bars[bars.length - 1];
  const { tick, health } = makeHealthyTick(last, 0.25);
  const indicators = computeAllIndicators(bars);
  const smc = evaluateSmcAndStructure(bars, 'M1', []);
  const analysis200 = evaluate200Methods({
    bars,
    timeframe: 'M1',
    tick,
    indicators,
    smc,
    macro: null,
    health,
  });
  const mtfRows = makeMtfRows('BULLISH');

  // 1. Stale quote blocks signals
  const staleRes = evaluateM1EntryDecision({
    bars,
    timeframe: 'M1',
    tick,
    health: { ...health, status: 'STALE', signalGate: 'BLOCKED_STALE', quoteAgeMs: 6500 },
    indicators,
    smc,
    analysis200,
    mtfRows,
    calendarEvents: [],
    nowMs: last.time * 1000,
  });
  assert.equal(staleRes.decision, 'NO TRADE');
  assert.equal(staleRes.entryPrice, null);
  assert.ok(staleRes.blockedReasons.some((r) => r.toLowerCase().includes('stale')));

  // 2. Market closed blocks signals
  const closedRes = evaluateM1EntryDecision({
    bars,
    timeframe: 'M1',
    tick: { ...tick, marketState: 'closed' },
    health: { ...health, status: 'MARKET_CLOSED', marketState: 'closed' },
    indicators,
    smc,
    analysis200,
    mtfRows,
    calendarEvents: [],
    nowMs: last.time * 1000,
  });
  assert.equal(closedRes.decision, 'NO TRADE');
  assert.ok(closedRes.blockedReasons.some((r) => r.toLowerCase().includes('closed')));

  // 3. Excessive spread blocks signals
  const wideSpread = evaluateM1EntryDecision({
    bars,
    timeframe: 'M1',
    tick: { ...tick, spread: 1.25, ask: Number((tick.bid + 1.25).toFixed(2)) },
    health,
    indicators,
    smc,
    analysis200,
    mtfRows,
    calendarEvents: [],
    riskConfig: { ...DEFAULT_RISK_CONFIG, maxSpreadUsd: 0.6 },
    nowMs: last.time * 1000,
  });
  assert.equal(wideSpread.decision, 'NO TRADE');
  assert.ok(wideSpread.blockedReasons.some((r) => r.toLowerCase().includes('spread')));

  // 4. Active high-impact news blackout blocks signals
  const eventNow: EconomicCalendarEvent = {
    id: 'cpi-now',
    eventId: '999',
    time: new Date(last.time * 1000 + 5 * 60_000).toISOString(),
    countryCode: 'US',
    currency: 'USD',
    name: 'US CPI MoM',
    importance: 'high',
    type: 'indicator',
    actual: null,
    forecast: 0.3,
    previous: 0.2,
    unit: '%',
    multiplier: 'none',
    timeMode: 'exact',
    source: 'biquote',
  };
  const blackoutRes = evaluateM1EntryDecision({
    bars,
    timeframe: 'M1',
    tick,
    health,
    indicators,
    smc,
    analysis200,
    mtfRows,
    calendarEvents: [eventNow],
    nowMs: last.time * 1000,
  });
  assert.equal(blackoutRes.decision, 'NO TRADE');
  assert.equal(blackoutRes.blackoutStatus.active, true);
});

test('computeMarketPower stays balanced on neutral evidence and produces sized Bid/Ask entry levels on strong bullish alignment', () => {
  const bars = makeBullishBars(120);
  const last = bars[bars.length - 1];
  const { tick, health } = makeHealthyTick(last, 0.25);
  const indicators = computeAllIndicators(bars);
  const smc = evaluateSmcAndStructure(bars, 'M1', []);
  const analysis200 = evaluate200Methods({
    bars,
    timeframe: 'M1',
    tick,
    indicators,
    smc,
    macro: null,
    health,
  });

  const bullPower = computeMarketPower({
    indicators,
    smc,
    analysis200,
    mtfRows: makeMtfRows('BULLISH'),
    thresholdProfile: 'SCALP_AGGRESSIVE',
    utcHour: 14,
  });
  assert.ok(bullPower.buyPowerPct + bullPower.sellPowerPct > 99.9 && bullPower.buyPowerPct + bullPower.sellPowerPct <= 100.1);
  assert.ok(bullPower.buyPowerPct > 55, `Expected BUY power > 55%, got ${bullPower.buyPowerPct}`);

  const decision = evaluateM1EntryDecision({
    bars,
    timeframe: 'M1',
    tick,
    health,
    indicators,
    smc,
    analysis200,
    mtfRows: makeMtfRows('BULLISH'),
    calendarEvents: [],
    riskConfig: {
      ...DEFAULT_RISK_CONFIG,
      thresholdProfile: 'SCALP_AGGRESSIVE',
      accountBalanceUsd: 10_000,
      riskPerTradePct: 1.0,
    },
    nowMs: last.time * 1000,
  });

  assert.equal(decision.decision, 'BUY');
  assert.equal(decision.entryPrice, tick.ask);
  assert.ok(decision.stopLoss !== null && decision.stopLoss < decision.entryPrice!);
  assert.ok(decision.tp1 !== null && decision.tp1 > decision.entryPrice!);
  assert.ok(decision.tp2 !== null && decision.tp2 > decision.tp1!);
  assert.ok(decision.tp3 !== null && decision.tp3 > decision.tp2!);
  assert.ok(decision.recommendedLots !== null && decision.recommendedLots >= 0.01);
  assert.equal(decision.riskUsd, 100);
  assert.ok(decision.rationale.length >= 2);
  assert.ok(decision.invalidationCondition.includes(String(decision.stopLoss.toFixed(2))));
});

test('SignalAuditStore is strictly non-repainting for duplicate (timeframe, barTime) and reconciles outcomes chronologically', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gold-audit-'));
  try {
    const store = new SignalAuditStore(tmpDir);
    const baseSnapshot = {
      id: 'sig-M1-1000-BUY',
      alertId: 'alert-M1-1000-BUY',
      timestamp: '2026-12-02T14:00:00.000Z',
      barTime: 1_764_684_000,
      barOpenTime: '2026-12-02T14:00:00.000Z',
      expiresAt: '2026-12-02T14:01:30.000Z',
      timeframe: 'M1' as const,
      decision: 'BUY' as const,
      buttonState: 'CONFIRMED' as const,
      marketPower: {
        buyPowerPct: 74,
        sellPowerPct: 26,
        netAdvantagePct: 48,
        advantageLabel: 'BUY ADVANTAGE' as const,
        confluenceScore: 7.5,
        adaptiveThreshold: 6.0,
        regime: 'TRENDING_BULL' as const,
        mtfScore: 80,
        mtfAlignedCount: 5,
        mtfTotalCount: 5,
        familyScores: [],
      },
      entryPrice: 3650.0,
      stopLoss: 3648.0,
      tp1: 3652.0,
      tp2: 3654.0,
      tp3: 3656.0,
      slDistanceUsd: 2.0,
      pipConvention: '1 XAUUSD pip = $0.10 (10 points; 40 pips = $4.00)',
      projectedMovePips: 60.0,
      stopLossPips: 20.0,
      tp1Pips: 20.0,
      tp2Pips: 40.0,
      tp3Pips: 60.0,
      riskRewardTp1: 1.0,
      riskRewardTp2: 2.0,
      riskRewardTp3: 3.0,
      recommendedLots: 0.5,
      riskUsd: 100,
      spreadUsd: 0.25,
      quoteAgeMs: 250,
      volatilityLabel: 'ATR $1.40 (14.0 pips) · TRENDING BULL',
      qualificationChecklist: [],
      rationale: ['Original rationale locked'],
      invalidationCondition: 'M1 close below $3648.00',
      blockedReasons: [],
      blackoutStatus: {
        active: false,
        reason: null,
        triggerEvent: null,
        minutesRemaining: null,
        nextUpcomingEvent: null,
        minutesToNextEvent: null,
      },
      mtfSummary: [],
    };

    const first = store.recordSnapshot(baseSnapshot);
    assert.equal(first.inserted, true);

    // Attempt to overwrite same barTime with shifted price -> must NOT repaint
    const second = store.recordSnapshot({
      ...baseSnapshot,
      entryPrice: 3665.0,
      rationale: ['Modified rationale'],
    });
    assert.equal(second.inserted, false);
    assert.equal(store.getRecords('M1')[0].entryPrice, 3650.0);
    assert.deepEqual(store.getRecords('M1')[0].rationale, ['Original rationale locked']);

    // Reconcile chronologically when a subsequent closed bar sweeps SL
    const futureCandles: NormalizedCandle[] = [
      {
        time: 1_764_684_060,
        openTime: '2026-12-02T14:01:00.000Z',
        open: 3650.0,
        high: 3650.5,
        low: 3647.2,
        close: 3647.5,
        tickVolume: 40,
        isOpen: false,
      },
    ];
    store.reconcileOpenSignals(futureCandles, 'M1');
    const resolved = store.getRecords('M1')[0];
    assert.equal(resolved.outcome, 'SL_HIT');
    assert.equal(resolved.realizedPnlUsd, -100);
    assert.equal(resolved.entryPrice, 3650.0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('classifyGoldNews tags Gold direct, Fed macro, and broader market headlines accurately', () => {
  assert.equal(classifyGoldNews('XAUUSD rallies as bullion breaks record').relevance, 'GOLD_DIRECT');
  assert.equal(classifyGoldNews('Federal Reserve FOMC keeps policy rate unchanged').relevance, 'FED_MACRO');
  assert.equal(classifyGoldNews('Regional logistics index ticks slightly higher').relevance, 'BROADER_MARKET');
});
