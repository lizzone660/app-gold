import { AlertTriangle, CheckCircle2, Clock, Radio, WifiOff } from 'lucide-react';
import type { ConnectionStatus } from '../shared/marketTypes';
import { formatQuoteAge } from '../utils/marketFormat';

interface StatusBadgeProps {
  status: ConnectionStatus;
  quoteAgeMs: number | null;
  compact?: boolean;
}

export function StatusBadge({ status, quoteAgeMs, compact = false }: StatusBadgeProps) {
  const config: Record<
    ConnectionStatus,
    { label: string; textClass: string; Icon: typeof Radio; showDot: boolean }
  > = {
    LIVE: {
      label: 'LIVE',
      textClass: 'text-[#10B981]',
      Icon: Radio,
      showDot: true,
    },
    WARNING: {
      label: 'DELAYED',
      textClass: 'text-[#F59E0B]',
      Icon: AlertTriangle,
      showDot: false,
    },
    STALE: {
      label: 'STALE',
      textClass: 'text-[#EF4444]',
      Icon: AlertTriangle,
      showDot: false,
    },
    DISCONNECTED: {
      label: 'DISCONNECTED',
      textClass: 'text-[#EF4444]',
      Icon: WifiOff,
      showDot: false,
    },
    MARKET_CLOSED: {
      label: 'MARKET CLOSED',
      textClass: 'text-[#9CA3AF]',
      Icon: Clock,
      showDot: false,
    },
    CONNECTING: {
      label: 'CONNECTING',
      textClass: 'text-[#D4AF37]',
      Icon: CheckCircle2,
      showDot: false,
    },
  };

  const current = config[status];
  const Icon = current.Icon;

  return (
    <div className="flex items-center gap-2 whitespace-nowrap shrink-0">
      {current.showDot ? (
        <span className="inline-block h-2 w-2 rounded-full bg-[#10B981]" aria-hidden="true" />
      ) : (
        <Icon className={`h-3.5 w-3.5 ${current.textClass}`} aria-hidden="true" />
      )}
      <span className={`font-tabular text-xs font-semibold tracking-wider ${current.textClass}`}>
        {current.label}
      </span>
      {!compact && quoteAgeMs !== null && (
        <>
          <span className="text-neutral-600" aria-hidden="true">
            ·
          </span>
          <span className="font-tabular text-xs text-neutral-400">
            {formatQuoteAge(quoteAgeMs)}
          </span>
        </>
      )}
    </div>
  );
}
