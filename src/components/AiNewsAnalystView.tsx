import {
  AlertTriangle,
  Bot,
  Calendar,
  ExternalLink,
  Newspaper,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type { Analysis200Evaluation } from '../shared/analysisTypes';
import type { TimeframeKey } from '../shared/marketTypes';
import type {
  GeminiAnalystBriefing,
  GoldNewsIntelligencePayload,
  NewsRelevance,
} from '../shared/newsTypes';
import type { NewsBlackoutConfig, SignalDecisionSnapshot } from '../shared/signalTypes';
import { formatClockTime, formatGoldPrice } from '../utils/marketFormat';

interface AiNewsAnalystViewProps {
  timeframe: TimeframeKey;
  timeMode: 'local' | 'utc';
  blackoutConfig: NewsBlackoutConfig;
  onSaveBlackoutConfig: (partial: Partial<NewsBlackoutConfig>) => Promise<NewsBlackoutConfig>;
  analysis200?: Analysis200Evaluation | null;
  signalSnapshot?: SignalDecisionSnapshot | null;
}

const PRESET_QUESTIONS = [
  'Explain the current BUY, SELL, WAIT, or NO TRADE decision with evidence.',
  'What technical or structural levels would invalidate the active Gold setup?',
  'Summarize current USD macro, FOMC/Fed, and live Gold news risk.',
];

export function AiNewsAnalystView({
  timeframe,
  timeMode,
  blackoutConfig,
  onSaveBlackoutConfig,
  analysis200 = null,
  signalSnapshot = null,
}: AiNewsAnalystViewProps) {
  const [newsData, setNewsData] = useState<GoldNewsIntelligencePayload | null>(null);
  const [newsLoading, setNewsLoading] = useState(false);
  const [newsError, setNewsError] = useState<string | null>(null);
  const [relevanceFilter, setRelevanceFilter] = useState<'ALL' | NewsRelevance>('ALL');

  const [blackoutForm, setBlackoutForm] = useState<NewsBlackoutConfig>(blackoutConfig);
  const [savingBlackout, setSavingBlackout] = useState(false);
  const [blackoutMessage, setBlackoutMessage] = useState<string | null>(null);

  const [question, setQuestion] = useState(PRESET_QUESTIONS[0]);
  const [briefing, setBriefing] = useState<GeminiAnalystBriefing | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);

  useEffect(() => {
    setBlackoutForm(blackoutConfig);
  }, [blackoutConfig]);

  const fetchNews = useCallback(async () => {
    setNewsLoading(true);
    setNewsError(null);
    try {
      const res = await fetch('/api/xauusd/news');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as GoldNewsIntelligencePayload;
      setNewsData(data);
    } catch (err) {
      setNewsError(err instanceof Error ? err.message : 'Failed to load live Gold news');
    } finally {
      setNewsLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchNews();
    const id = setInterval(() => {
      void fetchNews();
    }, 60_000);
    return () => clearInterval(id);
  }, [fetchNews]);

  const askAnalyst = async (customQuestion?: string) => {
    const q = (customQuestion ?? question).trim();
    setAiLoading(true);
    setAiError(null);
    try {
      const res = await fetch('/api/xauusd/ai-analyst', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: q || undefined, timeframe }),
      });
      const body = (await res.json()) as GeminiAnalystBriefing & { error?: string };
      if (!res.ok) {
        throw new Error(body.error ?? `AI Analyst HTTP ${res.status}`);
      }
      setBriefing(body);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Gemini AI Gold Analyst request failed');
    } finally {
      setAiLoading(false);
    }
  };

  const handleSaveBlackout = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingBlackout(true);
    setBlackoutMessage(null);
    try {
      await onSaveBlackoutConfig(blackoutForm);
      setBlackoutMessage('Blackout filter updated.');
      await fetchNews();
    } catch (err) {
      setBlackoutMessage(err instanceof Error ? err.message : 'Failed to update blackout settings');
    } finally {
      setSavingBlackout(false);
    }
  };

  const filteredArticles = (newsData?.articles ?? []).filter(
    (a) => relevanceFilter === 'ALL' || a.relevance === relevanceFilter
  );

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/8 pb-3">
        <div>
          <h2 className="font-display text-base sm:text-lg font-bold text-neutral-100">
            Live Gold News Intelligence &amp; Gemini AI Gold Analyst ({timeframe})
          </h2>
          <p className="text-xs text-neutral-400">
            Documented live news feeds, USD economic calendar blackouts &amp; evidence-grounded AI market briefings
          </p>
        </div>

        <button
          type="button"
          onClick={() => void fetchNews()}
          disabled={newsLoading}
          className="px-3 py-2 min-h-[38px] rounded border border-white/15 text-xs text-neutral-200 hover:border-[#D4AF37]/45 flex items-center gap-1.5 cursor-pointer"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${newsLoading ? 'animate-spin' : ''}`} aria-hidden="true" />
          <span>Refresh Feeds</span>
        </button>
      </div>

      {/* News Blackout Active Alert or Status Strip */}
      {newsData && (
        <div
          className={`rounded-lg border p-3 flex flex-wrap items-center justify-between gap-3 text-xs ${
            newsData.blackoutStatus.active
              ? 'border-[#EF4444]/45 bg-[#EF4444]/10 text-[#FCA5A5]'
              : 'border-white/10 bg-[#0D0F14] text-neutral-300'
          }`}
        >
          <div className="flex items-center gap-2">
            {newsData.blackoutStatus.active ? (
              <ShieldAlert className="h-4 w-4 shrink-0 text-[#EF4444]" aria-hidden="true" />
            ) : (
              <ShieldCheck className="h-4 w-4 shrink-0 text-[#10B981]" aria-hidden="true" />
            )}
            <span>
              {newsData.blackoutStatus.active
                ? newsData.blackoutStatus.reason
                : newsData.blackoutStatus.nextUpcomingEvent
                  ? `No active news blackout · Next release: ${newsData.blackoutStatus.nextUpcomingEvent.name} in ${newsData.blackoutStatus.minutesToNextEvent}m`
                  : 'No active USD news blackout window detected.'}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-3 text-[11px] font-tabular text-neutral-400">
            {newsData.sourceDiagnostics.map((diag) => (
              <span key={diag.source} className={diag.ok ? 'text-[#10B981]' : 'text-[#EF4444]'}>
                {diag.source}: {diag.ok ? `${diag.articleCount}` : 'ERR'}
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Top Section: Gemini AI Gold Analyst */}
      <section className="rounded-lg border gold-hairline bg-[#0D0F14] p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-white/6">
          <div className="flex items-center gap-2">
            <Bot className="h-4 w-4 text-[#E8C968]" aria-hidden="true" />
            <h3 className="font-display text-sm font-semibold text-neutral-100">
              AI Gold Analyst (Grounded in Timestamped XAUUSD Evidence)
            </h3>
          </div>
          {briefing && (
            <span className="font-tabular text-[11px] text-neutral-400">
              Model: {briefing.model} · Data: {formatClockTime(briefing.dataTimestamp, timeMode)} {timeMode.toUpperCase()}
            </span>
          )}
        </div>

        {/* Live Typed BUY / SELL Analysis & Signal Feed inside AI Analyst Panel */}
        {(() => {
          const analysisAction: 'BUY' | 'SELL' | 'WAIT' =
            analysis200?.correlationAdjustedBias === 'BULLISH'
              ? 'BUY'
              : analysis200?.correlationAdjustedBias === 'BEARISH'
                ? 'SELL'
                : 'WAIT';
          const sigDecision = signalSnapshot?.decision ?? 'WAIT';
          return (
            <div className="rounded-md border border-white/10 bg-[#090B0E] px-3 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs font-tabular">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] text-neutral-400">Analysis Hit:</span>
                <span
                  className={`px-2 py-0.5 rounded font-bold border ${
                    analysisAction === 'BUY'
                      ? 'border-[#10B981]/55 bg-[#10B981]/15 text-[#10B981]'
                      : analysisAction === 'SELL'
                        ? 'border-[#EF4444]/55 bg-[#EF4444]/15 text-[#EF4444]'
                        : 'border-white/15 bg-white/[0.04] text-neutral-300'
                  }`}
                >
                  {analysisAction}
                </span>
                <span className="text-neutral-600">→</span>
                <span className="text-[11px] text-neutral-400">Live Signal:</span>
                <span
                  className={`px-2 py-0.5 rounded font-extrabold border ${
                    sigDecision === 'BUY'
                      ? 'border-[#10B981] bg-[#10B981]/20 text-[#6EE7B7]'
                      : sigDecision === 'SELL'
                        ? 'border-[#EF4444] bg-[#EF4444]/20 text-[#FCA5A5]'
                        : sigDecision === 'WAIT'
                          ? 'border-[#D4AF37]/45 bg-[#D4AF37]/12 text-[#F5E096]'
                          : 'border-white/15 bg-white/[0.04] text-neutral-400'
                  }`}
                >
                  {sigDecision === 'BUY' && signalSnapshot?.entryPrice !== null && signalSnapshot?.entryPrice !== undefined
                    ? `BUY @ ${formatGoldPrice(signalSnapshot.entryPrice)}`
                    : sigDecision === 'SELL' && signalSnapshot?.entryPrice !== null && signalSnapshot?.entryPrice !== undefined
                      ? `SELL @ ${formatGoldPrice(signalSnapshot.entryPrice)}`
                      : sigDecision}
                </span>
              </div>
              {signalSnapshot && (sigDecision === 'BUY' || sigDecision === 'SELL') && signalSnapshot.tp1 !== null && (
                <span className="text-[11px] text-neutral-300">
                  SL {formatGoldPrice(signalSnapshot.stopLoss)} · TP1 {formatGoldPrice(signalSnapshot.tp1)} · +{signalSnapshot.projectedMovePips.toFixed(1)} pips
                </span>
              )}
            </div>
          );
        })()}

        {/* Prompt Input & Preset Questions */}
        <div className="space-y-2.5">
          <div className="flex flex-wrap gap-1.5">
            {PRESET_QUESTIONS.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => {
                  setQuestion(preset);
                  void askAnalyst(preset);
                }}
                disabled={aiLoading}
                className="px-2.5 py-1.5 rounded border border-white/10 bg-[#090B0E] text-[11px] text-neutral-300 hover:border-[#D4AF37]/45 hover:text-[#F5E096] cursor-pointer text-left"
              >
                {preset}
              </button>
            ))}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void askAnalyst();
            }}
            className="flex flex-col sm:flex-row gap-2"
          >
            <input
              type="text"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="Ask about current XAUUSD structure, BUY/SELL/NO TRADE decision, or macro news..."
              maxLength={600}
              className="flex-1 rounded border border-white/12 bg-[#090B0E] px-3 py-2 text-xs text-neutral-100 placeholder:text-neutral-500"
            />
            <button
              type="submit"
              disabled={aiLoading}
              className="px-4 py-2 min-h-[38px] rounded border border-[#D4AF37]/50 bg-[#D4AF37]/15 text-[#F5E096] text-xs font-semibold hover:bg-[#D4AF37]/25 flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap"
            >
              <Send className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{aiLoading ? 'Analyzing...' : 'Ask Gold Analyst'}</span>
            </button>
          </form>
        </div>

        {aiError && (
          <div className="rounded border border-[#EF4444]/40 bg-[#EF4444]/10 p-3 flex items-start gap-2 text-xs text-[#FCA5A5]">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <div className="font-semibold">AI Analyst Unavailable</div>
              <div className="mt-0.5 text-[#FCA5A5]/90">{aiError}</div>
            </div>
          </div>
        )}

        {briefing && (
          <div className="space-y-4 pt-2 border-t border-white/6 text-xs">
            <div className="rounded border border-[#D4AF37]/30 bg-[#D4AF37]/6 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                <span className="font-semibold text-[#F5E096]">
                  Decision Explained: {briefing.decisionExplained}
                </span>
                <span className="font-tabular text-[11px] text-neutral-400">
                  Generated {formatClockTime(briefing.generatedAt, timeMode)} {timeMode.toUpperCase()}
                </span>
              </div>
              <p className="text-neutral-100 font-medium leading-relaxed">{briefing.headlineSummary}</p>
              <p className="mt-2 text-neutral-300 leading-relaxed">{briefing.answer}</p>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
              <div className="rounded border border-white/8 bg-[#090B0E] p-3">
                <h4 className="font-semibold text-[#10B981] uppercase tracking-wider text-[11px] mb-2">
                  Observed Facts (Verified Data Only)
                </h4>
                <ul className="list-disc pl-4 space-y-1 text-neutral-300">
                  {briefing.observedFacts.map((fact, idx) => (
                    <li key={`${idx}-${fact.slice(0, 24)}`}>{fact}</li>
                  ))}
                </ul>
              </div>

              <div className="rounded border border-white/8 bg-[#090B0E] p-3">
                <h4 className="font-semibold text-[#E8C968] uppercase tracking-wider text-[11px] mb-2">
                  Technical Interpretations
                </h4>
                <ul className="list-disc pl-4 space-y-1 text-neutral-300">
                  {briefing.technicalInterpretations.map((interp, idx) => (
                    <li key={`${idx}-${interp.slice(0, 24)}`}>{interp}</li>
                  ))}
                </ul>
              </div>
            </div>

            <div>
              <h4 className="font-semibold text-neutral-300 uppercase tracking-wider text-[11px] mb-2">
                Conditional Scenarios
              </h4>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {briefing.conditionalScenarios.map((sc, idx) => (
                  <div
                    key={`${idx}-${sc.condition.slice(0, 24)}`}
                    className="rounded border border-white/8 bg-[#090B0E] p-3 space-y-1"
                  >
                    <div className="font-semibold text-[#E8C968]">{sc.bias}</div>
                    <div className="text-neutral-200">{sc.condition}</div>
                    <div className="text-[11px] text-[#FCA5A5]">Invalidation: {sc.invalidation}</div>
                  </div>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-[11px]">
              <div className="rounded border border-white/8 bg-[#090B0E] p-3">
                <div className="font-semibold text-neutral-300 mb-1">Macro &amp; News Context</div>
                <p className="text-neutral-400 leading-relaxed">{briefing.newsAndMacroContext}</p>
              </div>
              <div className="rounded border border-white/8 bg-[#090B0E] p-3">
                <div className="font-semibold text-neutral-300 mb-1">Unavailable Data Disclosure</div>
                <p className="text-neutral-400 leading-relaxed">{briefing.unavailableDataNotice}</p>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Bottom Grid: Live Gold News + Economic Calendar & Blackout Config */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* Live News Feed */}
        <section className="xl:col-span-7 rounded-lg border gold-hairline bg-[#0D0F14] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-white/6">
            <div className="flex items-center gap-2">
              <Newspaper className="h-4 w-4 text-[#D4AF37]" aria-hidden="true" />
              <h3 className="font-display text-sm font-semibold text-neutral-100">
                Live Gold &amp; Macro News ({filteredArticles.length})
              </h3>
            </div>

            <div className="flex items-center gap-1 text-[11px]">
              {(['ALL', 'GOLD_DIRECT', 'FED_MACRO'] as const).map((rel) => (
                <button
                  key={rel}
                  type="button"
                  onClick={() => setRelevanceFilter(rel)}
                  className={`px-2 py-1 rounded border cursor-pointer ${
                    relevanceFilter === rel
                      ? 'gold-active-tab'
                      : 'border-white/10 text-neutral-400 hover:text-neutral-200'
                  }`}
                >
                  {rel === 'ALL' ? 'All' : rel === 'GOLD_DIRECT' ? 'Gold Direct' : 'Fed & Macro'}
                </button>
              ))}
            </div>
          </div>

          {newsError && (
            <div className="text-xs text-[#FCA5A5]">{newsError}</div>
          )}

          <div className="divide-y divide-white/6 max-h-[520px] overflow-y-auto pr-1">
            {filteredArticles.length === 0 ? (
              <div className="py-10 text-center text-xs text-neutral-500">
                {newsLoading ? 'Fetching documented news feeds...' : 'No matching articles available.'}
              </div>
            ) : (
              filteredArticles.map((art) => (
                <article key={art.id} className="py-3 space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <span className="font-medium text-[#E8C968]">
                      {art.publisher} · {art.relevance.replace('_', ' ')}
                    </span>
                    <span className="font-tabular text-neutral-400">
                      {formatClockTime(art.publishedAt, timeMode)} {timeMode.toUpperCase()}
                    </span>
                  </div>
                  <a
                    href={art.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="group inline-flex items-start gap-1.5 text-xs font-semibold text-neutral-100 hover:text-[#F5E096]"
                  >
                    <span>{art.title}</span>
                    <ExternalLink className="h-3 w-3 shrink-0 mt-0.5 opacity-60 group-hover:opacity-100" aria-hidden="true" />
                  </a>
                  {art.summary && (
                    <p className="text-[11px] text-neutral-400 line-clamp-2 leading-relaxed">
                      {art.summary}
                    </p>
                  )}
                </article>
              ))
            )}
          </div>
        </section>

        {/* Economic Calendar & Blackout Rules */}
        <section className="xl:col-span-5 rounded-lg border gold-hairline bg-[#0D0F14] p-4 space-y-3">
          <div className="flex items-center gap-2 pb-2.5 border-b border-white/6">
            <Calendar className="h-4 w-4 text-[#D4AF37]" aria-hidden="true" />
            <h3 className="font-display text-sm font-semibold text-neutral-100">
              USD Economic Calendar &amp; Blackout Filter
            </h3>
          </div>

          <form
            onSubmit={(e) => void handleSaveBlackout(e)}
            className="rounded border border-white/8 bg-[#090B0E] p-3 space-y-2.5 text-xs"
          >
            <div className="flex items-center justify-between">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={blackoutForm.enabled}
                  onChange={(e) =>
                    setBlackoutForm((b) => ({ ...b, enabled: e.target.checked }))
                  }
                  className="h-4 w-4 accent-[#D4AF37]"
                />
                <span className="font-semibold text-neutral-200">
                  Block Signals Around High-Impact Releases
                </span>
              </label>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <label className="space-y-1">
                <span className="block text-[10px] text-neutral-400">Pre (min)</span>
                <input
                  type="number"
                  min={0}
                  max={180}
                  value={blackoutForm.preEventMinutes}
                  onChange={(e) =>
                    setBlackoutForm((b) => ({ ...b, preEventMinutes: Number(e.target.value) }))
                  }
                  className="w-full rounded border border-white/12 bg-[#0D0F14] px-2 py-1 font-tabular text-neutral-100"
                />
              </label>
              <label className="space-y-1">
                <span className="block text-[10px] text-neutral-400">Post (min)</span>
                <input
                  type="number"
                  min={0}
                  max={180}
                  value={blackoutForm.postEventMinutes}
                  onChange={(e) =>
                    setBlackoutForm((b) => ({ ...b, postEventMinutes: Number(e.target.value) }))
                  }
                  className="w-full rounded border border-white/12 bg-[#0D0F14] px-2 py-1 font-tabular text-neutral-100"
                />
              </label>
              <label className="space-y-1">
                <span className="block text-[10px] text-neutral-400">Min Impact</span>
                <select
                  value={blackoutForm.minimumImportance}
                  onChange={(e) =>
                    setBlackoutForm((b) => ({
                      ...b,
                      minimumImportance: e.target.value as 'high' | 'medium',
                    }))
                  }
                  className="w-full rounded border border-white/12 bg-[#0D0F14] px-2 py-1 text-neutral-100"
                >
                  <option value="high">HIGH only</option>
                  <option value="medium">MED &amp; HIGH</option>
                </select>
              </label>
            </div>

            <div className="flex items-center justify-between gap-2 pt-1">
              <span className="text-[11px] text-[#10B981]">{blackoutMessage ?? ''}</span>
              <button
                type="submit"
                disabled={savingBlackout}
                className="px-3 py-1.5 rounded border border-[#D4AF37]/45 bg-[#D4AF37]/12 text-[#F5E096] text-[11px] font-semibold hover:bg-[#D4AF37]/20 cursor-pointer"
              >
                {savingBlackout ? 'Saving...' : 'Save Blackout Rule'}
              </button>
            </div>
          </form>

          {newsData && !newsData.calendarAvailable && (
            <div className="text-xs text-[#FCA5A5]">
              Calendar unavailable: {newsData.calendarError ?? 'BiQuote calendar feed error'}
            </div>
          )}

          <div className="divide-y divide-white/6 max-h-[380px] overflow-y-auto pr-1 text-xs">
            {(newsData?.calendarEvents ?? []).length === 0 ? (
              <div className="py-8 text-center text-neutral-500">
                No scheduled USD economic releases in the BiQuote calendar window.
              </div>
            ) : (
              (newsData?.calendarEvents ?? []).map((ev) => (
                <div key={ev.id} className="py-2.5 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`font-tabular text-[11px] font-semibold uppercase ${
                        ev.importance === 'high'
                          ? 'text-[#EF4444]'
                          : ev.importance === 'medium'
                            ? 'text-[#E8C968]'
                            : 'text-neutral-400'
                      }`}
                    >
                      {ev.currency} · {ev.importance}
                    </span>
                    <span className="font-tabular text-[11px] text-neutral-400">
                      {formatClockTime(ev.time, timeMode)} ({ev.timeMode})
                    </span>
                  </div>

                  <div className="flex items-start justify-between gap-2">
                    <span className="font-medium text-neutral-100">{ev.name}</span>
                    {ev.sourceUrl && (
                      <a
                        href={ev.sourceUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[11px] text-[#E8C968] hover:underline flex items-center gap-0.5 shrink-0"
                      >
                        <span>Source</span>
                        <ExternalLink className="h-3 w-3" aria-hidden="true" />
                      </a>
                    )}
                  </div>

                  <div className="font-tabular text-[11px] text-neutral-400 flex flex-wrap gap-3">
                    <span>
                      Actual:{' '}
                      <strong className="text-neutral-200">
                        {ev.actual !== null ? `${ev.actual}${ev.unit}` : '—'}
                      </strong>
                    </span>
                    <span>
                      Forecast:{' '}
                      <strong className="text-neutral-200">
                        {ev.forecast !== null ? `${ev.forecast}${ev.unit}` : '—'}
                      </strong>
                    </span>
                    <span>
                      Prev:{' '}
                      <strong className="text-neutral-200">
                        {ev.previous !== null ? `${ev.previous}${ev.unit}` : '—'}
                      </strong>
                    </span>
                  </div>
                </div>
              ))
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
