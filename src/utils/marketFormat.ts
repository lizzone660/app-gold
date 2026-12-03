import type { NormalizedCandle, NormalizedTick } from '../shared/marketTypes';

export function formatGoldPrice(value: number | null | undefined, digits = 2): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return '—';
  }
  return value.toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: Math.max(digits, 2),
  });
}

export function formatSignedPercent(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return '—';
  }
  const sign = value > 0 ? '+' : '';
  return `${sign}${value.toFixed(2)}%`;
}

export function formatQuoteAge(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) {
    return '—';
  }
  if (ms < 1000) {
    return `${ms}ms`;
  }
  return `${(ms / 1000).toFixed(1)}s`;
}

export function formatClockTime(iso: string | null | undefined, mode: 'local' | 'utc'): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';

  return date.toLocaleTimeString('en-GB', {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    timeZone: mode === 'utc' ? 'UTC' : undefined,
  });
}

export function formatCandleCountdown(nowMs: number, intervalSeconds: number): string {
  const secIntoBar = Math.floor(nowMs / 1000) % intervalSeconds;
  const remaining = Math.max(0, intervalSeconds - secIntoBar);
  const mins = Math.floor(remaining / 60);
  const secs = remaining % 60;
  if (mins >= 60) {
    const hrs = Math.floor(mins / 60);
    const remMins = mins % 60;
    return `${String(hrs).padStart(2, '0')}:${String(remMins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export interface GoldSessionInfo {
  name: 'Asian' | 'London' | 'New York';
  active: boolean;
  utcWindow: string;
}

export function getGoldSessions(nowMs: number): GoldSessionInfo[] {
  const d = new Date(nowMs);
  const utcHour = d.getUTCHours();

  return [
    {
      name: 'Asian',
      active: utcHour >= 0 && utcHour < 9,
      utcWindow: '00:00–09:00 UTC',
    },
    {
      name: 'London',
      active: utcHour >= 7 && utcHour < 16,
      utcWindow: '07:00–16:00 UTC',
    },
    {
      name: 'New York',
      active: utcHour >= 12 && utcHour < 21,
      utcWindow: '12:00–21:00 UTC',
    },
  ];
}

export function mergeTickIntoCandlesClient(
  candles: NormalizedCandle[],
  tick: NormalizedTick,
  intervalSeconds: number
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
    const next = [...candles];
    next[next.length - 1] = {
      ...last,
      high: Math.max(last.high, price),
      low: Math.min(last.low, price),
      close: price,
      tickVolume: last.tickVolume + 1,
      isOpen: true,
    };
    return next;
  }

  const next = [...candles];
  next[next.length - 1] = { ...last, isOpen: false };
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

  return next.length > 400 ? next.slice(next.length - 400) : next;
}
