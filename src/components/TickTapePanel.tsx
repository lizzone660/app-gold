import { ArrowDownRight, ArrowUpRight, Minus } from 'lucide-react';
import type { NormalizedTick } from '../shared/marketTypes';
import { formatClockTime, formatGoldPrice } from '../utils/marketFormat';

interface TickTapePanelProps {
  ticks: NormalizedTick[];
  timeMode: 'local' | 'utc';
  maxRows?: number;
}

export function TickTapePanel({ ticks, timeMode, maxRows = 15 }: TickTapePanelProps) {
  const rows = ticks.slice(0, maxRows);

  return (
    <section className="rounded-lg border gold-hairline bg-[#0D0F14] overflow-hidden">
      <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-white/8">
        <div>
          <h2 className="font-display text-sm font-semibold text-neutral-100">
            Validated Tick Stream
          </h2>
          <p className="text-xs text-neutral-400">
            Incoming XAUUSD OTC quotes · Duplicate and out-of-order ticks filtered server-side
          </p>
        </div>
        <span className="font-tabular text-xs text-neutral-400 whitespace-nowrap">
          {ticks.length} buffered
        </span>
      </div>

      {rows.length === 0 ? (
        <div className="p-6 text-center text-xs text-neutral-400">
          Waiting for validated XAUUSD ticks from BiQuote...
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-white/8 text-[11px] text-neutral-400 bg-[#10131A]">
                <th className="py-2 px-3 font-medium">Time ({timeMode.toUpperCase()})</th>
                <th className="py-2 px-3 font-medium text-right">Bid</th>
                <th className="py-2 px-3 font-medium text-right">Ask</th>
                <th className="py-2 px-3 font-medium text-right">Mid</th>
                <th className="py-2 px-3 font-medium text-right">Spread</th>
                <th className="py-2 px-3 font-medium text-right">Dir</th>
                <th className="py-2 px-3 font-medium text-right">Feed</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5 font-tabular">
              {rows.map((t, idx) => (
                <tr
                  key={`${t.id}-${t.localReceiveTimestampMs}-${idx}`}
                  className="hover:bg-white/[0.02] transition-colors"
                >
                  <td className="py-2 px-3 text-neutral-300 whitespace-nowrap">
                    {formatClockTime(t.providerTimestamp, timeMode)}
                  </td>
                  <td className="py-2 px-3 text-right text-[#10B981]">
                    {formatGoldPrice(t.bid)}
                  </td>
                  <td className="py-2 px-3 text-right text-[#EF4444]">
                    {formatGoldPrice(t.ask)}
                  </td>
                  <td className="py-2 px-3 text-right font-semibold text-neutral-100">
                    {formatGoldPrice(t.mid)}
                  </td>
                  <td className="py-2 px-3 text-right text-neutral-300">
                    {t.spread.toFixed(2)}
                  </td>
                  <td className="py-2 px-3 text-right">
                    <span
                      className={`inline-flex items-center justify-end gap-0.5 ${
                        t.direction === 'UP'
                          ? 'text-[#10B981]'
                          : t.direction === 'DOWN'
                            ? 'text-[#EF4444]'
                            : 'text-neutral-400'
                      }`}
                    >
                      {t.direction === 'UP' && <ArrowUpRight className="h-3 w-3" aria-hidden="true" />}
                      {t.direction === 'DOWN' && <ArrowDownRight className="h-3 w-3" aria-hidden="true" />}
                      {t.direction === 'FLAT' && <Minus className="h-3 w-3" aria-hidden="true" />}
                      {t.direction}
                    </span>
                  </td>
                  <td className="py-2 px-3 text-right text-neutral-400 whitespace-nowrap">
                    {t.transport === 'signalr' ? 'SignalR' : 'REST'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
