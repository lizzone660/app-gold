import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyTickToCandles,
  evaluateFreshnessStatus,
  normalizeOhlcResponse,
  validateAndNormalizeTick,
} from '../server/marketEngine.ts';
import { DEFAULT_FRESHNESS_POLICY } from '../src/shared/marketTypes.ts';

const VALID_RAW_TICK = {
  symbol: 'XAUUSD',
  description: 'Gold vs US Dollar',
  bid: 3624.79,
  ask: 3624.93,
  mid: 3624.86,
  spread: 0.14,
  last: 0,
  volume: 0,
  high: 3628.74,
  low: 3570.662,
  direction: 'UP',
  dayDiffPercent: 0.1341,
  timestamp: '2026-12-02T10:02:04Z',
  time: '2026.12.02 10:02:04',
  source: 'ScoreCM.com',
  exchange: 'OTC',
  marketState: 'open',
};

test('validateAndNormalizeTick accepts valid BiQuote XAUUSD tick', () => {
  const receiveMs = Date.parse('2026-12-02T10:02:04.450Z');
  const res = validateAndNormalizeTick(VALID_RAW_TICK, receiveMs, null, 'signalr');
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.tick.symbol, 'XAUUSD');
    assert.equal(res.tick.mid, 3624.86);
    assert.equal(res.tick.quoteAgeMs, 450);
    assert.equal(res.tick.source, 'ScoreCM.com');
  }
});

test('validateAndNormalizeTick rejects ask < bid, duplicates, and out-of-order ticks', () => {
  const receiveMs = Date.parse('2026-12-02T10:02:05.000Z');
  const badSpread = { ...VALID_RAW_TICK, bid: 3625.0, ask: 3624.5 };
  const spreadRes = validateAndNormalizeTick(badSpread, receiveMs, null, 'signalr');
  assert.equal(spreadRes.ok, false);
  if (!spreadRes.ok) {
    assert.equal(spreadRes.reason, 'invalid_schema');
  }

  const first = validateAndNormalizeTick(VALID_RAW_TICK, receiveMs, null, 'signalr');
  assert.equal(first.ok, true);
  if (!first.ok) return;

  const dup = validateAndNormalizeTick(VALID_RAW_TICK, receiveMs + 100, first.tick, 'signalr');
  assert.equal(dup.ok, false);
  if (!dup.ok) {
    assert.equal(dup.reason, 'duplicate');
  }

  const older = { ...VALID_RAW_TICK, timestamp: '2026-12-02T10:02:03Z' };
  const ooo = validateAndNormalizeTick(older, receiveMs + 200, first.tick, 'signalr');
  assert.equal(ooo.ok, false);
  if (!ooo.ok) {
    assert.equal(ooo.reason, 'out_of_order');
  }
});

test('normalizeOhlcResponse reverses newest-first BiQuote bars to ascending UTC seconds and detects gaps', () => {
  const rawOhlc = {
    symbol: 'XAUUSD',
    interval: '1m',
    bars: [
      {
        openTime: '2026-12-02T10:03:00Z',
        open: 3625.0,
        high: 3625.5,
        low: 3624.8,
        close: 3625.2,
        volume: 0,
        tickVolume: 22,
        isOpen: true,
      },
      // Missing 10:02:00Z bar -> 1 intraday gap
      {
        openTime: '2026-12-02T10:01:00Z',
        open: 3624.5,
        high: 3625.1,
        low: 3624.2,
        close: 3625.0,
        volume: 0,
        tickVolume: 98,
        isOpen: false,
      },
    ],
  };

  const normalized = normalizeOhlcResponse(rawOhlc, 60);
  assert.equal(normalized.candles.length, 2);
  assert.ok(normalized.candles[0].time < normalized.candles[1].time);
  assert.equal(normalized.gapsDetected, 1);
  assert.equal(normalized.candles[1].tickVolume, 22);
});

test('applyTickToCandles updates active M1 bar and rolls over cleanly on new minute', () => {
  const t1 = validateAndNormalizeTick(
    VALID_RAW_TICK,
    Date.parse('2026-12-02T10:02:04Z'),
    null,
    'signalr'
  );
  assert.equal(t1.ok, true);
  if (!t1.ok) return;

  let bars = applyTickToCandles([], t1.tick, 60);
  assert.equal(bars.length, 1);
  assert.equal(bars[0].close, 3624.86);

  const t2 = validateAndNormalizeTick(
    {
      ...VALID_RAW_TICK,
      bid: 3626.0,
      ask: 3626.2,
      mid: 3626.1,
      timestamp: '2026-12-02T10:02:45Z',
    },
    Date.parse('2026-12-02T10:02:45Z'),
    t1.tick,
    'signalr'
  );
  assert.equal(t2.ok, true);
  if (!t2.ok) return;

  bars = applyTickToCandles(bars, t2.tick, 60);
  assert.equal(bars.length, 1);
  assert.equal(bars[0].high, 3626.1);
  assert.equal(bars[0].tickVolume, 2);

  const t3 = validateAndNormalizeTick(
    {
      ...VALID_RAW_TICK,
      bid: 3625.5,
      ask: 3625.7,
      mid: 3625.6,
      timestamp: '2026-12-02T10:03:02Z',
    },
    Date.parse('2026-12-02T10:03:02Z'),
    t2.tick,
    'signalr'
  );
  assert.equal(t3.ok, true);
  if (!t3.ok) return;

  bars = applyTickToCandles(bars, t3.tick, 60);
  assert.equal(bars.length, 2);
  assert.equal(bars[0].isOpen, false);
  assert.equal(bars[1].isOpen, true);
  assert.equal(bars[1].open, 3625.6);
});

test('evaluateFreshnessStatus enforces <=2s LIVE, >2s WARNING, >5s STALE/BLOCKED, and MARKET_CLOSED', () => {
  const receiveMs = Date.parse('2026-12-02T10:02:04Z');
  const t1 = validateAndNormalizeTick(VALID_RAW_TICK, receiveMs, null, 'signalr');
  assert.equal(t1.ok, true);
  if (!t1.ok) return;

  const liveEval = evaluateFreshnessStatus({
    latestTick: t1.tick,
    nowMs: receiveMs + 1200,
    policy: DEFAULT_FRESHNESS_POLICY,
    transport: 'signalr',
    marketState: 'open',
    symbolVerified: true,
    isConnecting: false,
  });
  assert.equal(liveEval.status, 'LIVE');
  assert.equal(liveEval.signalGate, 'READY_PHASE1_MONITORING');

  const warnEval = evaluateFreshnessStatus({
    latestTick: t1.tick,
    nowMs: receiveMs + 2500,
    policy: DEFAULT_FRESHNESS_POLICY,
    transport: 'signalr',
    marketState: 'open',
    symbolVerified: true,
    isConnecting: false,
  });
  assert.equal(warnEval.status, 'WARNING');

  const staleEval = evaluateFreshnessStatus({
    latestTick: t1.tick,
    nowMs: receiveMs + 5500,
    policy: DEFAULT_FRESHNESS_POLICY,
    transport: 'signalr',
    marketState: 'open',
    symbolVerified: true,
    isConnecting: false,
  });
  assert.equal(staleEval.status, 'STALE');
  assert.equal(staleEval.signalGate, 'BLOCKED_STALE');

  const closedEval = evaluateFreshnessStatus({
    latestTick: t1.tick,
    nowMs: receiveMs + 1200,
    policy: DEFAULT_FRESHNESS_POLICY,
    transport: 'signalr',
    marketState: 'closed',
    symbolVerified: true,
    isConnecting: false,
  });
  assert.equal(closedEval.status, 'MARKET_CLOSED');
  assert.equal(closedEval.signalGate, 'BLOCKED_MARKET_CLOSED');
});
