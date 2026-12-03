import { z } from 'zod';

export type TimeframeKey = 'M1' | 'M5' | 'M15' | 'M30' | 'H1' | 'H4' | 'D1';

export const TIMEFRAME_MAP: Record<
  TimeframeKey,
  { label: string; apiInterval: string; seconds: number; isLiveTickSupported: boolean }
> = {
  M1: { label: 'M1', apiInterval: '1m', seconds: 60, isLiveTickSupported: true },
  M5: { label: 'M5', apiInterval: '5m', seconds: 300, isLiveTickSupported: true },
  M15: { label: 'M15', apiInterval: '15m', seconds: 900, isLiveTickSupported: true },
  M30: { label: 'M30', apiInterval: '30m', seconds: 1800, isLiveTickSupported: true },
  H1: { label: 'H1', apiInterval: '1h', seconds: 3600, isLiveTickSupported: true },
  H4: { label: 'H4', apiInterval: '4h', seconds: 14400, isLiveTickSupported: true },
  D1: { label: 'D1', apiInterval: '1d', seconds: 86400, isLiveTickSupported: true },
};

export const BiQuoteTickSchema = z
  .object({
    symbol: z.string().min(1),
    description: z.string().optional(),
    bid: z.number().finite().positive(),
    ask: z.number().finite().positive(),
    mid: z.number().finite().positive().optional(),
    spread: z.number().finite().nonnegative().optional(),
    last: z.number().finite().optional(),
    volume: z.number().finite().optional(),
    high: z.number().finite().positive(),
    low: z.number().finite().positive(),
    direction: z.enum(['UP', 'DOWN', 'FLAT']).default('FLAT'),
    dayDiffPercent: z.number().finite().default(0),
    timestamp: z.string().min(1),
    time: z.string().optional(),
    source: z.string().min(1),
    exchange: z.string().optional(),
    marketState: z.enum(['open', 'closed']).optional(),
    stale: z.boolean().optional(),
    quoteAgeSeconds: z.number().finite().nonnegative().optional(),
    lastQuoteAt: z.string().optional(),
  })
  .refine((data) => data.ask >= data.bid, {
    message: 'Ask price must be greater than or equal to Bid price',
  });

export type BiQuoteTickRaw = z.infer<typeof BiQuoteTickSchema>;

export const BiQuoteOhlcBarSchema = z
  .object({
    openTime: z.string().min(1),
    open: z.number().finite().positive(),
    high: z.number().finite().positive(),
    low: z.number().finite().positive(),
    close: z.number().finite().positive(),
    volume: z.number().finite().nonnegative(),
    tickVolume: z.number().finite().nonnegative(),
    isOpen: z.boolean(),
  })
  .refine((bar) => bar.high >= bar.low && bar.high >= bar.open && bar.high >= bar.close, {
    message: 'Candle high must be >= low, open, and close',
  })
  .refine((bar) => bar.low <= bar.open && bar.low <= bar.close, {
    message: 'Candle low must be <= open and close',
  });

export const BiQuoteOhlcResponseSchema = z.object({
  symbol: z.string().min(1),
  interval: z.string().min(1),
  bars: z.array(BiQuoteOhlcBarSchema),
});

export const BiQuoteSymbolMetaSchema = z.object({
  name: z.string(),
  description: z.string(),
  exchange: z.string(),
  type: z.string(),
  digits: z.number().int().nonnegative(),
  tickSize: z.number().positive(),
  tickValue: z.number().positive(),
  contractSize: z.number().positive(),
  currency: z.string(),
  source: z.string(),
  isActive: z.boolean(),
  hasData: z.boolean(),
});

export type BiQuoteSymbolMeta = z.infer<typeof BiQuoteSymbolMetaSchema>;

export const BiQuoteSubscriptionStateSchema = z.object({
  symbol: z.string(),
  state: z.enum(['open', 'closed', 'unknown']),
  quoteAgeSeconds: z.number().optional(),
  seeded: z.boolean().optional(),
});

export type ConnectionStatus =
  | 'CONNECTING'
  | 'LIVE'
  | 'WARNING'
  | 'STALE'
  | 'DISCONNECTED'
  | 'MARKET_CLOSED';

export type TransportType = 'signalr' | 'rest_fallback' | 'rest_seed' | 'offline';

export type SignalGateState =
  | 'READY_PHASE1_MONITORING'
  | 'BLOCKED_STALE'
  | 'BLOCKED_DISCONNECTED'
  | 'BLOCKED_MARKET_CLOSED'
  | 'BLOCKED_UNVERIFIED';

export interface NormalizedTick {
  id: string;
  symbol: string;
  description: string;
  bid: number;
  ask: number;
  mid: number;
  spread: number;
  high: number;
  low: number;
  direction: 'UP' | 'DOWN' | 'FLAT';
  dayDiffPercent: number;
  source: string;
  exchange: string;
  providerTimestamp: string;
  providerTimestampMs: number;
  localReceiveTimestamp: string;
  localReceiveTimestampMs: number;
  quoteAgeMs: number;
  marketState: 'open' | 'closed' | 'unknown';
  transport: TransportType;
}

export interface NormalizedCandle {
  time: number;
  openTime: string;
  open: number;
  high: number;
  low: number;
  close: number;
  tickVolume: number;
  isOpen: boolean;
}

export interface FreshnessPolicy {
  targetLiveAgeMs: number;
  warnAfterMs: number;
  blockSignalsAfterMs: number;
}

export const DEFAULT_FRESHNESS_POLICY: FreshnessPolicy = {
  targetLiveAgeMs: 2000,
  warnAfterMs: 2000,
  blockSignalsAfterMs: 5000,
};

export interface ConnectionHealth {
  status: ConnectionStatus;
  transport: TransportType;
  signalGate: SignalGateState;
  provider: 'BiQuote';
  source: string | null;
  exchange: string | null;
  symbolVerified: boolean;
  xauusdInActiveList: boolean;
  quoteAgeMs: number | null;
  providerTimestamp: string | null;
  localReceiveTimestamp: string | null;
  clockSkewMs: number | null;
  marketState: 'open' | 'closed' | 'unknown';
  ticksReceived: number;
  duplicatesRejected: number;
  outOfOrderRejected: number;
  invalidPayloadsRejected: number;
  reconnectCount: number;
  restFallbackActive: boolean;
  lastError: string | null;
  lastCheckedAt: string;
  policy: FreshnessPolicy;
}

export interface MarketSnapshotPayload {
  tick: NormalizedTick | null;
  recentTicks: NormalizedTick[];
  candlesM1: NormalizedCandle[];
  candleGapsDetected: number;
  symbolMeta: BiQuoteSymbolMeta | null;
  health: ConnectionHealth;
}

export interface FreshnessPolicyUpdateInput {
  targetLiveAgeMs?: number;
  warnAfterMs?: number;
  blockSignalsAfterMs?: number;
}
