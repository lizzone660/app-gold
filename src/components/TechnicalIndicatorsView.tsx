import {
  AlertTriangle,
  RefreshCw,
  RotateCcw,
  Search,
  SlidersHorizontal,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  DEFAULT_INDICATOR_PARAMS,
  type FullIndicatorEvaluation,
  type IndicatorBias,
  type IndicatorCategory,
  type IndicatorParams,
  type MultiTimeframeIndicatorRow,
} from '../shared/indicatorTypes';
import type { ConnectionHealth, TimeframeKey } from '../shared/marketTypes';
import { formatClockTime, formatGoldPrice } from '../utils/marketFormat';
import { StatusBadge } from './StatusBadge';

interface TechnicalIndicatorsViewProps {
  evaluation: FullIndicatorEvaluation;
  timeframe: TimeframeKey;
  onSelectTimeframe: (tf: TimeframeKey) => void;
  params: IndicatorParams;
  onUpdateParams: (next: IndicatorParams) => void;
  health: ConnectionHealth | null;
  timeMode: 'local' | 'utc';
}

const TIMEFRAMES: TimeframeKey[] = ['M1', 'M5', 'M15', 'M30', 'H1', 'H4', 'D1'];
const CATEGORIES: Array<'ALL' | IndicatorCategory> = [
  'ALL',
  'TREND',
  'MOMENTUM',
  'VOLATILITY',
  'VOLUME',
];

function BiasText({ bias }: { bias: IndicatorBias }) {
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

export function TechnicalIndicatorsView({
  evaluation,
  timeframe,
  onSelectTimeframe,
  params,
  onUpdateParams,
  health,
  timeMode,
}: TechnicalIndicatorsViewProps) {
  const [categoryFilter, setCategoryFilter] = useState<'ALL' | IndicatorCategory>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [showParamEditor, setShowParamEditor] = useState(false);

  const [mtfRows, setMtfRows] = useState<MultiTimeframeIndicatorRow[]>([]);
  const [mtfLoading, setMtfLoading] = useState(false);
  const [mtfError, setMtfError] = useState<string | null>(null);
  const [mtfUpdatedAt, setMtfUpdatedAt] = useState<string | null>(null);

  const loadMtf = useCallback(async () => {
    setMtfLoading(true);
    setMtfError(null);
    try {
      const res = await fetch('/api/xauusd/indicators/mtf');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as {
        generatedAt: string;
        rows: MultiTimeframeIndicatorRow[];
      };
      setMtfRows(data.rows);
      setMtfUpdatedAt(data.generatedAt);
    } catch (err) {
      setMtfError(err instanceof Error ? err.message : 'Failed to load multi-timeframe data');
    } finally {
      setMtfLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadMtf();
  }, [loadMtf]);

  const filteredSnapshots = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return evaluation.snapshots.filter((s) => {
      if (categoryFilter !== 'ALL' && s.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        s.id.toLowerCase().includes(q) ||
        s.reason.toLowerCase().includes(q)
      );
    });
  }, [evaluation.snapshots, categoryFilter, searchQuery]);

  const updateParamField = (key: keyof IndicatorParams, rawValue: string) => {
    const num = Number(rawValue);
    if (!Number.isFinite(num) || num <= 0) return;
    onUpdateParams({
      ...params,
      [key]: num,
    });
  };

  const { agreement } = evaluation;

  return (
    <div className="space-y-4">
      {/* Header & Timeframe Bar */}
      <section className="rounded-lg border gold-hairline bg-[#0D0F14] p-4">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-white/8">
          <div>
            <h2 className="font-display text-base sm:text-lg font-bold text-neutral-100">
              Technical Indicator Engine ({agreement.totalRegistered} Modules)
            </h2>
            <p className="text-xs text-neutral-400">
              Calculated from validated BiQuote XAUUSD candles · {evaluation.barCount} bars on{' '}
              {timeframe} · Unavailable volume feeds excluded
            </p>
          </div>
          <div className="flex items-center gap-3">
            {health && <StatusBadge status={health.status} quoteAgeMs={health.quoteAgeMs} />}
            <button
              type="button"
              onClick={() => setShowParamEditor((v) => !v)}
              className={`px-3 py-1.5 min-h-[38px] text-xs rounded border flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                showParamEditor
                  ? 'gold-active-tab'
                  : 'border-white/15 text-neutral-200 hover:border-[#D4AF37]/40'
              }`}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Parameters</span>
            </button>
          </div>
        </div>

        {/* Timeframe Selector */}
        <div className="pt-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
            {TIMEFRAMES.map((tf) => (
              <button
                key={tf}
                type="button"
                onClick={() => onSelectTimeframe(tf)}
                className={`px-2.5 py-1.5 min-h-[36px] text-xs font-tabular font-semibold rounded border transition-colors cursor-pointer whitespace-nowrap ${
                  timeframe === tf
                    ? 'gold-active-tab'
                    : 'border-transparent text-neutral-400 hover:text-neutral-100 hover:bg-white/5'
                }`}
              >
                {tf}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-tabular">
            <span className="text-neutral-400">
              Active: <span className="text-neutral-100 font-semibold">{agreement.activeCount}</span>
            </span>
            <span className="text-neutral-400">
              Unavailable:{' '}
              <span className="text-neutral-300 font-semibold">{agreement.unavailableCount}</span>
            </span>
            <span className="text-[#10B981] font-semibold">
              Bullish: {agreement.bullishCount}
            </span>
            <span className="text-[#EF4444] font-semibold">
              Bearish: {agreement.bearishCount}
            </span>
            <span className="text-neutral-300">
              Neutral: {agreement.neutralCount}
            </span>
          </div>
        </div>

        {/* Parameter Customization Panel */}
        {showParamEditor && (
          <div className="mt-4 pt-4 border-t border-white/8">
            <div className="flex items-center justify-between gap-2 mb-3">
              <div className="text-xs font-semibold text-[#E8C968]">
                Custom Indicator Parameters (Applied Live to Chart & Matrix)
              </div>
              <button
                type="button"
                onClick={() => onUpdateParams(DEFAULT_INDICATOR_PARAMS)}
                className="px-2.5 py-1 text-xs rounded border border-white/15 text-neutral-300 hover:text-white flex items-center gap-1 cursor-pointer"
              >
                <RotateCcw className="h-3 w-3" aria-hidden="true" />
                <span>Reset Defaults</span>
              </button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2.5 text-xs">
              {(
                [
                  ['ema1', 'EMA 1'],
                  ['ema2', 'EMA 2'],
                  ['ema3', 'EMA 3'],
                  ['sma1', 'SMA 1'],
                  ['rsiPeriod', 'RSI Period'],
                  ['rsiOverbought', 'RSI OB'],
                  ['rsiOversold', 'RSI OS'],
                  ['macdFast', 'MACD Fast'],
                  ['macdSlow', 'MACD Slow'],
                  ['macdSignal', 'MACD Sig'],
                  ['stochK', 'Stoch %K'],
                  ['adxPeriod', 'ADX Period'],
                  ['atrPeriod', 'ATR Period'],
                  ['bbPeriod', 'BB Period'],
                  ['bbStdDev', 'BB StdDev'],
                  ['supertrendPeriod', 'ST Period'],
                  ['supertrendMultiplier', 'ST Mult'],
                  ['choppinessPeriod', 'CHOP Period'],
                ] as Array<[keyof IndicatorParams, string]>
              ).map(([field, label]) => (
                <label key={field} className="block">
                  <span className="block text-[11px] text-neutral-400 mb-1">{label}</span>
                  <input
                    type="number"
                    step={field === 'bbStdDev' || field === 'supertrendMultiplier' ? '0.5' : '1'}
                    min="1"
                    value={params[field]}
                    onChange={(e) => updateParamField(field, e.target.value)}
                    className="w-full px-2.5 py-1.5 min-h-[34px] rounded border border-white/15 bg-[#090B0E] font-tabular text-xs text-neutral-100 focus:outline-none focus:border-[#D4AF37]"
                  />
                </label>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Agreement & Conflict Analysis */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <section className="lg:col-span-7 rounded-lg border gold-hairline bg-[#0D0F14] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-white/8">
            <h3 className="font-display text-sm font-semibold text-neutral-100">
              Correlation-Adjusted Agreement & Category Breakdown
            </h3>
            <div className="flex items-center gap-2 font-tabular text-xs">
              <span className="text-neutral-400">Family Consensus:</span>
              <BiasText bias={agreement.correlationAdjustedBias} />
              <span className="text-neutral-400">
                ({agreement.correlationAdjustedScore > 0 ? '+' : ''}
                {agreement.correlationAdjustedScore}%)
              </span>
            </div>
          </div>

          <div className="mt-3 grid grid-cols-2 sm:grid-cols-4 gap-3 pb-3 border-b border-white/6">
            {agreement.categories.map((c) => (
              <div key={c.category} className="space-y-1">
                <div className="text-[11px] font-semibold text-neutral-300">{c.category}</div>
                <div className="font-tabular text-xs text-neutral-400">
                  <span className="text-[#10B981]">{c.bullish}B</span> ·{' '}
                  <span className="text-[#EF4444]">{c.bearish}S</span> ·{' '}
                  <span>{c.neutral}N</span>
                </div>
                <div className="text-[10px] text-neutral-500">
                  {c.activeCount} active
                  {c.unavailableCount > 0 ? ` · ${c.unavailableCount} gated` : ''}
                </div>
              </div>
            ))}
          </div>

          <div className="mt-3 divide-y divide-white/6 text-xs">
            {agreement.families.map((fam) => (
              <div key={fam.family} className="py-2 flex items-center justify-between gap-3">
                <span className="text-neutral-300">{fam.label}</span>
                <div className="flex items-center gap-3 shrink-0 font-tabular">
                  <span className="text-neutral-500 text-[11px]">
                    {fam.bullish}B / {fam.bearish}S / {fam.neutral}N
                  </span>
                  <BiasText bias={fam.bias} />
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="lg:col-span-5 rounded-lg border gold-hairline bg-[#0D0F14] p-4">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-white/8">
            <h3 className="font-display text-sm font-semibold text-neutral-100">
              Regime & Conflict Analysis
            </h3>
            <span className="font-tabular text-[11px] font-semibold text-[#E8C968]">
              {agreement.volatilityRegime.replace('_', ' ')}
            </span>
          </div>

          <div className="mt-3 space-y-2.5">
            {agreement.conflicts.length === 0 ? (
              <p className="text-xs text-neutral-400">
                No inter-family indicator conflicts detected on {timeframe}.
              </p>
            ) : (
              agreement.conflicts.map((conflict) => (
                <div
                  key={conflict.title}
                  className="py-2 border-b border-white/6 last:border-b-0 flex items-start gap-2.5 text-xs"
                >
                  <AlertTriangle
                    className={`h-4 w-4 shrink-0 mt-0.5 ${
                      conflict.severity === 'CAUTION' ? 'text-[#F59E0B]' : 'text-neutral-400'
                    }`}
                    aria-hidden="true"
                  />
                  <div>
                    <div className="font-medium text-neutral-100">{conflict.title}</div>
                    <p className="mt-0.5 text-neutral-400 leading-relaxed">{conflict.detail}</p>
                  </div>
                </div>
              ))
            )}
          </div>
        </section>
      </div>

      {/* Multi-Timeframe Comparison Matrix */}
      <section className="rounded-lg border gold-hairline bg-[#0D0F14] overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-white/8">
          <div>
            <h3 className="font-display text-sm font-semibold text-neutral-100">
              Multi-Timeframe Indicator Comparison (M1 – D1)
            </h3>
            <p className="text-xs text-neutral-400">
              Live consensus computed across real BiQuote OHLC candles
              {mtfUpdatedAt ? ` · Updated ${formatClockTime(mtfUpdatedAt, timeMode)}` : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadMtf()}
            disabled={mtfLoading}
            className="px-3 py-1.5 min-h-[34px] text-xs rounded border border-white/15 text-neutral-200 hover:border-[#D4AF37]/40 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${mtfLoading ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>{mtfLoading ? 'Refreshing...' : 'Refresh MTF'}</span>
          </button>
        </div>

        {mtfError ? (
          <div className="p-4 text-xs text-[#FCA5A5]">{mtfError}</div>
        ) : mtfRows.length === 0 ? (
          <div className="p-6 text-center text-xs text-neutral-400">
            Computing multi-timeframe indicator alignment...
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-white/8 bg-[#10131A] text-[11px] text-neutral-400">
                  <th className="py-2 px-3 font-medium">TF</th>
                  <th className="py-2 px-3 font-medium text-right">Close</th>
                  <th className="py-2 px-3 font-medium">EMA 20</th>
                  <th className="py-2 px-3 font-medium">EMA 50</th>
                  <th className="py-2 px-3 font-medium">Supertrend</th>
                  <th className="py-2 px-3 font-medium text-right">RSI(14)</th>
                  <th className="py-2 px-3 font-medium">MACD</th>
                  <th className="py-2 px-3 font-medium">Stoch</th>
                  <th className="py-2 px-3 font-medium text-right">ADX(14)</th>
                  <th className="py-2 px-3 font-medium text-right">ATR(14)</th>
                  <th className="py-2 px-3 font-medium text-right">CHOP</th>
                  <th className="py-2 px-3 font-medium text-right">Consensus</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5 font-tabular">
                {mtfRows.map((row) => (
                  <tr
                    key={row.timeframe}
                    onClick={() => onSelectTimeframe(row.timeframe)}
                    className={`cursor-pointer transition-colors hover:bg-white/[0.03] ${
                      row.timeframe === timeframe ? 'bg-[#D4AF37]/8' : ''
                    }`}
                  >
                    <td className="py-2 px-3 font-semibold text-[#F5E096]">{row.timeframe}</td>
                    <td className="py-2 px-3 text-right text-neutral-200">
                      {formatGoldPrice(row.latestClose)}
                    </td>
                    <td className="py-2 px-3"><BiasText bias={row.ema20Bias} /></td>
                    <td className="py-2 px-3"><BiasText bias={row.ema50Bias} /></td>
                    <td className="py-2 px-3"><BiasText bias={row.supertrendBias} /></td>
                    <td className="py-2 px-3 text-right text-neutral-200">
                      {row.rsiValue !== null ? row.rsiValue.toFixed(1) : '—'}
                    </td>
                    <td className="py-2 px-3"><BiasText bias={row.macdBias} /></td>
                    <td className="py-2 px-3"><BiasText bias={row.stochBias} /></td>
                    <td className="py-2 px-3 text-right text-neutral-200">
                      {row.adxValue !== null ? row.adxValue.toFixed(1) : '—'}
                    </td>
                    <td className="py-2 px-3 text-right text-neutral-200">
                      {row.atrValue !== null ? `$${row.atrValue.toFixed(2)}` : '—'}
                    </td>
                    <td className="py-2 px-3 text-right text-neutral-300">
                      {row.chopValue !== null ? row.chopValue.toFixed(1) : '—'}
                    </td>
                    <td className="py-2 px-3 text-right">
                      <BiasText bias={row.consensusBias} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Complete 43-Indicator Registry Table */}
      <section className="rounded-lg border gold-hairline bg-[#0D0F14] overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-white/8">
          <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
            {CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategoryFilter(cat)}
                className={`px-2.5 py-1.5 min-h-[34px] text-xs font-medium rounded border transition-colors cursor-pointer whitespace-nowrap ${
                  categoryFilter === cat
                    ? 'gold-active-tab'
                    : 'border-transparent text-neutral-400 hover:text-white'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-64">
            <Search
              className="h-3.5 w-3.5 text-neutral-500 absolute left-3 top-1/2 -translate-y-1/2"
              aria-hidden="true"
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter indicators..."
              className="w-full pl-8 pr-3 py-1.5 min-h-[36px] rounded border border-white/15 bg-[#090B0E] text-xs text-neutral-100 placeholder:text-neutral-500 focus:outline-none focus:border-[#D4AF37]"
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-white/8 bg-[#10131A] text-[11px] text-neutral-400">
                <th className="py-2.5 px-3 font-medium">Indicator</th>
                <th className="py-2.5 px-3 font-medium">Category</th>
                <th className="py-2.5 px-3 font-medium">Params</th>
                <th className="py-2.5 px-3 font-medium text-right">Value</th>
                <th className="py-2.5 px-3 font-medium">Bias / Status</th>
                <th className="py-2.5 px-3 font-medium">Evidence / Missing Dependency</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {filteredSnapshots.map((ind) => (
                <tr key={ind.id} className="hover:bg-white/[0.02]">
                  <td className="py-2.5 px-3 font-medium text-neutral-100 whitespace-nowrap">
                    {ind.name}
                  </td>
                  <td className="py-2.5 px-3 text-neutral-400 whitespace-nowrap">{ind.category}</td>
                  <td className="py-2.5 px-3 font-tabular text-neutral-400 whitespace-nowrap">
                    {ind.paramsSummary}
                  </td>
                  <td className="py-2.5 px-3 text-right font-tabular text-neutral-100 whitespace-nowrap">
                    <div>{ind.valueDisplay}</div>
                    {ind.secondaryDisplay && (
                      <div className="text-[10px] text-neutral-400">{ind.secondaryDisplay}</div>
                    )}
                  </td>
                  <td className="py-2.5 px-3 whitespace-nowrap">
                    {ind.status === 'ACTIVE' ? (
                      <BiasText bias={ind.bias} />
                    ) : (
                      <span className="font-tabular text-[11px] text-[#F59E0B]">
                        {ind.status === 'UNAVAILABLE' ? 'UNAVAILABLE' : 'NEED BARS'}
                      </span>
                    )}
                  </td>
                  <td className="py-2.5 px-3 text-neutral-400 min-w-[240px]">
                    {ind.reason}
                    {ind.missingDependency && (
                      <span className="block text-[11px] text-neutral-500 mt-0.5">
                        Required: {ind.missingDependency}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
