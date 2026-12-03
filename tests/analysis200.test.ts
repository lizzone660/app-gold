import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluate200Methods } from '../src/shared/analysis200Registry.ts';
import type { AnalysisCategoryCode, MacroCrossMarketContext } from '../src/shared/analysisTypes.ts';
import { computeAllIndicators } from '../src/shared/indicators.ts';
import type { IndicatorBarInput } from '../src/shared/indicatorTypes.ts';
import type { ConnectionHealth, NormalizedTick } from '../src/shared/marketTypes.ts';
import { detectSwingPoints, evaluateSmcAndStructure } from '../src/shared/smcEngine.ts';

function makeBar(
  idx: number,
  open: number,
  high: number,
  low: number,
  close: number,
  tickVolume = 40
): IndicatorBarInput {
  const baseSec = Math.floor(Date.parse('2026-12-02T08:00:00Z') / 1000);
  const t = baseSec + idx * 60;
  return {
    time: t,
    openTime: new Date(t * 1000).toISOString(),
    open,
    high,
    low,
    close,
    volume: 0,
    tickVolume,
  };
}

function buildSmcTestSeries(): IndicatorBarInput[] {
  // Craft a deterministic ~80-bar sequence containing:
  // - Early swing low & swing high + Equal Highs (3615.0)
  // - Bullish displacement & Bullish FVG + BOS above swing high
  // - Liquidity sweep above 3622 followed by bearish displacement CHoCH/MSS & Bearish FVG
  const pattern: Array<[number, number, number, number]> = [
    [3600, 3602, 3599, 3601],
    [3601, 3603, 3600, 3602],
    [3602, 3604, 3601, 3603],
    [3603, 3606, 3602, 3605], // Swing high ~3606
    [3605, 3605.5, 3601, 3602],
    [3602, 3603, 3598, 3599],
    [3599, 3600, 3596, 3597], // Swing low ~3596
    [3597, 3599, 3596.5, 3598.5],
    [3598.5, 3601, 3598, 3600.5],
    [3600.5, 3603, 3600, 3602.5],
    [3602.5, 3608, 3602, 3607.5], // BOS bullish above 3606 + FVG potential
    [3607.5, 3615.0, 3607, 3614.2], // Swing high 3615.0
    [3614.2, 3614.5, 3610, 3611],
    [3611, 3612, 3606, 3607],
    [3607, 3608, 3603, 3604.5], // Swing low ~3603
    [3604.5, 3607, 3604, 3606.5],
    [3606.5, 3611, 3606, 3610.5],
    [3610.5, 3615.05, 3610, 3614.5], // EQH near 3615.0
    [3614.5, 3614.8, 3609, 3610],
    [3610, 3611, 3605, 3606], // Swing low ~3605
    [3606, 3609, 3605.5, 3608.5],
    [3608.5, 3612, 3608, 3611.5],
    [3611.5, 3619, 3611.2, 3618.5], // Strong displacement candle leaving bullish FVG (3612 -> 3614+)
    [3618.5, 3622, 3614, 3621],
    [3621, 3622.5, 3618, 3619.5], // Swing high 3622.5
    [3619.5, 3624.8, 3617, 3618.2], // Wick sweep above 3622.5, closes back below!
    [3618.2, 3618.5, 3611, 3611.5], // Bearish displacement breaking down
    [3611.5, 3612, 3603, 3604.0], // Bearish FVG + CHoCH/MSS below 3605
    [3604.0, 3606, 3601, 3602],
    [3602, 3604, 3599, 3600],
  ];

  // Prepend 45 warmup oscillation bars so ATR/RSI/EMA/SMA/Hurst have plenty of history
  const bars: IndicatorBarInput[] = [];
  for (let i = 0; i < 45; i++) {
    const base = 3595 + Math.sin(i * 0.4) * 3.5;
    bars.push(makeBar(i, base - 0.5, base + 1.4, base - 1.3, base + 0.4, 35 + (i % 15)));
  }
  for (let k = 0; k < pattern.length; k++) {
    const [o, h, l, c] = pattern[k];
    bars.push(makeBar(45 + k, o, h, l, c, 65 + (k % 20)));
  }
  return bars;
}

test('detectSwingPoints and evaluateSmcAndStructure identify BOS/CHoCH, OB, FVG, Liquidity Sweeps & Key Levels', () => {
  const bars = buildSmcTestSeries();
  const swings = detectSwingPoints(bars, 3, 3);
  assert.ok(swings.length >= 4, `Expected >= 4 swing points, got ${swings.length}`);

  const d1Bars = Array.from({ length: 12 }, (_, idx) => ({
    time: Math.floor(Date.parse('2026-11-20T00:00:00Z') / 1000) + idx * 86400,
    openTime: new Date(Date.parse('2026-11-20T00:00:00Z') + idx * 86400 * 1000).toISOString(),
    open: 3590 + idx,
    high: 3630 + idx,
    low: 3580 + idx,
    close: 3605 + idx,
  }));

  const smc = evaluateSmcAndStructure(bars, 'M1', d1Bars);
  assert.equal(smc.timeframe, 'M1');
  assert.ok(smc.structureBreaks.length >= 2, `Expected BOS/CHoCH/MSS breaks, got ${smc.structureBreaks.length}`);
  assert.ok(smc.fvgs.length >= 1, `Expected FVGs detected, got ${smc.fvgs.length}`);
  assert.ok(smc.orderBlocks.length >= 1, `Expected Order Blocks detected, got ${smc.orderBlocks.length}`);

  const hasSweepOrEq = smc.liquidityEvents.some(
    (e) => e.kind === 'SWEEP' || e.kind === 'EQH' || e.kind === 'EQL' || e.kind === 'BSL' || e.kind === 'SSL'
  );
  assert.ok(hasSweepOrEq, 'Expected liquidity events (Sweep/EQH/EQL/BSL/SSL)');

  assert.ok(smc.keyLevels.some((k) => k.kind === 'PDH'), 'Expected PDH key level');
  assert.ok(smc.keyLevels.some((k) => k.kind === 'PDL'), 'Expected PDL key level');
  assert.ok(smc.keyLevels.some((k) => k.kind === 'PWH'), 'Expected PWH key level');
  assert.ok(smc.premiumDiscount !== null, 'Expected Premium/Discount evaluation');
  assert.ok(smc.fibLevels.length >= 5, 'Expected Fibonacci levels');
});

test('evaluate200Methods registers exact 200 methods across A-J and strictly gates unavailable feeds', () => {
  const bars = buildSmcTestSeries();
  const indicators = computeAllIndicators(bars);
  const d1Bars = Array.from({ length: 12 }, (_, idx) => ({
    time: Math.floor(Date.parse('2026-11-20T00:00:00Z') / 1000) + idx * 86400,
    openTime: new Date(Date.parse('2026-11-20T00:00:00Z') + idx * 86400 * 1000).toISOString(),
    open: 3590 + idx,
    high: 3630 + idx,
    low: 3580 + idx,
    close: 3605 + idx,
  }));
  const smc = evaluateSmcAndStructure(bars, 'M1', d1Bars);

  const tick: NormalizedTick = {
    id: 'tick-1',
    symbol: 'XAUUSD',
    description: 'Gold vs US Dollar',
    bid: 3600.1,
    ask: 3600.4,
    mid: 3600.25,
    spread: 0.3,
    high: 3624.8,
    low: 3591.2,
    direction: 'DOWN',
    dayDiffPercent: -0.22,
    marketState: 'open',
    source: 'ScoreCM.com',
    exchange: 'OTC',
    providerTimestamp: bars[bars.length - 1].openTime,
    providerTimestampMs: bars[bars.length - 1].time * 1000,
    localReceiveTimestamp: new Date(bars[bars.length - 1].time * 1000 + 250).toISOString(),
    localReceiveTimestampMs: bars[bars.length - 1].time * 1000 + 250,
    quoteAgeMs: 250,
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
    quoteAgeMs: 250,
    providerTimestamp: tick.providerTimestamp,
    localReceiveTimestamp: tick.localReceiveTimestamp,
    clockSkewMs: 250,
    marketState: 'open',
    ticksReceived: 120,
    duplicatesRejected: 2,
    outOfOrderRejected: 0,
    invalidPayloadsRejected: 0,
    reconnectCount: 0,
    restFallbackActive: false,
    lastError: null,
    lastCheckedAt: tick.localReceiveTimestamp,
    policy: { targetLiveAgeMs: 2000, warnAfterMs: 2000, blockSignalsAfterMs: 5000 },
  };

  const macro: MacroCrossMarketContext = {
    fetchedAt: tick.localReceiveTimestamp,
    xagusd: {
      symbol: 'XAGUSD',
      available: true,
      mid: 43.6,
      dayDiffPercent: 1.5,
      timestamp: tick.providerTimestamp,
      source: 'Broker 1',
      closes: Array.from({ length: 40 }, (_, i) => 42.5 + i * 0.03),
      barsTimestamp: tick.providerTimestamp,
    },
    dxy: {
      symbol: 'DXY',
      available: true,
      mid: 104.76,
      dayDiffPercent: 0.3,
      timestamp: tick.providerTimestamp,
      source: 'Broker 1',
      closes: Array.from({ length: 40 }, (_, i) => 104.2 + i * 0.015),
      barsTimestamp: tick.providerTimestamp,
    },
    xauusdD1Bars: d1Bars,
    calendarEvents: [
      {
        id: 'ev-1',
        eventId: '8401',
        time: new Date(Date.now() + 90 * 60_000).toISOString(),
        countryCode: 'US',
        currency: 'USD',
        name: 'Nonfarm Payrolls (NFP)',
        importance: 'high',
        type: 'indicator',
        actual: null,
        forecast: 185,
        previous: 170,
        unit: 'none',
        multiplier: 'thousands',
        timeMode: 'exact',
        source: 'biquote',
      },
      {
        id: 'ev-2',
        eventId: '8402',
        time: new Date(Date.now() - 3600_000).toISOString(),
        countryCode: 'US',
        currency: 'USD',
        name: 'CPI Core YoY',
        importance: 'high',
        type: 'indicator',
        actual: 3.1,
        forecast: 3.0,
        previous: 3.0,
        unit: '%',
        multiplier: 'none',
        timeMode: 'exact',
        source: 'biquote',
      },
    ],
    calendarAvailable: true,
    calendarError: null,
  };

  const evalWithMacro = evaluate200Methods({
    bars,
    timeframe: 'M1',
    tick,
    indicators,
    smc,
    macro,
    health,
  });

  assert.equal(evalWithMacro.totalMethods, 200);
  assert.equal(evalWithMacro.methods.length, 200);

  const uniqueIds = new Set(evalWithMacro.methods.map((m) => m.id));
  assert.equal(uniqueIds.size, 200, 'Expected 200 unique method IDs');

  const categories: AnalysisCategoryCode[] = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'];
  for (const cat of categories) {
    const inCat = evalWithMacro.methods.filter((m) => m.category === cat);
    assert.equal(inCat.length, 20, `Category ${cat} should have exactly 20 methods`);
  }

  for (const m of evalWithMacro.methods) {
    assert.ok(m.timestamp.length > 0, `Method ${m.id} missing timestamp`);
    assert.ok(m.dataRequirement.length > 0, `Method ${m.id} missing dataRequirement`);
    assert.ok(m.reason.length > 0, `Method ${m.id} missing reason`);
  }

  // Strictly gated feeds MUST stay UNAVAILABLE with confidence 0
  const mustBeUnavailable = [
    'F17', 'F18', 'F19', 'F20',
    'G05', 'G06', 'G07', 'G08', 'G09', 'G10', 'G11', 'G12', 'G13', 'G14', 'G15', 'G16', 'G17', 'G18', 'G19', 'G20',
    'H18',
    'I16', 'I17', 'I18', 'I19', 'I20',
  ];
  for (const id of mustBeUnavailable) {
    const found = evalWithMacro.methods.find((m) => m.id === id);
    assert.ok(found, `Missing method ${id}`);
    assert.equal(found.status, 'UNAVAILABLE', `${id} must stay UNAVAILABLE`);
    assert.equal(found.result, 'UNAVAILABLE', `${id} result must be UNAVAILABLE`);
    assert.equal(found.confidence, 0, `${id} confidence must be 0`);
  }

  // BiQuote cross-market & calendar modules MUST be ACTIVE when macro is supplied
  for (const activeId of ['F10', 'F11', 'F12', 'F13', 'F14', 'I01', 'I02', 'I03']) {
    const found = evalWithMacro.methods.find((m) => m.id === activeId);
    assert.ok(found, `Missing method ${activeId}`);
    assert.equal(found.status, 'ACTIVE', `${activeId} should be ACTIVE with macro context`);
  }

  // When macro is null, XAG/DXY/Calendar methods report UNAVAILABLE cleanly
  const evalNoMacro = evaluate200Methods({
    bars,
    timeframe: 'M1',
    tick,
    indicators,
    smc,
    macro: null,
    health,
  });
  assert.equal(evalNoMacro.methods.find((m) => m.id === 'F10')?.status, 'UNAVAILABLE');
  assert.equal(evalNoMacro.methods.find((m) => m.id === 'I01')?.status, 'UNAVAILABLE');
});
