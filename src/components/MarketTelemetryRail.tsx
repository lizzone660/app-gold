import {
  Activity,
  ArrowDownRight,
  ArrowUpRight,
  Minus,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import type { Analysis200Evaluation, SmcEvaluation } from '../shared/analysisTypes';
import type { AgreementAnalysis } from '../shared/indicatorTypes';
import {
  TIMEFRAME_MAP,
  type BiQuoteSymbolMeta,
  type ConnectionHealth,
  type NormalizedTick,
  type TimeframeKey,
} from '../shared/marketTypes';
import type { SignalDecisionSnapshot } from '../shared/signalTypes';
import {
  formatCandleCountdown,
  formatClockTime,
  formatGoldPrice,
  formatQuoteAge,
  formatSignedPercent,
  getGoldSessions,
} from '../utils/marketFormat';
import { StatusBadge } from './StatusBadge';

interface MarketTelemetryRailProps {
  tick: NormalizedTick | null;
  health: ConnectionHealth | null;
  symbolMeta: BiQuoteSymbolMeta | null;
  candleGapsDetected: number;
  timeframe: TimeframeKey;
  timeMode: 'local' | 'utc';
  agreement: AgreementAnalysis;
  rsiValue: number | null;
  atrValue: number | null;
  smc?: SmcEvaluation | null;
  analysis200?: Analysis200Evaluation | null;
  signalSnapshot?: SignalDecisionSnapshot | null;
  onOpenAnalysis: () => void;
  onOpenSignals: () => void;
  onOpenSettings: () => void;
}

export function MarketTelemetryRail({
  tick,
  health,
  symbolMeta,
  candleGapsDetected,
  timeframe,
  timeMode,
  agreement,
  rsiValue,
  atrValue,
  smc = null,
  analysis200 = null,
  signalSnapshot = null,
  onOpenAnalysis,
  onOpenSignals,
  onOpenSettings,
}: MarketTelemetryRailProps) {
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const sessions = getGoldSessions(nowMs);
  const countdown = formatCandleCountdown(nowMs, TIMEFRAME_MAP[timeframe].seconds);

  const dayRangePct = (() => {
    if (!tick || tick.high <= tick.low) return 50;
    const raw = ((tick.mid - tick.low) / (tick.high - tick.low)) * 100;
    return Math.max(0, Math.min(100, raw));
  })();

  const spreadPts = tick ? Math.round(tick.spread * 100) : null;
  const isBlocked =
    !health ||
    health.signalGate !== 'READY_PHASE1_MONITORING';

  return (
    <aside className="flex flex-col gap-4" aria-label="XAUUSD Live Telemetry">
      {/* 1. Live Spot Price & Bid/Ask Panel */}
      <section className="rounded-lg border gold-hairline bg-[#0D0F14] p-4">
        <div className="flex items-center justify-between gap-2 pb-3 border-b border-white/6">
          <div>
            <h2 className="font-display text-sm font-semibold text-neutral-100">
              XAUUSD Spot Quote
            </h2>
            <p className="text-xs text-neutral-400">
              {tick?.source ?? 'ScoreCM.com'} · {tick?.exchange ?? 'OTC'} · BiQuote
            </p>
          </div>
          {tick && (
            <div
              className={`flex items-center gap-1 font-tabular text-xs font-semibold ${
                tick.dayDiffPercent > 0
                  ? 'text-[#10B981]'
                  : tick.dayDiffPercent < 0
                    ? 'text-[#EF4444]'
                    : 'text-neutral-400'
              }`}
            >
              {tick.direction === 'UP' && <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />}
              {tick.direction === 'DOWN' && <ArrowDownRight className="h-3.5 w-3.5" aria-hidden="true" />}
              {tick.direction === 'FLAT' && <Minus className="h-3.5 w-3.5" aria-hidden="true" />}
              <span>{formatSignedPercent(tick.dayDiffPercent)}</span>
            </div>
          )}
        </div>

        <div className="py-3 flex items-baseline justify-between gap-3">
          <div>
            <div className="text-[11px] text-neutral-400">Mid Price (USD / oz)</div>
            <div className="font-tabular text-2xl sm:text-3xl font-bold tracking-tight text-[#F5E096]">
              {formatGoldPrice(tick?.mid)}
            </div>
          </div>
          <div className="text-right">
            <div className="text-[11px] text-neutral-400">Next {timeframe} Bar</div>
            <div className="font-tabular text-base font-semibold text-neutral-100">
              {countdown}
            </div>
          </div>
        </div>

        {/* Bid / Ask / Spread Grid */}
        <div className="grid grid-cols-3 divide-x divide-white/8 border-t border-b border-white/6 py-2.5 text-center">
          <div className="px-2">
            <div className="text-[11px] text-neutral-400">Bid (Sell)</div>
            <div className="font-tabular text-sm font-semibold text-[#10B981]">
              {formatGoldPrice(tick?.bid)}
            </div>
          </div>
          <div className="px-2">
            <div className="text-[11px] text-neutral-400">Spread</div>
            <div className="font-tabular text-sm font-semibold text-neutral-100">
              {tick ? `$${tick.spread.toFixed(2)}` : '—'}
              {spreadPts !== null && (
                <span className="block text-[10px] text-neutral-400">{spreadPts} pts</span>
              )}
            </div>
          </div>
          <div className="px-2">
            <div className="text-[11px] text-neutral-400">Ask (Buy)</div>
            <div className="font-tabular text-sm font-semibold text-[#EF4444]">
              {formatGoldPrice(tick?.ask)}
            </div>
          </div>
        </div>

        {/* Intraday Low / High Range */}
        <div className="pt-3">
          <div className="flex items-center justify-between text-[11px] text-neutral-400 mb-1.5">
            <span className="font-tabular">Low {formatGoldPrice(tick?.low)}</span>
            <span>Intraday Range</span>
            <span className="font-tabular">High {formatGoldPrice(tick?.high)}</span>
          </div>
          <div className="h-1.5 w-full rounded-full bg-white/8 overflow-hidden relative">
            <div
              className="h-full bg-gradient-to-r from-[#8C6D23] to-[#E8C968] transition-all duration-150"
              style={{ width: `${dayRangePct}%` }}
            />
          </div>
          {symbolMeta && (
            <div className="mt-2.5 flex items-center justify-between text-[11px] text-neutral-400">
              <span>Contract: {symbolMeta.contractSize} oz/lot</span>
              <span>Tick: ${symbolMeta.tickSize} (${symbolMeta.tickValue}/pt)</span>
            </div>
          )}
        </div>
      </section>

      {/* 2. Connection Health & Freshness Policy Monitor */}
      <section className="rounded-lg border gold-hairline bg-[#0D0F14] p-4">
        <div className="flex items-center justify-between gap-2 pb-3 border-b border-white/6">
          <h2 className="font-display text-sm font-semibold text-neutral-100">
            Connection & Freshness
          </h2>
          {health ? (
            <StatusBadge status={health.status} quoteAgeMs={health.quoteAgeMs} />
          ) : (
            <span className="text-xs text-neutral-400">Initializing...</span>
          )}
        </div>

        <dl className="divide-y divide-white/6 text-xs">
          <div className="py-2 flex items-center justify-between gap-2">
            <dt className="text-neutral-400">Transport</dt>
            <dd className="font-tabular text-neutral-200">
              {health?.transport === 'signalr'
                ? 'SignalR WebSocket'
                : health?.transport === 'rest_fallback'
                  ? 'REST Fallback Polling'
                  : health?.transport === 'rest_seed'
                    ? 'REST Seed'
                    : 'Offline'}
            </dd>
          </div>
          <div className="py-2 flex items-center justify-between gap-2">
            <dt className="text-neutral-400">Freshness Policy</dt>
            <dd className="font-tabular text-neutral-200">
              Target ≤ {health ? (health.policy.targetLiveAgeMs / 1000).toFixed(1) : '2.0'}s · Block &gt;{' '}
              {health ? (health.policy.blockSignalsAfterMs / 1000).toFixed(1) : '5.0'}s
            </dd>
          </div>
          <div className="py-2 flex items-center justify-between gap-2">
            <dt className="text-neutral-400">Provider Time ({timeMode.toUpperCase()})</dt>
            <dd className="font-tabular text-neutral-200">
              {formatClockTime(health?.providerTimestamp, timeMode)}
            </dd>
          </div>
          <div className="py-2 flex items-center justify-between gap-2">
            <dt className="text-neutral-400">Local Receive ({timeMode.toUpperCase()})</dt>
            <dd className="font-tabular text-neutral-200">
              {formatClockTime(health?.localReceiveTimestamp, timeMode)}
            </dd>
          </div>
          <div className="py-2 flex items-center justify-between gap-2">
            <dt className="text-neutral-400">Quote Age / Skew</dt>
            <dd className="font-tabular text-neutral-200">
              {formatQuoteAge(health?.quoteAgeMs)} ·{' '}
              {health?.clockSkewMs !== null && health?.clockSkewMs !== undefined
                ? `${health.clockSkewMs}ms`
                : '—'}
            </dd>
          </div>
          <div className="py-2 flex items-center justify-between gap-2">
            <dt className="text-neutral-400">Validation Integrity</dt>
            <dd className="font-tabular text-neutral-300">
              {health?.ticksReceived ?? 0} ok · {health?.duplicatesRejected ?? 0} dup ·{' '}
              {candleGapsDetected} gaps
            </dd>
          </div>
        </dl>

        {/* Freshness Safety Gate */}
        <div className="mt-3 pt-3 border-t border-white/6 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs">
            {isBlocked ? (
              <ShieldAlert className="h-4 w-4 text-[#EF4444] shrink-0" aria-hidden="true" />
            ) : (
              <ShieldCheck className="h-4 w-4 text-[#10B981] shrink-0" aria-hidden="true" />
            )}
            <span className={isBlocked ? 'text-[#FCA5A5] font-medium' : 'text-[#A7F3D0] font-medium'}>
              {isBlocked
                ? `Signal Gate: ${health?.signalGate ?? 'BLOCKED'}`
                : 'Feed Gate: Fresh Data Verified'}
            </span>
          </div>
          <button
            type="button"
            onClick={onOpenSettings}
            className="text-xs text-[#E8C968] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
          >
            Policy
          </button>
        </div>
      </section>

      {/* 3. Indicator Consensus (Phase 2) & Market Power (Phase 5) */}
      <section className="rounded-lg border gold-hairline bg-[#0D0F14] p-4">
        <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-white/6">
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-[#D4AF37]" aria-hidden="true" />
            <h2 className="font-display text-sm font-semibold text-neutral-100">
              Indicator Consensus ({timeframe})
            </h2>
          </div>
          <button
            type="button"
            onClick={onOpenAnalysis}
            className="text-xs text-[#E8C968] hover:underline cursor-pointer"
          >
            All {agreement.totalRegistered} →
          </button>
        </div>

        <div className="py-3 border-b border-white/6 space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="text-neutral-400">Family Consensus</span>
            <span
              className={`font-tabular font-semibold ${
                agreement.correlationAdjustedBias === 'BULLISH'
                  ? 'text-[#10B981]'
                  : agreement.correlationAdjustedBias === 'BEARISH'
                    ? 'text-[#EF4444]'
                    : 'text-neutral-200'
              }`}
            >
              {agreement.correlationAdjustedBias} ({agreement.correlationAdjustedScore > 0 ? '+' : ''}
              {agreement.correlationAdjustedScore}%)
            </span>
          </div>
          <div className="flex items-center justify-between text-xs font-tabular">
            <span className="text-neutral-400">
              {agreement.activeCount} active · {agreement.unavailableCount} gated
            </span>
            <span>
              <span className="text-[#10B981]">{agreement.bullishCount}B</span> ·{' '}
              <span className="text-[#EF4444]">{agreement.bearishCount}S</span> ·{' '}
              <span className="text-neutral-300">{agreement.neutralCount}N</span>
            </span>
          </div>
          <div className="flex items-center justify-between text-xs font-tabular">
            <span className="text-neutral-400">
              RSI(14): <span className="text-neutral-100">{rsiValue !== null ? rsiValue.toFixed(1) : '—'}</span>
            </span>
            <span className="text-neutral-400">
              ATR(14): <span className="text-neutral-100">{atrValue !== null ? `$${atrValue.toFixed(2)}` : '—'}</span>
            </span>
          </div>
        </div>

        {smc && analysis200 && (
          <div className="py-3 border-b border-white/6 space-y-1.5 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-neutral-400">200-Method Bias</span>
              <span
                className={`font-tabular font-semibold ${
                  analysis200.correlationAdjustedBias === 'BULLISH'
                    ? 'text-[#10B981]'
                    : analysis200.correlationAdjustedBias === 'BEARISH'
                      ? 'text-[#EF4444]'
                      : 'text-neutral-200'
                }`}
              >
                {analysis200.correlationAdjustedBias} ({analysis200.correlationAdjustedScore > 0 ? '+' : ''}
                {analysis200.correlationAdjustedScore}%)
              </span>
            </div>
            <div className="flex items-center justify-between font-tabular text-[11px]">
              <span className="text-neutral-400">
                SMC Trend:{' '}
                <span className={smc.internalTrend === 'BULLISH' ? 'text-[#10B981]' : smc.internalTrend === 'BEARISH' ? 'text-[#EF4444]' : 'text-neutral-200'}>
                  {smc.internalTrend}
                </span>
              </span>
              <span className="text-neutral-400">
                {analysis200.activeMethods}/{analysis200.totalMethods} active ·{' '}
                {smc.fvgs.filter((f) => f.status === 'ACTIVE').length} FVG ·{' '}
                {smc.orderBlocks.filter((o) => o.status === 'ACTIVE').length} OB
              </span>
            </div>
          </div>
        )}

        <div className="py-3 border-b border-white/6 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="font-display text-xs font-semibold tracking-wide text-neutral-200">
              Market Power:{' '}
              <span
                className={
                  signalSnapshot?.marketPower.advantageLabel === 'BUY ADVANTAGE'
                    ? 'text-[#10B981]'
                    : signalSnapshot?.marketPower.advantageLabel === 'SELL ADVANTAGE'
                      ? 'text-[#EF4444]'
                      : 'text-neutral-300'
                }
              >
                {signalSnapshot?.marketPower.advantageLabel ?? 'EVALUATING...'}
              </span>
            </span>
            <button
              type="button"
              onClick={onOpenSignals}
              className="text-[11px] text-[#E8C968] hover:underline cursor-pointer whitespace-nowrap"
            >
              Scanner →
            </button>
          </div>

          {signalSnapshot ? (
            <>
              <div className="flex items-center justify-between font-tabular text-xs">
                <span className="text-[#10B981] font-semibold">
                  BUY {signalSnapshot.marketPower.buyPowerPct.toFixed(1)}%
                </span>
                <span className="text-neutral-400 text-[11px]">
                  Score {signalSnapshot.marketPower.confluenceScore.toFixed(1)} /{' '}
                  {signalSnapshot.marketPower.adaptiveThreshold.toFixed(1)}
                </span>
                <span className="text-[#EF4444] font-semibold">
                  SELL {signalSnapshot.marketPower.sellPowerPct.toFixed(1)}%
                </span>
              </div>

              <div className="h-2 w-full rounded bg-[#181C24] overflow-hidden flex border border-white/8">
                <div
                  className="h-full bg-[#10B981] transition-all duration-200"
                  style={{ width: `${signalSnapshot.marketPower.buyPowerPct}%` }}
                />
                <div
                  className="h-full bg-[#EF4444] transition-all duration-200"
                  style={{ width: `${signalSnapshot.marketPower.sellPowerPct}%` }}
                />
              </div>

              <div className="flex items-center justify-between text-xs pt-0.5">
                <span className="text-neutral-400">
                  Verdict ({signalSnapshot.timeframe}):{' '}
                  <strong
                    className={
                      signalSnapshot.decision === 'BUY'
                        ? 'text-[#10B981]'
                        : signalSnapshot.decision === 'SELL'
                          ? 'text-[#EF4444]'
                          : signalSnapshot.decision === 'WAIT'
                            ? 'text-[#E8C968]'
                            : 'text-neutral-200'
                    }
                  >
                    {signalSnapshot.decision}
                  </strong>
                </span>
                <span className="font-tabular text-[11px] text-neutral-400">
                  {signalSnapshot.marketPower.regime.replaceAll('_', ' ')}
                </span>
              </div>

              {signalSnapshot.entryPrice !== null ? (
                <div className="font-tabular text-[11px] text-neutral-300 flex items-center justify-between">
                  <span>Entry {formatGoldPrice(signalSnapshot.entryPrice)}</span>
                  <span className="text-[#FCA5A5]">SL {formatGoldPrice(signalSnapshot.stopLoss)}</span>
                  <span className="text-[#6EE7B7]">TP1 {formatGoldPrice(signalSnapshot.tp1)}</span>
                </div>
              ) : (
                <p className="text-[11px] text-neutral-400 leading-relaxed">
                  {signalSnapshot.blockedReasons[0] ?? signalSnapshot.rationale[0]}
                </p>
              )}
            </>
          ) : (
            <p className="text-[11px] text-neutral-400 leading-relaxed">
              Evaluating live M1 candles, multi-timeframe confluence, and news blackout gates...
            </p>
          )}
        </div>

        <div className="pt-3">
          <div className="text-[11px] text-neutral-400 mb-2">Global Gold Liquidity Sessions</div>
          <div className="divide-y divide-white/6 text-xs">
            {sessions.map((s) => (
              <div key={s.name} className="py-1.5 flex items-center justify-between">
                <span className="text-neutral-200 font-medium">{s.name}</span>
                <div className="flex items-center gap-2">
                  <span className="font-tabular text-[11px] text-neutral-500">{s.utcWindow}</span>
                  <span
                    className={`font-tabular text-[11px] font-semibold ${
                      s.active ? 'text-[#10B981]' : 'text-neutral-500'
                    }`}
                  >
                    {s.active ? 'OPEN' : 'CLOSED'}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>
    </aside>
  );
}
