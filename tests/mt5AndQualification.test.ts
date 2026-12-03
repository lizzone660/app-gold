import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { Mt5ExecutionService } from '../server/mt5Service.ts';
import { issueOverlayToken, verifyOverlayBearerHeader } from '../server/overlayAuth.ts';
import { evaluate200Methods } from '../src/shared/analysis200Registry.ts';
import { computeAllIndicators } from '../src/shared/indicators.ts';
import type { IndicatorBarInput, MultiTimeframeIndicatorRow } from '../src/shared/indicatorTypes.ts';
import type { ConnectionHealth, NormalizedTick } from '../src/shared/marketTypes.ts';
import { evaluateM1EntryDecision } from '../src/shared/signalEngine.ts';
import { DEFAULT_RISK_CONFIG, XAUUSD_PIP_SIZE_USD } from '../src/shared/signalTypes.ts';
import { evaluateSmcAndStructure } from '../src/shared/smcEngine.ts';

function makeScalpBars(count: number, atrScale: number): IndicatorBarInput[] {
  const baseSec = Math.floor(Date.parse('2026-12-02T14:00:00Z') / 1000);
  const bars: IndicatorBarInput[] = [];
  let price = 3650;
  for (let i = 0; i < count; i++) {
    const phase = (i + 5) % 10;
    const wave = (phase < 7 ? 0.95 : -0.85) * atrScale;
    const o = price;
    const c = price + wave;
    const h = Math.max(o, c) + 0.55 * atrScale;
    const l = Math.min(o, c) - 0.45 * atrScale;
    const t = baseSec + i * 60;
    bars.push({
      time: t,
      openTime: new Date(t * 1000).toISOString(),
      open: o,
      high: h,
      low: l,
      close: c,
      volume: 0,
      tickVolume: 60,
      isOpen: false,
    });
    price = c;
  }
  return bars;
}

function makeTickAndHealth(bar: IndicatorBarInput, spread = 0.25): { tick: NormalizedTick; health: ConnectionHealth } {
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
    dayDiffPercent: 0.42,
    source: 'ScoreCM.com',
    exchange: 'OTC',
    providerTimestamp: bar.openTime,
    providerTimestampMs: bar.time * 1000,
    localReceiveTimestamp: new Date(bar.time * 1000 + 200).toISOString(),
    localReceiveTimestampMs: bar.time * 1000 + 200,
    quoteAgeMs: 200,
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
    quoteAgeMs: 200,
    providerTimestamp: tick.providerTimestamp,
    localReceiveTimestamp: tick.localReceiveTimestamp,
    clockSkewMs: 200,
    marketState: 'open',
    ticksReceived: 120,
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

function makeBullMtf(): MultiTimeframeIndicatorRow[] {
  return (['M1', 'M5', 'M15', 'M30', 'H1', 'H4'] as const).map((tf) => ({
    timeframe: tf,
    barCount: 120,
    latestClose: 3720,
    lastBarTime: '2026-12-02T15:59:00Z',
    ema20Bias: 'BULLISH',
    ema50Bias: 'BULLISH',
    supertrendBias: 'BULLISH',
    rsiValue: 61,
    rsiBias: 'BULLISH',
    macdBias: 'BULLISH',
    stochBias: 'BULLISH',
    adxValue: 30,
    dmiBias: 'BULLISH',
    atrValue: 1.6,
    bbBias: 'BULLISH',
    chopValue: 40,
    consensusBias: 'BULLISH',
    bullishCount: 20,
    bearishCount: 3,
    neutralCount: 8,
  }));
}

test('40-pip minimum setup filter strictly enforces XAUUSD $0.10/pip criterion', () => {
  assert.equal(XAUUSD_PIP_SIZE_USD, 0.1);

  // Low-volatility regime (< 40 pips TP3 room) must stay WAIT / ANALYZING, never CONFIRMED
  const tightBars = makeScalpBars(120, 0.35);
  const tightLast = tightBars[tightBars.length - 1];
  const tightFeed = makeTickAndHealth(tightLast, 0.15);
  const tightInd = computeAllIndicators(tightBars);
  const tightSmc = evaluateSmcAndStructure(tightBars, 'M1', []);
  const tight200 = evaluate200Methods({
    bars: tightBars,
    timeframe: 'M1',
    tick: tightFeed.tick,
    indicators: tightInd,
    smc: tightSmc,
    macro: null,
    health: tightFeed.health,
  });

  const rejectedTight = evaluateM1EntryDecision({
    bars: tightBars,
    timeframe: 'M1',
    tick: tightFeed.tick,
    health: tightFeed.health,
    indicators: tightInd,
    smc: tightSmc,
    analysis200: tight200,
    mtfRows: makeBullMtf(),
    calendarEvents: [],
    riskConfig: {
      ...DEFAULT_RISK_CONFIG,
      thresholdProfile: 'SCALP_AGGRESSIVE',
      minTargetPips: 40,
    },
    nowMs: tightLast.time * 1000,
  });

  assert.equal(rejectedTight.decision, 'WAIT');
  assert.notEqual(rejectedTight.buttonState, 'CONFIRMED');
  assert.ok(rejectedTight.projectedMovePips < 40);
  const targetGateTight = rejectedTight.qualificationChecklist.find((g) => g.id === 'target40pips');
  assert.equal(targetGateTight?.passed, false);

  // High-volatility bullish alignment (>= 40 pips target room) passes all 9 gates & confirms BUY
  const wideBars = makeScalpBars(120, 1.35);
  const wideLast = wideBars[wideBars.length - 1];
  const wideFeed = makeTickAndHealth(wideLast, 0.25);
  const wideInd = computeAllIndicators(wideBars);
  const wideSmc = evaluateSmcAndStructure(wideBars, 'M1', []);
  const wide200 = evaluate200Methods({
    bars: wideBars,
    timeframe: 'M1',
    tick: wideFeed.tick,
    indicators: wideInd,
    smc: wideSmc,
    macro: null,
    health: wideFeed.health,
  });

  const confirmedWide = evaluateM1EntryDecision({
    bars: wideBars,
    timeframe: 'M1',
    tick: wideFeed.tick,
    health: wideFeed.health,
    indicators: wideInd,
    smc: wideSmc,
    analysis200: wide200,
    mtfRows: makeBullMtf(),
    calendarEvents: [],
    riskConfig: {
      ...DEFAULT_RISK_CONFIG,
      thresholdProfile: 'SCALP_AGGRESSIVE',
      minTargetPips: 40,
    },
    nowMs: wideLast.time * 1000,
  });

  assert.equal(confirmedWide.decision, 'BUY');
  assert.equal(confirmedWide.buttonState, 'CONFIRMED');
  assert.ok(confirmedWide.projectedMovePips >= 40);
  assert.ok(confirmedWide.expiresAt !== null);
  assert.equal(confirmedWide.qualificationChecklist.length, 9);
  assert.ok(confirmedWide.qualificationChecklist.every((g) => g.passed));
});

test('Mt5ExecutionService executes DEMO safely, blocks duplicates/expired/excess positions, and honors Emergency Kill Switch', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gold-mt5-'));
  try {
    const mt5 = new Mt5ExecutionService(tmpDir);
    const bars = makeScalpBars(120, 1.35);
    const last = bars[bars.length - 1];
    const { tick, health } = makeTickAndHealth(last, 0.25);
    const ind = computeAllIndicators(bars);
    const smc = evaluateSmcAndStructure(bars, 'M1', []);
    const a200 = evaluate200Methods({ bars, timeframe: 'M1', tick, indicators: ind, smc, macro: null, health });

    const nowMs = last.time * 1000;
    const confirmed = evaluateM1EntryDecision({
      bars,
      timeframe: 'M1',
      tick,
      health,
      indicators: ind,
      smc,
      analysis200: a200,
      mtfRows: makeBullMtf(),
      calendarEvents: [],
      riskConfig: { ...DEFAULT_RISK_CONFIG, thresholdProfile: 'SCALP_AGGRESSIVE', maxOpenPositions: 1 },
      nowMs,
    });
    assert.equal(confirmed.buttonState, 'CONFIRMED');

    // Boots safely in DEMO with Auto Execution OFF
    const initialStatus = mt5.getStatus(tick);
    assert.equal(initialStatus.settings.executionMode, 'DEMO');
    assert.equal(initialStatus.settings.autoExecutionEnabled, false);

    // 1. LIVE_EA cannot be enabled without explicit authorization & secret
    const denyLive = mt5.updateControlSettings({
      executionMode: 'LIVE_EA',
      confirmLiveAuthorization: 'AUTHORIZE_LIVE_EXNESS_EA',
      tick,
    });
    assert.equal(denyLive.ok, false);
    assert.equal(mt5.getStatus(tick).settings.executionMode, 'DEMO');

    // 2. Execute confirmed BUY in DEMO
    const exec1 = mt5.executeSignalOrder({
      snapshot: confirmed,
      tick,
      health,
      riskConfig: { ...DEFAULT_RISK_CONFIG, maxOpenPositions: 1 },
      nowMs: nowMs + 1000,
    });
    assert.equal(exec1.status, 'FILLED_DEMO');
    assert.ok(exec1.ticketId?.startsWith('MT5-DEMO-'));

    // 3. Duplicate alertId is strictly rejected
    const dupExec = mt5.executeSignalOrder({
      snapshot: confirmed,
      tick,
      health,
      riskConfig: { ...DEFAULT_RISK_CONFIG, maxOpenPositions: 1 },
      nowMs: nowMs + 2000,
    });
    assert.equal(dupExec.status, 'REJECTED');
    assert.ok(dupExec.message.toLowerCase().includes('duplicate'));

    // 4. Max open positions (1) blocks second different alert
    const execMaxPos = mt5.executeSignalOrder({
      snapshot: { ...confirmed, alertId: 'alert-second-unique' },
      tick,
      health,
      riskConfig: { ...DEFAULT_RISK_CONFIG, maxOpenPositions: 1 },
      nowMs: nowMs + 3000,
    });
    assert.equal(execMaxPos.status, 'REJECTED');
    assert.ok(execMaxPos.message.toLowerCase().includes('max open positions'));

    // 5. Expired signal rejected
    const execExpired = mt5.executeSignalOrder({
      snapshot: { ...confirmed, alertId: 'alert-expired-unique' },
      tick,
      health,
      riskConfig: { ...DEFAULT_RISK_CONFIG, maxOpenPositions: 5 },
      nowMs: Date.parse(confirmed.expiresAt!) + 5000,
    });
    assert.equal(execExpired.status, 'REJECTED');
    assert.ok(execExpired.message.toLowerCase().includes('expired'));

    // 6. Emergency Stop flattens DEMO positions and blocks further execution
    const stopped = mt5.triggerEmergencyStop(tick);
    assert.equal(stopped.settings.emergencyStop, true);
    assert.equal(stopped.settings.autoExecutionEnabled, false);
    assert.equal(stopped.openPositions.length, 0);

    const blockedByKill = mt5.executeSignalOrder({
      snapshot: { ...confirmed, alertId: 'alert-after-estop' },
      tick,
      health,
      riskConfig: DEFAULT_RISK_CONFIG,
      nowMs: nowMs + 4000,
    });
    assert.equal(blockedByKill.status, 'REJECTED');
    assert.ok(blockedByKill.message.toLowerCase().includes('kill switch'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Overlay HMAC Bearer tokens authenticate read-only Android stream and reject tampering', () => {
  const issued = issueOverlayToken(3600);
  assert.equal(issued.scope, 'overlay:read');

  const ok = verifyOverlayBearerHeader(`Bearer ${issued.token}`);
  assert.equal(ok.valid, true);
  assert.equal(ok.payload?.scope, 'overlay:read');

  const tampered = verifyOverlayBearerHeader(`Bearer ${issued.token}tamper`);
  assert.equal(tampered.valid, false);

  const missing = verifyOverlayBearerHeader(undefined);
  assert.equal(missing.valid, false);
});
