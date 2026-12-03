import { CheckCircle2, Clock } from 'lucide-react';
import type { ConnectionHealth, NormalizedTick } from '../shared/marketTypes';
import { formatGoldPrice } from '../utils/marketFormat';
import { StatusBadge } from './StatusBadge';

export type NavSection = 'home' | 'chart' | 'analysis' | 'signals' | 'ai' | 'admin' | 'settings';

interface PhaseRoadmapViewProps {
  section: Exclude<NavSection, 'home' | 'chart' | 'settings'>;
  tick: NormalizedTick | null;
  health: ConnectionHealth | null;
  onReturnHome: () => void;
}

const SECTION_DESCRIPTIONS: Record<
  Exclude<NavSection, 'home' | 'chart' | 'settings'>,
  { title: string; targetPhase: string; summary: string; deliverables: string[] }
> = {
  analysis: {
    title: 'Technical Indicators, SMC & 200-Analysis Centre',
    targetPhase: 'Phases 3 & 4',
    summary:
      'Will calculate 35+ deterministic indicators (EMA, VWAP, Supertrend, Ichimoku, RSI, MACD, ATR, Bollinger, Choppiness), Smart Money structures (BOS, CHoCH, Order Blocks, FVG, Liquidity Sweeps), and the 200-method intelligence registry on verified M1–D1 candles.',
    deliverables: [
      'Phase 2: Multi-timeframe candle validation & missing-bar reconciliation',
      'Phase 3: 35+ indicators with visibility controls & conflict analysis',
      'Phase 4: Modular 200-analysis registry + SMC chart overlays',
    ],
  },
  signals: {
    title: 'Adaptive Entry Scanner & Market Power',
    targetPhase: 'Phase 5',
    summary:
      'Will evaluate BUY / SELL / WAIT / NO TRADE setups using bid/ask-aware execution pricing, adaptive 0–10 confluence scoring, and strict freshness gating.',
    deliverables: [
      'Phase 5: Normalized BUY vs SELL Market Power scoring engine',
      'Phase 5: Bid/Ask-aware M1 entry, SL, TP1/TP2/TP3, and R:R validation',
      'Phase 5: Non-repainting candle signal annotations & invalidation tracking',
    ],
  },
  ai: {
    title: 'Live AI Gold Analyst & Economic News',
    targetPhase: 'Phase 6',
    summary:
      'Will pair live macro calendar and news blackout filters with server-side Gemini explanations grounded in timestamped XAUUSD snapshots.',
    deliverables: [
      'Phase 6: Economic calendar (CPI, PCE, NFP, FOMC) with configurable blackout windows',
      'Phase 6: Live Gold news & macro driver monitoring (DXY, Treasury yields)',
      'Phase 6: Persistent AI Gold Analyst grounded strictly in observed data timestamps',
    ],
  },
  admin: {
    title: 'Multi-AI Intelligence & Voice Signal Engine',
    targetPhase: 'Multi-AI & Voice Upgrade',
    summary:
      'Coordinates Groq, Hugging Face, and the Quantitative Decision Engine with strict non-consensus safety gates and real-time multilingual voice signal alerts.',
    deliverables: [
      'Groq + Hugging Face OpenAI-compatible orchestration with live model catalogs',
      'Deterministic consensus gating & prompt-injection sanitized news evaluation',
      'Real-Time English/Kiswahili VoiceSignalEngine + Android background TTS service',
    ],
  },
};

const ALL_PHASES = [
  { phase: 'Phase 1', title: 'Project structure, BiQuote SignalR stream, M1 OHLC & live chart', active: true },
  { phase: 'Phase 2', title: 'Complete technical indicator engine (35+ live, MTF & overlays)', active: true },
  { phase: 'Phase 3', title: '200-method Gold analysis framework, SMC chart annotations & macro calendar', active: true },
  { phase: 'Phase 4', title: 'Multi-timeframe data gap reconciliation, W1/MN bars & secondary cross-check feed', active: false },
  { phase: 'Phase 5', title: 'Market Power scoring & Adaptive Entry Decision Engine', active: false },
  { phase: 'Phase 6', title: 'News blackout filtering & Gemini AI Gold Analyst', active: false },
  { phase: 'Phase 7', title: 'Risk management, Exness MT5 DEMO/EA bridge & Mobile Agent control', active: true },
  { phase: 'Phase 8', title: 'Multi-AI Orchestration (Groq + Hugging Face) & Voice Signal Engine', active: true },
  { phase: 'Phase 9', title: 'Production deployment & Android native background service', active: true },
];

export function PhaseRoadmapView({
  section,
  tick,
  health,
  onReturnHome,
}: PhaseRoadmapViewProps) {
  const info = SECTION_DESCRIPTIONS[section];

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
      <section className="lg:col-span-2 rounded-lg border gold-hairline bg-[#0D0F14] p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-white/8">
          <div>
            <span className="text-xs font-semibold text-[#E8C968]">{info.targetPhase} · Scheduled</span>
            <h2 className="mt-1 font-display text-lg font-bold text-neutral-100">{info.title}</h2>
          </div>
          {health && <StatusBadge status={health.status} quoteAgeMs={health.quoteAgeMs} />}
        </div>

        <p className="mt-4 text-sm text-neutral-300 leading-relaxed max-w-2xl">{info.summary}</p>

        <div className="mt-5">
          <h3 className="text-xs font-semibold text-neutral-400 uppercase tracking-wider mb-2.5">
            Planned Module Scope
          </h3>
          <ul className="divide-y divide-white/6 border-t border-b border-white/6">
            {info.deliverables.map((item) => (
              <li key={item} className="py-2.5 flex items-start gap-2.5 text-xs text-neutral-200">
                <Clock className="h-4 w-4 text-[#D4AF37] shrink-0 mt-0.5" aria-hidden="true" />
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </div>

        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 pt-2">
          <div className="text-xs text-neutral-400">
            Live Phase 1 Spot Feed:{' '}
            <span className="font-tabular text-neutral-100 font-semibold">
              XAUUSD {formatGoldPrice(tick?.mid)}
            </span>
          </div>
          <button
            type="button"
            onClick={onReturnHome}
            className="px-4 py-2 min-h-[40px] rounded border border-[#D4AF37]/50 bg-[#D4AF37]/15 text-[#F5E096] text-xs font-semibold hover:bg-[#D4AF37]/25 transition-colors cursor-pointer"
          >
            Return to Live Dashboard
          </button>
        </div>
      </section>

      <section className="rounded-lg border gold-hairline bg-[#0D0F14] p-5">
        <h3 className="font-display text-sm font-semibold text-neutral-100 pb-3 border-b border-white/8">
          Progressive Build Sequence
        </h3>
        <ol className="divide-y divide-white/6 mt-1">
          {ALL_PHASES.map((p) => (
            <li key={p.phase} className="py-2.5 flex items-start gap-2.5 text-xs">
              {p.active ? (
                <CheckCircle2 className="h-4 w-4 text-[#10B981] shrink-0 mt-0.5" aria-hidden="true" />
              ) : (
                <Clock className="h-4 w-4 text-neutral-600 shrink-0 mt-0.5" aria-hidden="true" />
              )}
              <div>
                <div className={p.active ? 'font-semibold text-[#10B981]' : 'font-medium text-neutral-300'}>
                  {p.phase} {p.active ? '· Active' : '· Pending'}
                </div>
                <div className="text-neutral-400 mt-0.5">{p.title}</div>
              </div>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
