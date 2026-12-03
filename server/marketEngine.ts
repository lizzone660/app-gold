import {
  BiQuoteOhlcResponseSchema,
  BiQuoteTickSchema,
  type ConnectionHealth,
  type ConnectionStatus,
  type FreshnessPolicy,
  type NormalizedCandle,
  type NormalizedTick,
  type SignalGateState,
  type TransportType,
} from '../src/shared/marketTypes.ts';

export type TickValidationOutcome =
  | { ok: true; tick: NormalizedTick }
  | { ok: false; reason: 'invalid_schema' | 'invalid_timestamp' | 'duplicate' | 'out_of_order'; message: string };

let tickSequence = 0;

export function validateAndNormalizeTick(
  raw: unknown,
  localReceiveMs: number,
  previousTick: NormalizedTick | null,
  transport: TransportType,
  fallbackExchange = 'OTC'
): TickValidationOutcome {
  const parsed = BiQuoteTickSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      reason: 'invalid_schema',
      message: parsed.error.issues.map((i) => i.message).join('; '),
    };
  }

  const data = parsed.data;
  const providerTimestampMs = Date.parse(data.timestamp);
  if (!Number.isFinite(providerTimestampMs)) {
    return {
      ok: false,
      reason: 'invalid_timestamp',
      message: `Unparseable provider timestamp: ${data.timestamp}`,
    };
  }

  // Reject absurdly future-dated timestamps (> 60s ahead of server UTC clock)
  if (providerTimestampMs - localReceiveMs > 60_000) {
    return {
      ok: false,
      reason: 'invalid_timestamp',
      message: `Provider timestamp too far in future: ${data.timestamp}`,
    };
  }

  const mid = data.mid ?? Number(((data.bid + data.ask) / 2).toFixed(5));
  const spread = data.spread ?? Number((data.ask - data.bid).toFixed(5));

  if (previousTick) {
    if (providerTimestampMs < previousTick.providerTimestampMs) {
      return {
        ok: false,
        reason: 'out_of_order',
        message: `Out-of-order tick (${data.timestamp} < ${previousTick.providerTimestamp})`,
      };
    }
    if (
      providerTimestampMs === previousTick.providerTimestampMs &&
      data.bid === previousTick.bid &&
      data.ask === previousTick.ask
    ) {
      return {
        ok: false,
        reason: 'duplicate',
        message: `Duplicate tick at ${data.timestamp}`,
      };
    }
  }

  const quoteAgeMs = Math.max(0, localReceiveMs - providerTimestampMs);
  const marketState = data.marketState ?? (data.stale ? 'closed' : 'open');

  tickSequence += 1;
  const tick: NormalizedTick = {
    id: `${providerTimestampMs}-${localReceiveMs}-${tickSequence}-${data.bid.toFixed(5)}-${data.ask.toFixed(5)}`,
    symbol: data.symbol,
    description: data.description ?? 'Gold vs US Dollar',
    bid: data.bid,
    ask: data.ask,
    mid,
    spread,
    high: data.high,
    low: data.low,
    direction: data.direction,
    dayDiffPercent: data.dayDiffPercent,
    source: data.source,
    exchange: data.exchange ?? fallbackExchange,
    providerTimestamp: new Date(providerTimestampMs).toISOString(),
    providerTimestampMs,
    localReceiveTimestamp: new Date(localReceiveMs).toISOString(),
    localReceiveTimestampMs: localReceiveMs,
    quoteAgeMs,
    marketState,
    transport,
  };

  return { ok: true, tick };
}

export interface NormalizedOhlcResult {
  candles: NormalizedCandle[];
  gapsDetected: number;
}

export function normalizeOhlcResponse(raw: unknown, intervalSeconds: number): NormalizedOhlcResult {
  const parsed = BiQuoteOhlcResponseSchema.parse(raw);

  // BiQuote returns bars newest-first; sort oldest-first and deduplicate by openTime
  const deduped = new Map<number, NormalizedCandle>();

  for (const bar of parsed.bars) {
    const ms = Date.parse(bar.openTime);
    if (!Number.isFinite(ms)) {
      continue;
    }
    const timeSec = Math.floor(ms / 1000);
    deduped.set(timeSec, {
      time: timeSec,
      openTime: new Date(timeSec * 1000).toISOString(),
      open: bar.open,
      high: bar.high,
      low: bar.low,
      close: bar.close,
      tickVolume: bar.tickVolume,
      isOpen: bar.isOpen,
    });
  }

  const candles = Array.from(deduped.values()).sort((a, b) => a.time - b.time);

  let gapsDetected = 0;
  for (let i = 1; i < candles.length; i++) {
    const delta = candles[i].time - candles[i - 1].time;
    if (delta > intervalSeconds) {
      // Only count intraday gaps (< 30 mins on M1 so normal weekend/daily maintenance closes aren't mislabeled as drops)
      const missed = Math.floor(delta / intervalSeconds) - 1;
      if (missed > 0 && missed <= 30) {
        gapsDetected += missed;
      }
    }
  }

  return { candles, gapsDetected };
}

export function applyTickToCandles(
  candles: NormalizedCandle[],
  tick: NormalizedTick,
  intervalSeconds: number,
  maxCandles = 400
): NormalizedCandle[] {
  const bucketTime = Math.floor(tick.providerTimestampMs / 1000 / intervalSeconds) * intervalSeconds;
  const price = tick.mid;

  if (candles.length === 0) {
    return [
      {
        time: bucketTime,
        openTime: new Date(bucketTime * 1000).toISOString(),
        open: price,
        high: price,
        low: price,
        close: price,
        tickVolume: 1,
        isOpen: true,
      },
    ];
  }

  const last = candles[candles.length - 1];

  if (bucketTime < last.time) {
    return candles;
  }

  if (bucketTime === last.time) {
    const updated = [...candles];
    updated[updated.length - 1] = {
      ...last,
      high: Math.max(last.high, price),
      low: Math.min(last.low, price),
      close: price,
      tickVolume: last.tickVolume + 1,
      isOpen: true,
    };
    return updated;
  }

  const next = [...candles];
  next[next.length - 1] = {
    ...last,
    isOpen: false,
  };
  next.push({
    time: bucketTime,
    openTime: new Date(bucketTime * 1000).toISOString(),
    open: price,
    high: price,
    low: price,
    close: price,
    tickVolume: 1,
    isOpen: true,
  });

  if (next.length > maxCandles) {
    return next.slice(next.length - maxCandles);
  }
  return next;
}

export function evaluateFreshnessStatus(params: {
  latestTick: NormalizedTick | null;
  nowMs: number;
  policy: FreshnessPolicy;
  transport: TransportType;
  marketState: 'open' | 'closed' | 'unknown';
  symbolVerified: boolean;
  isConnecting: boolean;
}): {
  status: ConnectionStatus;
  signalGate: SignalGateState;
  quoteAgeMs: number | null;
} {
  const { latestTick, nowMs, policy, transport, marketState, symbolVerified, isConnecting } = params;

  if (marketState === 'closed') {
    const age = latestTick ? Math.max(0, nowMs - latestTick.providerTimestampMs) : null;
    return {
      status: 'MARKET_CLOSED',
      signalGate: 'BLOCKED_MARKET_CLOSED',
      quoteAgeMs: age,
    };
  }

  if (!latestTick) {
    return {
      status: isConnecting ? 'CONNECTING' : 'DISCONNECTED',
      signalGate: 'BLOCKED_DISCONNECTED',
      quoteAgeMs: null,
    };
  }

  const providerAgeMs = Math.max(0, nowMs - latestTick.providerTimestampMs);
  const silenceAgeMs = Math.max(0, nowMs - latestTick.localReceiveTimestampMs);
  const quoteAgeMs = Math.max(providerAgeMs, silenceAgeMs);

  if (transport === 'offline') {
    return {
      status: 'DISCONNECTED',
      signalGate: 'BLOCKED_DISCONNECTED',
      quoteAgeMs,
    };
  }

  if (quoteAgeMs > policy.blockSignalsAfterMs) {
    return {
      status: 'STALE',
      signalGate: 'BLOCKED_STALE',
      quoteAgeMs,
    };
  }

  if (!symbolVerified) {
    return {
      status: 'WARNING',
      signalGate: 'BLOCKED_UNVERIFIED',
      quoteAgeMs,
    };
  }

  if (quoteAgeMs > policy.warnAfterMs) {
    return {
      status: 'WARNING',
      signalGate: 'READY_PHASE1_MONITORING',
      quoteAgeMs,
    };
  }

  return {
    status: 'LIVE',
    signalGate: 'READY_PHASE1_MONITORING',
    quoteAgeMs,
  };
}
