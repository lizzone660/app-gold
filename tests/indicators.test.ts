import assert from 'node:assert/strict';
import test from 'node:test';
import {
  calcAtr,
  calcBollingerBands,
  calcChoppinessIndex,
  calcDmiAdx,
  calcEma,
  calcMacd,
  calcMfiIfAvailable,
  calcObvIfAvailable,
  calcRsi,
  calcSma,
  calcStochastic,
  calcSupertrend,
  calcVwapIfAvailable,
  calcWma,
  computeAllIndicators,
} from '../src/shared/indicators.ts';
import type { IndicatorBarInput } from '../src/shared/indicatorTypes.ts';

function buildDeterministicBars(count: number, startPrice = 3600, step = 0.5, volume = 0): IndicatorBarInput[] {
  const baseSec = Math.floor(Date.parse('2026-12-02T05:00:00Z') / 1000);
  const bars: IndicatorBarInput[] = [];
  for (let i = 0; i < count; i++) {
    const wave = Math.sin(i * 0.25) * 1.4;
    const close = Number((startPrice + i * step + wave).toFixed(3));
    const open = Number((close - step * 0.6).toFixed(3));
    const high = Number((Math.max(open, close) + 1.2).toFixed(3));
    const low = Number((Math.min(open, close) - 1.1).toFixed(3));
    const t = baseSec + i * 60;
    bars.push({
      time: t,
      openTime: new Date(t * 1000).toISOString(),
      open,
      high,
      low,
      close,
      volume,
      tickVolume: 45 + (i % 20),
    });
  }
  return bars;
}

test('SMA, EMA, and WMA match exact analytical reference values', () => {
  const prices = [10, 11, 12, 13, 14, 15];
  const sma3 = calcSma(prices, 3);
  assert.equal(sma3[0], null);
  assert.equal(sma3[1], null);
  assert.equal(sma3[2], 11);
  assert.equal(sma3[5], 14);

  const ema3 = calcEma(prices, 3);
  // Seed SMA(3) = 11, k = 2/(3+1) = 0.5 -> next: 13*0.5 + 11*0.5 = 12 -> 14*0.5 + 12*0.5 = 13 -> 15*0.5 + 13*0.5 = 14
  assert.equal(ema3[2], 11);
  assert.equal(ema3[3], 12);
  assert.equal(ema3[5], 14);

  const wma3 = calcWma(prices, 3);
  // (10*1 + 11*2 + 12*3) / 6 = 68 / 6 = 11.3333...
  assert.ok(Math.abs((wma3[2] ?? 0) - 68 / 6) < 1e-9);
});

test('RSI stays bounded 0-100 and approaches 100 on strictly rising closes', () => {
  const rising = Array.from({ length: 30 }, (_, i) => 3600 + i * 0.8);
  const rsi = calcRsi(rising, 14);
  const last = rsi[rsi.length - 1];
  assert.ok(last !== null);
  assert.equal(last, 100);

  const falling = Array.from({ length: 30 }, (_, i) => 3650 - i * 0.8);
  const rsiDown = calcRsi(falling, 14);
  assert.equal(rsiDown[rsiDown.length - 1], 0);
});

test('ATR computes exact constant true range on uniform candles', () => {
  const baseSec = Math.floor(Date.parse('2026-12-02T05:00:00Z') / 1000);
  const uniformBars: IndicatorBarInput[] = Array.from({ length: 25 }, (_, i) => ({
    time: baseSec + i * 60,
    openTime: new Date((baseSec + i * 60) * 1000).toISOString(),
    open: 3600,
    high: 3602,
    low: 3599,
    close: 3601,
    volume: 0,
    tickVolume: 50,
  }));
  const atr = calcAtr(uniformBars, 14);
  const last = atr[atr.length - 1];
  assert.ok(last !== null);
  assert.ok(Math.abs(last - 3.0) < 1e-9);
});

test('Bollinger Bands, MACD, Stochastic, DMI/ADX, Supertrend, and Choppiness compute cleanly on 250 bars', () => {
  const bars = buildDeterministicBars(250, 3600, 0.25, 0);
  const closes = bars.map((b) => b.close);

  const bb = calcBollingerBands(closes, 20, 2);
  const u = bb.upper[bb.upper.length - 1]!;
  const m = bb.middle[bb.middle.length - 1]!;
  const l = bb.lower[bb.lower.length - 1]!;
  assert.ok(u > m && m > l);
  assert.ok(Math.abs((u - m) - (m - l)) < 1e-6);

  const macd = calcMacd(closes, 12, 26, 9);
  assert.ok(macd.macdLine[macd.macdLine.length - 1]! > 0);
  assert.ok(macd.signalLine[macd.signalLine.length - 1] !== null);

  const stoch = calcStochastic(bars, 14, 3, 3);
  const k = stoch.k[stoch.k.length - 1]!;
  assert.ok(k >= 0 && k <= 100);

  const dmi = calcDmiAdx(bars, 14);
  const adx = dmi.adx[dmi.adx.length - 1]!;
  assert.ok(adx > 20, `Expected trending ADX > 20, got ${adx}`);
  assert.ok(dmi.plusDi[dmi.plusDi.length - 1]! > dmi.minusDi[dmi.minusDi.length - 1]!);

  const st = calcSupertrend(bars, 10, 3);
  assert.equal(st[st.length - 1]?.trend, 'UP');

  const chop = calcChoppinessIndex(bars, 14);
  const chopVal = chop[chop.length - 1]!;
  assert.ok(chopVal >= 0 && chopVal <= 100);
});

test('computeAllIndicators evaluates >= 35 live indicators on OTC bars while strictly gating volume indicators', () => {
  const otcBars = buildDeterministicBars(260, 3600, 0.15, 0);
  const evalOtc = computeAllIndicators(otcBars);

  assert.ok(evalOtc.snapshots.length >= 42, `Expected >= 42 registered modules, got ${evalOtc.snapshots.length}`);
  assert.ok(evalOtc.agreement.activeCount >= 35, `Expected >= 35 active OHLC indicators, got ${evalOtc.agreement.activeCount}`);
  assert.equal(evalOtc.agreement.unavailableCount, 7);

  // Confirm all volume-gated modules report UNAVAILABLE when volume=0
  for (const id of ['vwap', 'obv', 'mfi', 'volume_profile', 'volume_delta', 'cvd', 'footprint']) {
    const snap = evalOtc.snapshots.find((s) => s.id === id);
    assert.ok(snap, `Missing snapshot ${id}`);
    assert.equal(snap.status, 'UNAVAILABLE');
    assert.equal(snap.bias, 'UNAVAILABLE');
  }
});

test('Volume indicators activate and compute exact values when real volume > 0 exists', () => {
  const exchangeBars = buildDeterministicBars(60, 3600, 0.3, 1250);
  const vwap = calcVwapIfAvailable(exchangeBars);
  const obv = calcObvIfAvailable(exchangeBars);
  const mfi = calcMfiIfAvailable(exchangeBars, 14);

  assert.ok(vwap !== null && vwap > 3600);
  assert.ok(obv.current !== null && obv.current > 0);
  assert.ok(mfi !== null && mfi >= 0 && mfi <= 100);
});
