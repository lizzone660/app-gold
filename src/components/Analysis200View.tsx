import {
  AlertCircle,
  Calendar,
  Compass,
  Globe,
  Layers,
  RefreshCw,
  Search,
  ShieldAlert,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  ANALYSIS_CATEGORY_NAMES,
  type Analysis200Evaluation,
  type AnalysisBias,
  type AnalysisCategoryCode,
  type AnalysisStatus,
  type MacroCrossMarketContext,
  type SmcEvaluation,
} from '../shared/analysisTypes';
import type { ConnectionHealth, TimeframeKey } from '../shared/marketTypes';
import type { SignalAuditRecord, SignalDecisionSnapshot } from '../shared/signalTypes';
import { formatClockTime, formatGoldPrice, formatSignedPercent } from '../utils/marketFormat';
import { StatusBadge } from './StatusBadge';

interface Analysis200ViewProps {
  evaluation: Analysis200Evaluation;
  smc: SmcEvaluation;
  macro: MacroCrossMarketContext | null;
  macroLoading: boolean;
  macroError: string | null;
  onRefreshMacro: () => void;
  timeframe: TimeframeKey;
  onSelectTimeframe: (tf: TimeframeKey) => void;
  health: ConnectionHealth | null;
  timeMode: 'local' | 'utc';
  signalSnapshot?: SignalDecisionSnapshot | null;
  signalHistory?: SignalAuditRecord[];
}

const TIMEFRAMES: TimeframeKey[] = ['M1', 'M5', 'M15', 'M30', 'H1', 'H4', 'D1'];

const SHORT_CAT_LABELS: Record<AnalysisCategoryCode, string> = {
  A: 'Price Action',
  B: 'Smart Money',
  C: 'Liquidity',
  D: 'Trend & Mom',
  E: 'Volatility',
  F: 'Gold Intel',
  G: 'Order Flow',
  H: 'Fib & S/R',
  I: 'Macro & News',
  J: 'Scalping',
};

function BiasText({ bias }: { bias: AnalysisBias }) {
  const cls =
    bias === 'BULLISH'
      ? 'text-[#10B981]'
      : bias === 'BEARISH'
        ? 'text-[#EF4444]'
        : bias === 'UNAVAILABLE'
          ? 'text-neutral-500'
          : 'text-neutral-300';
  return <span className={`font-tabular text-xs font-semibold ${cls}`}>{bias}</span>;
}

export function Analysis200View({
  evaluation,
  smc,
  macro,
  macroLoading,
  macroError,
  onRefreshMacro,
  timeframe,
  onSelectTimeframe,
  health,
  timeMode,
  signalSnapshot = null,
  signalHistory = [],
}: Analysis200ViewProps) {
  const [selectedCategory, setSelectedCategory] = useState<'ALL' | AnalysisCategoryCode>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | AnalysisStatus>('ALL');
  const [biasFilter, setBiasFilter] = useState<'ALL' | 'BULLISH' | 'BEARISH' | 'NEUTRAL'>('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  const filteredMethods = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return evaluation.methods.filter((m) => {
      if (selectedCategory !== 'ALL' && m.category !== selectedCategory) return false;
      if (statusFilter !== 'ALL' && m.status !== statusFilter) return false;
      if (biasFilter !== 'ALL' && m.result !== biasFilter) return false;
      if (!q) return true;
      return (
        m.id.toLowerCase().includes(q) ||
        m.name.toLowerCase().includes(q) ||
        m.reason.toLowerCase().includes(q) ||
        m.dataRequirement.toLowerCase().includes(q) ||
        (m.missingDependency?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [evaluation.methods, selectedCategory, statusFilter, biasFilter, searchQuery]);

  const upcomingCalendar = useMemo(() => {
    if (!macro?.calendarEvents) return [];
    return macro.calendarEvents.slice(-14).reverse();
  }, [macro]);

  const pd = smc.premiumDiscount;
  const activeFvgs = smc.fvgs.filter((f) => f.status !== 'INVALIDATED').slice(-6).reverse();
  const activeObs = smc.orderBlocks.filter((o) => o.status !== 'INVALIDATED').slice(-6).reverse();
  const recentBreaks = smc.structureBreaks.slice(-6).reverse();
  const recentSweeps = smc.liquidityEvents.filter((e) => e.kind === 'SWEEP').slice(-5).reverse();

  return (
    <div className="space-y-4">
      {/* 1. Top Header & Summary Strip */}
      <section className="rounded-lg border gold-hairline bg-[#0D0F14] p-4">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-white/8">
          <div>
            <h2 className="font-display text-base sm:text-lg font-bold text-neutral-100">
              200-Method Gold Analysis &amp; SMC Intelligence ({timeframe})
            </h2>
            <p className="text-xs text-neutral-400">
              {evaluation.totalMethods} Registered · {evaluation.activeMethods} Active ·{' '}
              {evaluation.unavailableMethods} Unavailable (Missing Feed) ·{' '}
              {evaluation.insufficientMethods} Insufficient Bars
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {health && <StatusBadge status={health.status} quoteAgeMs={health.quoteAgeMs} />}
            <button
              type="button"
              onClick={onRefreshMacro}
              disabled={macroLoading}
              className="px-3 py-1.5 min-h-[36px] text-xs font-medium rounded border border-[#D4AF37]/40 bg-[#D4AF37]/10 text-[#F5E096] hover:bg-[#D4AF37]/20 flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${macroLoading ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span>{macroLoading ? 'Syncing Macro...' : 'Refresh Macro'}</span>
            </button>
          </div>
        </div>

        {/* Timeframe Bar + Correlation-Adjusted Summary */}
        <div className="pt-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1 overflow-x-auto no-scrollbar" role="tablist" aria-label="Analysis timeframe">
            {TIMEFRAMES.map((tf) => (
              <button
                key={tf}
                type="button"
                role="tab"
                aria-selected={timeframe === tf}
                onClick={() => onSelectTimeframe(tf)}
                className={`px-2.5 py-1.5 min-h-[34px] text-xs font-tabular font-semibold rounded border transition-colors cursor-pointer whitespace-nowrap ${
                  timeframe === tf
                    ? 'gold-active-tab'
                    : 'border-transparent text-neutral-400 hover:text-neutral-100 hover:bg-white/5'
                }`}
              >
                {tf}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs font-tabular">
            <div>
              <span className="text-neutral-400">SMC Trend (Int/Ext): </span>
              <span className={smc.internalTrend === 'BULLISH' ? 'text-[#10B981] font-semibold' : smc.internalTrend === 'BEARISH' ? 'text-[#EF4444] font-semibold' : 'text-neutral-200 font-semibold'}>
                {smc.internalTrend}
              </span>
              <span className="text-neutral-500"> / </span>
              <span className={smc.externalTrend === 'BULLISH' ? 'text-[#10B981] font-semibold' : smc.externalTrend === 'BEARISH' ? 'text-[#EF4444] font-semibold' : 'text-neutral-200 font-semibold'}>
                {smc.externalTrend}
              </span>
            </div>
            <div>
              <span className="text-neutral-400">200-Method Bias: </span>
              <BiasText bias={evaluation.correlationAdjustedBias} />
              <span className="text-neutral-400 ml-1">
                ({evaluation.correlationAdjustedScore > 0 ? '+' : ''}
                {evaluation.correlationAdjustedScore}%)
              </span>
            </div>
            <div className="text-neutral-300">
              <span className="text-[#10B981]">{evaluation.bullishMethods}B</span> ·{' '}
              <span className="text-[#EF4444]">{evaluation.bearishMethods}S</span> ·{' '}
              <span className="text-neutral-400">{evaluation.neutralMethods}N</span>
            </div>
          </div>
        </div>

        {/* Typed BUY / SELL Analysis Hit & Live Signal Action Strip */}
        {(() => {
          const analysisAction: 'BUY' | 'SELL' | 'WAIT' =
            evaluation.correlationAdjustedBias === 'BULLISH'
              ? 'BUY'
              : evaluation.correlationAdjustedBias === 'BEARISH'
                ? 'SELL'
                : 'WAIT';
          const liveSignalDecision = signalSnapshot?.decision ?? 'WAIT';
          const recentSignals = signalHistory
            .filter((r) => r.timeframe === timeframe && (r.decision === 'BUY' || r.decision === 'SELL'))
            .slice(0, 4);

          return (
            <div className="mt-3 pt-3 border-t border-white/8 grid grid-cols-1 md:grid-cols-2 gap-3 font-tabular">
              <div
                className={`rounded-lg border px-3.5 py-2.5 flex items-center justify-between gap-3 ${
                  analysisAction === 'BUY'
                    ? 'border-[#10B981]/55 bg-[#10B981]/12'
                    : analysisAction === 'SELL'
                      ? 'border-[#EF4444]/55 bg-[#EF4444]/12'
                      : 'border-white/10 bg-[#090B0E]'
                }`}
              >
                <div>
                  <div className="text-[10px] uppercase tracking-wider text-neutral-400">
                    200-Method Analysis Hit ({timeframe})
                  </div>
                  <div className="text-xs text-neutral-300 mt-0.5">
                    {evaluation.bullishMethods} Bullish vs {evaluation.bearishMethods} Bearish · Net{' '}
                    {evaluation.correlationAdjustedScore > 0 ? '+' : ''}
                    {evaluation.correlationAdjustedScore}%
                  </div>
                </div>
                <div
                  className={`font-display text-xl font-black tracking-wide ${
                    analysisAction === 'BUY'
                      ? 'text-[#10B981]'
                      : analysisAction === 'SELL'
                        ? 'text-[#EF4444]'
                        : 'text-neutral-300'
                  }`}
                >
                  {analysisAction}
                </div>
              </div>

              <div
                className={`rounded-lg border px-3.5 py-2.5 flex flex-col justify-center gap-1.5 ${
                  liveSignalDecision === 'BUY'
                    ? 'border-[#10B981] bg-[#10B981]/18 shadow-[0_0_18px_rgba(16,185,129,0.2)]'
                    : liveSignalDecision === 'SELL'
                      ? 'border-[#EF4444] bg-[#EF4444]/18 shadow-[0_0_18px_rgba(239,68,68,0.2)]'
                      : 'border-[#D4AF37]/30 bg-[#090B0E]'
                }`}
              >
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <div className="text-[10px] uppercase tracking-wider text-neutral-400">
                      Live Confirmed Signal ({signalSnapshot?.timeframe ?? timeframe})
                    </div>
                    <div className="text-xs text-neutral-300 mt-0.5">
                      {signalSnapshot && (liveSignalDecision === 'BUY' || liveSignalDecision === 'SELL') && signalSnapshot.entryPrice !== null
                        ? `Entry ${formatGoldPrice(signalSnapshot.entryPrice)} · SL ${formatGoldPrice(signalSnapshot.stopLoss)} · TP1 ${formatGoldPrice(signalSnapshot.tp1)}`
                        : signalSnapshot?.blockedReasons[0] ?? 'Monitoring market gates for BUY / SELL signal confirmation'}
                    </div>
                  </div>
                  <div
                    className={`font-display text-xl font-black tracking-wide shrink-0 ${
                      liveSignalDecision === 'BUY'
                        ? 'text-[#10B981]'
                        : liveSignalDecision === 'SELL'
                          ? 'text-[#EF4444]'
                          : liveSignalDecision === 'WAIT'
                            ? 'text-[#E8C968]'
                            : 'text-neutral-400'
                    }`}
                  >
                    {liveSignalDecision}
                  </div>
                </div>
                {recentSignals.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-white/8 text-[10px]">
                    <span className="text-neutral-500">Signal Tape:</span>
                    {recentSignals.map((r) => (
                      <span
                        key={r.id}
                        className={`px-1.5 py-0.5 rounded border ${
                          r.decision === 'BUY'
                            ? 'border-[#10B981]/40 bg-[#10B981]/12 text-[#6EE7B7]'
                            : 'border-[#EF4444]/40 bg-[#EF4444]/12 text-[#FCA5A5]'
                        }`}
                      >
                        {r.decision} @ {r.entryPrice !== null ? formatGoldPrice(r.entryPrice) : '—'}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>
          );
        })()}
      </section>

      {/* 2. Category A-J Selector Grid */}
      <section className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2" aria-label="Analysis categories">
        <button
          type="button"
          onClick={() => setSelectedCategory('ALL')}
          className={`text-left p-3 rounded-lg border transition-colors cursor-pointer ${
            selectedCategory === 'ALL'
              ? 'border-[#D4AF37]/70 bg-[#D4AF37]/12'
              : 'border-white/8 bg-[#0D0F14] hover:border-white/20'
          }`}
        >
          <div className="flex items-center justify-between text-xs font-semibold">
            <span className="text-[#F5E096]">ALL · 200</span>
            <BiasText bias={evaluation.correlationAdjustedBias} />
          </div>
          <div className="mt-1 text-[11px] text-neutral-400 truncate">Full Framework</div>
          <div className="mt-1 font-tabular text-[11px] text-neutral-300">
            {evaluation.activeMethods} active · {evaluation.unavailableMethods} n/a
          </div>
        </button>

        {evaluation.categories.map((cat) => {
          const active = selectedCategory === cat.category;
          return (
            <button
              key={cat.category}
              type="button"
              onClick={() => setSelectedCategory(cat.category)}
              className={`text-left p-3 rounded-lg border transition-colors cursor-pointer ${
                active
                  ? 'border-[#D4AF37]/70 bg-[#D4AF37]/12'
                  : 'border-white/8 bg-[#0D0F14] hover:border-white/20'
              }`}
            >
              <div className="flex items-center justify-between text-xs font-semibold">
                <span className="text-neutral-100">
                  {cat.category} · {SHORT_CAT_LABELS[cat.category]}
                </span>
                <BiasText bias={cat.netBias} />
              </div>
              <div className="mt-1 font-tabular text-[11px] text-neutral-400">
                <span className="text-[#10B981]">{cat.bullish}B</span> ·{' '}
                <span className="text-[#EF4444]">{cat.bearish}S</span> ·{' '}
                <span>{cat.neutral}N</span>
              </div>
              <div className="mt-0.5 font-tabular text-[10px] text-neutral-500">
                {cat.active}/{cat.total} active
                {cat.unavailable > 0 ? ` · ${cat.unavailable} gated` : ''}
              </div>
            </button>
          );
        })}
      </section>

      {/* 3. Smart Money & Liquidity Inspector + Cross-Market & Economic Calendar */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        {/* Left: SMC & Key Levels Inspector */}
        <section className="xl:col-span-7 rounded-lg border gold-hairline bg-[#0D0F14] p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-white/8">
            <div className="flex items-center gap-2">
              <Layers className="h-4 w-4 text-[#D4AF37]" aria-hidden="true" />
              <h3 className="font-display text-sm font-semibold text-neutral-100">
                Smart Money Structure, Liquidity &amp; Key Levels ({timeframe})
              </h3>
            </div>
            <span className="font-tabular text-[11px] text-neutral-400">
              {smc.swings.length} confirmed swings · {smc.displacementDetected ? 'Displacement Active' : 'No Displacement'}
            </span>
          </div>

          {/* Premium / Discount Gauge */}
          {pd && (
            <div className="p-3 rounded border border-white/8 bg-[#090B0E] space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-neutral-300 font-medium">
                  Dealing Range Premium / Discount ({pd.timeframe})
                </span>
                <span
                  className={`font-tabular font-semibold ${
                    pd.zone === 'DISCOUNT'
                      ? 'text-[#10B981]'
                      : pd.zone === 'PREMIUM'
                        ? 'text-[#EF4444]'
                        : 'text-[#E8C968]'
                  }`}
                >
                  {pd.zone} ({pd.currentPositionPct.toFixed(1)}%)
                </span>
              </div>
              <div className="h-2 w-full rounded bg-white/8 overflow-hidden relative">
                <div
                  className="absolute inset-y-0 left-0 bg-gradient-to-r from-[#10B981]/60 via-[#D4AF37]/60 to-[#EF4444]/60 w-full"
                />
                <div
                  className="absolute top-0 bottom-0 w-1 bg-white shadow"
                  style={{ left: `calc(${Math.max(1, Math.min(99, pd.currentPositionPct))}% - 2px)` }}
                />
              </div>
              <div className="flex flex-wrap justify-between text-[11px] font-tabular text-neutral-400">
                <span>Low: {formatGoldPrice(pd.rangeLow)}</span>
                <span>EQ (50%): {formatGoldPrice(pd.equilibrium)}</span>
                <span>OTE: {formatGoldPrice(pd.oteLow)}–{formatGoldPrice(pd.oteHigh)}</span>
                <span>High: {formatGoldPrice(pd.rangeHigh)}</span>
              </div>
            </div>
          )}

          {/* 3-Column Breakdown: Structure Breaks | Order Blocks & FVGs | Key Levels & Sweeps */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
            <div className="border-t border-white/8 pt-2.5">
              <div className="text-[11px] font-semibold text-neutral-300 mb-2">
                Recent Structure (BOS / CHoCH / MSS)
              </div>
              {recentBreaks.length === 0 ? (
                <p className="text-[11px] text-neutral-500">No confirmed breaks in window.</p>
              ) : (
                <ul className="divide-y divide-white/6">
                  {recentBreaks.map((sb) => (
                    <li key={sb.id} className="py-1.5">
                      <div className="flex items-center justify-between font-tabular">
                        <span className={sb.direction === 'BULLISH' ? 'text-[#10B981] font-semibold' : 'text-[#EF4444] font-semibold'}>
                          {sb.kind} {sb.direction === 'BULLISH' ? '↑' : '↓'}
                        </span>
                        <span className="text-neutral-200">{formatGoldPrice(sb.brokenSwingPrice)}</span>
                      </div>
                      <div className="text-[10px] text-neutral-500 font-tabular">
                        {formatClockTime(sb.breakOpenTime, timeMode)} {sb.hasDisplacement ? '· Disp.' : ''}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="border-t border-white/8 pt-2.5">
              <div className="text-[11px] font-semibold text-neutral-300 mb-2">
                Active OBs ({activeObs.length}) &amp; FVGs ({activeFvgs.length})
              </div>
              {activeObs.length === 0 && activeFvgs.length === 0 ? (
                <p className="text-[11px] text-neutral-500">All prior zones mitigated.</p>
              ) : (
                <ul className="divide-y divide-white/6">
                  {activeObs.slice(0, 3).map((z) => (
                    <li key={z.id} className="py-1.5">
                      <div className="flex items-center justify-between font-tabular">
                        <span className="text-[#E8C968] font-semibold">
                          {z.kind === 'BREAKER_BLOCK' ? 'BRK' : z.kind === 'MITIGATION_BLOCK' ? 'MIT' : 'OB'}{' '}
                          {z.direction === 'BULLISH' ? 'Bull' : 'Bear'}
                        </span>
                        <span className="text-neutral-200">
                          {z.low.toFixed(2)}–{z.high.toFixed(2)}
                        </span>
                      </div>
                      <div className="text-[10px] text-neutral-500">{z.status}</div>
                    </li>
                  ))}
                  {activeFvgs.slice(0, 3).map((z) => (
                    <li key={z.id} className="py-1.5">
                      <div className="flex items-center justify-between font-tabular">
                        <span className={z.direction === 'BULLISH' ? 'text-[#10B981] font-semibold' : 'text-[#EF4444] font-semibold'}>
                          {z.kind === 'INVERSE_FVG' ? 'IFVG' : 'FVG'} {z.direction === 'BULLISH' ? 'Bull' : 'Bear'}
                        </span>
                        <span className="text-neutral-200">
                          {z.low.toFixed(2)}–{z.high.toFixed(2)}
                        </span>
                      </div>
                      <div className="text-[10px] text-neutral-500">{z.status}</div>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="border-t border-white/8 pt-2.5">
              <div className="text-[11px] font-semibold text-neutral-300 mb-2">
                Key S/R &amp; Liquidity Sweeps
              </div>
              <ul className="divide-y divide-white/6">
                {smc.keyLevels
                  .filter((k) => k.kind !== 'FIB' && k.kind !== 'EQUILIBRIUM')
                  .slice(0, 5)
                  .map((lvl) => (
                    <li key={lvl.id} className="py-1.5 flex items-center justify-between font-tabular">
                      <span
                        className={
                          lvl.kind === 'RESISTANCE'
                            ? 'text-[#FCA5A5]'
                            : lvl.kind === 'SUPPORT'
                              ? 'text-[#6EE7B7]'
                              : 'text-[#C4B5FD]'
                        }
                      >
                        {lvl.label} ({lvl.touches}x)
                      </span>
                      <span className="text-neutral-100">{formatGoldPrice(lvl.price)}</span>
                    </li>
                  ))}
                {recentSweeps.slice(0, 2).map((sw) => (
                  <li key={sw.id} className="py-1.5 flex items-center justify-between font-tabular">
                    <span className="text-[#38BDF8]">
                      Sweep {sw.direction === 'BULLISH' ? 'SSL' : 'BSL'}
                    </span>
                    <span className="text-neutral-200">{formatGoldPrice(sw.price)}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>

          <div className="pt-2 border-t border-white/6 flex items-start gap-2 text-[11px] text-neutral-400">
            <ShieldAlert className="h-3.5 w-3.5 text-[#D4AF37] shrink-0 mt-0.5" aria-hidden="true" />
            <span>{smc.disclosure}</span>
          </div>
        </section>

        {/* Right: BiQuote Cross-Market & Real Economic Calendar */}
        <section className="xl:col-span-5 rounded-lg border gold-hairline bg-[#0D0F14] p-4 space-y-4">
          <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-white/8">
            <div className="flex items-center gap-2">
              <Globe className="h-4 w-4 text-[#D4AF37]" aria-hidden="true" />
              <h3 className="font-display text-sm font-semibold text-neutral-100">
                Cross-Market Drivers &amp; USD Calendar
              </h3>
            </div>
            {macro && (
              <span className="font-tabular text-[11px] text-neutral-500">
                Sync: {formatClockTime(macro.fetchedAt, timeMode)}
              </span>
            )}
          </div>

          {macroError && (
            <div className="p-2.5 rounded border border-[#EF4444]/35 bg-[#EF4444]/10 text-xs text-[#FCA5A5] flex items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{macroError}</span>
            </div>
          )}

          {/* Cross-Market Strip: XAGUSD, DXY, US10Y */}
          <div className="grid grid-cols-3 divide-x divide-white/8 border border-white/8 rounded bg-[#090B0E] py-2.5 text-center">
            <div className="px-2">
              <div className="text-[11px] text-neutral-400">XAGUSD (Silver)</div>
              <div className="font-tabular text-sm font-semibold text-neutral-100">
                {macro?.xagusd.available && macro.xagusd.mid !== null
                  ? macro.xagusd.mid.toFixed(3)
                  : 'UNAVAILABLE'}
              </div>
              <div
                className={`font-tabular text-[11px] ${
                  (macro?.xagusd.dayDiffPercent ?? 0) >= 0 ? 'text-[#10B981]' : 'text-[#EF4444]'
                }`}
              >
                {macro?.xagusd.dayDiffPercent !== null && macro?.xagusd.dayDiffPercent !== undefined
                  ? formatSignedPercent(macro.xagusd.dayDiffPercent)
                  : '—'}
              </div>
            </div>

            <div className="px-2">
              <div className="text-[11px] text-neutral-400">DXY (USD Index)</div>
              <div className="font-tabular text-sm font-semibold text-neutral-100">
                {macro?.dxy.available && macro.dxy.mid !== null
                  ? macro.dxy.mid.toFixed(3)
                  : 'UNAVAILABLE'}
              </div>
              <div
                className={`font-tabular text-[11px] ${
                  (macro?.dxy.dayDiffPercent ?? 0) >= 0 ? 'text-[#10B981]' : 'text-[#EF4444]'
                }`}
              >
                {macro?.dxy.dayDiffPercent !== null && macro?.dxy.dayDiffPercent !== undefined
                  ? formatSignedPercent(macro.dxy.dayDiffPercent)
                  : '—'}
              </div>
            </div>

            <div className="px-2">
              <div className="text-[11px] text-neutral-400">US10Y / TIPS</div>
              <div className="font-tabular text-xs font-semibold text-neutral-500 mt-1">
                UNAVAILABLE
              </div>
              <div className="text-[10px] text-neutral-500">Not in BiQuote</div>
            </div>
          </div>

          {/* BiQuote USD Economic Calendar */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-neutral-200">
                <Calendar className="h-3.5 w-3.5 text-[#D4AF37]" aria-hidden="true" />
                <span>BiQuote USD Calendar (Medium / High)</span>
              </div>
              <span className="text-[10px] text-neutral-500">
                {macro?.calendarAvailable ? `${macro.calendarEvents.length} events` : 'Unavailable'}
              </span>
            </div>

            {!macro?.calendarAvailable ? (
              <div className="p-3 rounded border border-white/8 bg-[#090B0E] text-xs text-neutral-400">
                {macro?.calendarError ?? 'Fetching BiQuote economic calendar...'}
              </div>
            ) : upcomingCalendar.length === 0 ? (
              <div className="p-3 rounded border border-white/8 bg-[#090B0E] text-xs text-neutral-400">
                No medium/high USD events returned in window.
              </div>
            ) : (
              <div className="max-h-[220px] overflow-y-auto divide-y divide-white/6 border border-white/8 rounded bg-[#090B0E] px-2.5">
                {upcomingCalendar.map((ev) => (
                  <div key={ev.id} className="py-2 flex items-start justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`inline-block h-1.5 w-1.5 rounded-full shrink-0 ${
                            ev.importance === 'high' ? 'bg-[#EF4444]' : 'bg-[#F59E0B]'
                          }`}
                        />
                        <span className="text-neutral-200 font-medium truncate">{ev.name}</span>
                      </div>
                      <div className="text-[10px] font-tabular text-neutral-500 mt-0.5">
                        {formatClockTime(ev.time, timeMode)} {timeMode.toUpperCase()} · {ev.importance.toUpperCase()}
                      </div>
                    </div>
                    <div className="text-right font-tabular text-[11px] shrink-0">
                      {ev.actual !== null ? (
                        <div className="text-[#E8C968] font-semibold">Act: {ev.actual}</div>
                      ) : (
                        <div className="text-neutral-300">
                          Fcst: {ev.forecast !== null ? ev.forecast : '—'}
                        </div>
                      )}
                      <div className="text-[10px] text-neutral-500">
                        Prev: {ev.previous !== null ? ev.previous : '—'}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      </div>

      {/* 4. Full 200-Method Registry Audit Table */}
      <section className="rounded-lg border gold-hairline bg-[#0D0F14] overflow-hidden">
        <div className="px-4 py-3 border-b border-white/8 bg-[#10131A] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Compass className="h-4 w-4 text-[#D4AF37]" aria-hidden="true" />
            <h3 className="font-display text-sm font-semibold text-neutral-100">
              {selectedCategory === 'ALL'
                ? 'Complete 200-Method Analysis Registry'
                : `Category ${selectedCategory}: ${ANALYSIS_CATEGORY_NAMES[selectedCategory]}`}{' '}
              ({filteredMethods.length})
            </h3>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1">
              {(['ALL', 'ACTIVE', 'UNAVAILABLE'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`px-2 py-1 min-h-[30px] text-[11px] rounded border cursor-pointer whitespace-nowrap ${
                    statusFilter === st
                      ? 'gold-active-tab'
                      : 'border-white/10 text-neutral-400 hover:text-neutral-200'
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1">
              {(['ALL', 'BULLISH', 'BEARISH'] as const).map((bf) => (
                <button
                  key={bf}
                  type="button"
                  onClick={() => setBiasFilter(bf)}
                  className={`px-2 py-1 min-h-[30px] text-[11px] rounded border cursor-pointer whitespace-nowrap ${
                    biasFilter === bf
                      ? 'border-[#D4AF37]/50 bg-[#D4AF37]/12 text-[#F5E096]'
                      : 'border-white/10 text-neutral-400 hover:text-neutral-200'
                  }`}
                >
                  {bf}
                </button>
              ))}
            </div>

            <div className="relative">
              <Search className="h-3.5 w-3.5 text-neutral-500 absolute left-2.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search ID, method, evidence..."
                className="pl-8 pr-3 py-1.5 min-h-[32px] w-52 rounded border border-white/15 bg-[#090B0E] text-xs text-neutral-100 placeholder:text-neutral-500 focus:outline-none focus:border-[#D4AF37]"
              />
            </div>
          </div>
        </div>

        <div className="overflow-x-auto max-h-[620px]">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="sticky top-0 bg-[#10131A] text-[11px] text-neutral-400 border-b border-white/8 z-10">
              <tr>
                <th className="py-2.5 px-3 font-medium">ID</th>
                <th className="py-2.5 px-3 font-medium">Method &amp; Data Requirement</th>
                <th className="py-2.5 px-3 font-medium">Status</th>
                <th className="py-2.5 px-3 font-medium">Output</th>
                <th className="py-2.5 px-3 font-medium">Bias / Conf</th>
                <th className="py-2.5 px-3 font-medium">Timestamp</th>
                <th className="py-2.5 px-3 font-medium">Quantitative Evidence / Missing Feed</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/6">
              {filteredMethods.map((m) => {
                const isUnavail = m.status === 'UNAVAILABLE';
                return (
                  <tr
                    key={m.id}
                    className={isUnavail ? 'bg-[#090B0E]/40 text-neutral-500' : 'hover:bg-white/[0.02]'}
                  >
                    <td className="py-2.5 px-3 font-tabular font-semibold text-[#E8C968] whitespace-nowrap">
                      {m.id}
                    </td>
                    <td className="py-2.5 px-3">
                      <div className={isUnavail ? 'text-neutral-400 font-medium' : 'text-neutral-100 font-medium'}>
                        {m.name}
                      </div>
                      <div className="text-[10px] text-neutral-500">{m.dataRequirement}</div>
                    </td>
                    <td className="py-2.5 px-3 font-tabular whitespace-nowrap">
                      <span
                        className={
                          m.status === 'ACTIVE'
                            ? 'text-[#10B981]'
                            : m.status === 'INSUFFICIENT_BARS'
                              ? 'text-[#F59E0B]'
                              : 'text-neutral-500'
                        }
                      >
                        {m.status}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 font-tabular text-neutral-200 whitespace-nowrap">
                      {m.valueDisplay}
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <BiasText bias={m.result} />
                      <span className="font-tabular text-[10px] text-neutral-500 ml-1.5">
                        {Math.round(m.confidence * 100)}%
                      </span>
                    </td>
                    <td className="py-2.5 px-3 font-tabular text-neutral-400 whitespace-nowrap">
                      {formatClockTime(m.timestamp, timeMode)}
                    </td>
                    <td className="py-2.5 px-3 text-[11px] max-w-md">
                      <div>{m.reason}</div>
                      {m.missingDependency && (
                        <div className="text-[10px] text-[#F59E0B]/85 mt-0.5">
                          Requires: {m.missingDependency}
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
