import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  RefreshCw,
  ShieldAlert,
  Sliders,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import type { ConnectionHealth, NormalizedTick, TimeframeKey } from '../shared/marketTypes';
import type {
  ExecutionEngineMode,
  MobileAgentStatus,
  Mt5BridgeStatus,
  Mt5ExecutionMode,
  RiskManagementConfig,
  SignalAuditRecord,
  SignalDecision,
  SignalDecisionSnapshot,
  ThresholdProfile,
} from '../shared/signalTypes';
import type { AndroidOverlaySettings } from '../shared/multiAiTypes';
import { formatClockTime, formatGoldPrice } from '../utils/marketFormat';
import { Mt5AndOverlayPanel } from './Mt5AndOverlayPanel';

interface SignalsScannerViewProps {
  signal: SignalDecisionSnapshot | null;
  auditHistory: SignalAuditRecord[];
  riskConfig: RiskManagementConfig;
  timeframe: TimeframeKey;
  health: ConnectionHealth | null;
  tick: NormalizedTick | null;
  mt5Status: Mt5BridgeStatus | null;
  mobileAgentStatus: MobileAgentStatus | null;
  timeMode: 'local' | 'utc';
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
  onSaveRiskConfig: (partial: Partial<RiskManagementConfig>) => Promise<RiskManagementConfig>;
  onUpdateMt5Controls: (input: {
    signalAlertsEnabled?: boolean;
    autoExecutionEnabled?: boolean;
    executionMode?: Mt5ExecutionMode;
    confirmLiveAuthorization?: string;
    emergencyStop?: boolean;
  }) => Promise<Mt5BridgeStatus>;
  onCloseMt5Position: (ticketId: string) => Promise<Mt5BridgeStatus>;
  onEmergencyStop: () => Promise<Mt5BridgeStatus>;
  onResetDemo: (balanceUsd?: number) => Promise<Mt5BridgeStatus>;
  onStartTradingOnPhone: (input: {
    autoExecutePhoneOrders?: boolean;
    safetyMode?: 'DEMO' | 'LIVE_AUTHORIZED';
    confirmLivePhrase?: string;
  }) => Promise<MobileAgentStatus>;
  onStopPhoneAgent: (reason?: string) => Promise<MobileAgentStatus>;
  onSetExecutionMode: (mode: ExecutionEngineMode) => Promise<MobileAgentStatus>;
  onClearMobileEmergencyStop: () => Promise<MobileAgentStatus>;
  onResetDemoChecklist: () => Promise<MobileAgentStatus>;
  onReconcileUncertainOrder: (input: {
    uncertainId: string;
    resolution: 'CONFIRMED_FILLED' | 'CONFIRMED_NOT_PLACED';
    ticketId?: string | null;
  }) => Promise<MobileAgentStatus>;
  androidOverlaySettings?: AndroidOverlaySettings;
  onUpdateAndroidOverlaySettings?: (
    partial: Partial<AndroidOverlaySettings>
  ) => Promise<AndroidOverlaySettings>;
}

const TIMEFRAMES: TimeframeKey[] = ['M1', 'M5', 'M15', 'M30', 'H1', 'H4', 'D1'];

function decisionTextColor(decision: SignalDecision): string {
  switch (decision) {
    case 'BUY':
      return 'text-[#10B981]';
    case 'SELL':
      return 'text-[#EF4444]';
    case 'WAIT':
      return 'text-[#E8C968]';
    case 'NO TRADE':
      return 'text-neutral-300';
  }
}

function decisionPanelBorder(decision: SignalDecision): string {
  switch (decision) {
    case 'BUY':
      return 'border-[#10B981]/50 bg-[#10B981]/8';
    case 'SELL':
      return 'border-[#EF4444]/50 bg-[#EF4444]/8';
    case 'WAIT':
      return 'border-[#D4AF37]/45 bg-[#D4AF37]/8';
    case 'NO TRADE':
      return 'border-white/15 bg-white/[0.03]';
  }
}

function outcomeColor(outcome: SignalAuditRecord['outcome']): string {
  if (outcome === 'TP1_HIT' || outcome === 'TP2_HIT' || outcome === 'TP3_HIT') {
    return 'text-[#10B981]';
  }
  if (outcome === 'SL_HIT') return 'text-[#EF4444]';
  if (outcome === 'OPEN') return 'text-[#E8C968]';
  return 'text-neutral-400';
}

export function SignalsScannerView({
  signal,
  auditHistory,
  riskConfig,
  timeframe,
  health,
  tick,
  mt5Status,
  mobileAgentStatus,
  timeMode,
  loading,
  error,
  onRefresh,
  onSaveRiskConfig,
  onUpdateMt5Controls,
  onCloseMt5Position,
  onEmergencyStop,
  onResetDemo,
  onStartTradingOnPhone,
  onStopPhoneAgent,
  onSetExecutionMode,
  onClearMobileEmergencyStop,
  onResetDemoChecklist,
  onReconcileUncertainOrder,
  androidOverlaySettings,
  onUpdateAndroidOverlaySettings,
}: SignalsScannerViewProps) {
  const [formState, setFormState] = useState<RiskManagementConfig>(riskConfig);
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    setFormState(riskConfig);
  }, [riskConfig]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSaveMessage(null);
    setSaveError(null);
    try {
      await onSaveRiskConfig(formState);
      setSaveMessage('Risk & adaptive threshold policy saved and re-evaluated.');
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Failed to save risk configuration');
    } finally {
      setSaving(false);
    }
  };

  const mp = signal?.marketPower;
  const thresholdPct = mp ? Math.min(100, Math.max(0, (mp.adaptiveThreshold / 10) * 100)) : 65;
  const scorePct = mp ? Math.min(100, Math.max(0, (mp.confluenceScore / 10) * 100)) : 0;

  return (
    <div className="space-y-4">
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/8 pb-3">
        <div>
          <h2 className="font-display text-base sm:text-lg font-bold text-neutral-100">
            Adaptive Market Power &amp; M1 Entry Intelligence ({timeframe})
          </h2>
          <p className="text-xs text-neutral-400">
            Correlation-deduplicated confluence scoring, strict safety gates &amp; non-repainting XAUUSD audit ledger
          </p>
        </div>

        <button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          className="px-3 py-2 min-h-[38px] rounded border border-[#D4AF37]/45 bg-[#D4AF37]/12 text-[#F5E096] text-xs font-semibold hover:bg-[#D4AF37]/20 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          <span>{loading ? 'Evaluating...' : 'Re-evaluate Now'}</span>
        </button>
      </div>

      {error && (
        <div className="rounded-lg border border-[#EF4444]/40 bg-[#EF4444]/10 p-3 flex items-center gap-2 text-xs text-[#FCA5A5]">
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {/* Top Grid: Market Power + Execution Decision Card */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* Left: Market Power & 6-Family Evidence Breakdown */}
        <section className="xl:col-span-7 rounded-lg border gold-hairline bg-[#0D0F14] p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-white/6">
            <div className="flex items-center gap-2">
              <Activity className="h-4 w-4 text-[#D4AF37]" aria-hidden="true" />
              <h3 className="font-display text-sm font-semibold text-neutral-100">
                Market Power &amp; Confluence Engine
              </h3>
            </div>
            {mp && (
              <span className="font-tabular text-xs font-semibold text-[#E8C968]">
                Regime: {mp.regime.replaceAll('_', ' ')}
              </span>
            )}
          </div>

          {mp ? (
            <>
              {/* Dual Power Bar */}
              <div className="space-y-2">
                <div className="flex items-end justify-between gap-4">
                  <div>
                    <div className="text-[11px] text-neutral-400 uppercase tracking-wider">BUY Power</div>
                    <div className="font-tabular text-2xl font-bold text-[#10B981]">
                      {mp.buyPowerPct.toFixed(1)}%
                    </div>
                  </div>
                  <div className="text-center">
                    <div className="text-[11px] text-neutral-400">Net Edge</div>
                    <div
                      className={`font-tabular text-xs font-semibold ${
                        mp.advantageLabel === 'BUY ADVANTAGE'
                          ? 'text-[#10B981]'
                          : mp.advantageLabel === 'SELL ADVANTAGE'
                            ? 'text-[#EF4444]'
                            : 'text-neutral-300'
                      }`}
                    >
                      {mp.advantageLabel} ({mp.netAdvantagePct.toFixed(1)}%)
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-[11px] text-neutral-400 uppercase tracking-wider">SELL Power</div>
                    <div className="font-tabular text-2xl font-bold text-[#EF4444]">
                      {mp.sellPowerPct.toFixed(1)}%
                    </div>
                  </div>
                </div>

                <div className="h-3 w-full rounded bg-[#181C24] overflow-hidden flex border border-white/8">
                  <div
                    className="h-full bg-[#10B981] transition-all duration-200"
                    style={{ width: `${mp.buyPowerPct}%` }}
                  />
                  <div
                    className="h-full bg-[#EF4444] transition-all duration-200"
                    style={{ width: `${mp.sellPowerPct}%` }}
                  />
                </div>
              </div>

              {/* Adaptive Confluence Score vs Threshold */}
              <div className="pt-2 border-t border-white/6 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="text-neutral-300 font-medium">
                    Confluence Score:{' '}
                    <span className="font-tabular font-bold text-neutral-100">
                      {mp.confluenceScore.toFixed(2)} / 10
                    </span>
                  </span>
                  <span className="font-tabular text-neutral-400">
                    Adaptive Entry Threshold:{' '}
                    <span className="text-[#E8C968] font-semibold">
                      {mp.adaptiveThreshold.toFixed(2)} / 10
                    </span>{' '}
                    ({riskConfig.thresholdProfile})
                  </span>
                </div>
                <div className="relative h-2.5 w-full rounded bg-white/8 overflow-hidden">
                  <div
                    className={`h-full transition-all duration-200 ${
                      mp.confluenceScore >= mp.adaptiveThreshold ? 'bg-[#10B981]' : 'bg-[#D4AF37]'
                    }`}
                    style={{ width: `${scorePct}%` }}
                  />
                  <div
                    className="absolute top-0 bottom-0 w-0.5 bg-white"
                    style={{ left: `${thresholdPct}%` }}
                    title={`Adaptive Threshold: ${mp.adaptiveThreshold.toFixed(2)}`}
                  />
                </div>
              </div>

              {/* 6-Family Weighted Evidence Table */}
              <div className="pt-2 border-t border-white/6">
                <div className="text-[11px] font-medium text-neutral-400 mb-2">
                  Correlation-Deduplicated Evidence Families
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {mp.familyScores.map((fam) => (
                    <div
                      key={fam.family}
                      className="rounded border border-white/8 bg-[#090B0E] px-3 py-2 flex items-center justify-between gap-2 text-xs"
                    >
                      <div>
                        <div className="font-medium text-neutral-200">{fam.family}</div>
                        <div className="text-[11px] text-neutral-500 font-tabular">
                          Weight {(fam.weight * 100).toFixed(0)}%
                        </div>
                      </div>
                      <div className="text-right font-tabular">
                        <div
                          className={`font-semibold ${
                            fam.bias === 'BULLISH'
                              ? 'text-[#10B981]'
                              : fam.bias === 'BEARISH'
                                ? 'text-[#EF4444]'
                                : 'text-neutral-400'
                          }`}
                        >
                          {fam.bias}
                        </div>
                        <div className="text-[11px] text-neutral-400">
                          {fam.contribution > 0 ? '+' : ''}
                          {(fam.contribution * 100).toFixed(1)} pts
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* MTF Strip */}
              <div className="pt-2 border-t border-white/6">
                <div className="flex items-center justify-between text-[11px] text-neutral-400 mb-2">
                  <span>Multi-Timeframe Confluence ({mp.mtfAlignedCount}/{mp.mtfTotalCount} aligned)</span>
                  <span className="font-tabular">
                    MTF Score: {mp.mtfScore > 0 ? '+' : ''}
                    {mp.mtfScore}
                  </span>
                </div>
                <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5">
                  {(signal?.mtfSummary ?? []).map((row) => (
                    <div
                      key={row.timeframe}
                      className="rounded border border-white/8 bg-[#090B0E] px-2 py-1.5 text-center text-[11px]"
                    >
                      <div className="font-tabular font-semibold text-neutral-200">{row.timeframe}</div>
                      <div
                        className={`font-tabular font-semibold mt-0.5 ${
                          row.consensusBias === 'BULLISH'
                            ? 'text-[#10B981]'
                            : row.consensusBias === 'BEARISH'
                              ? 'text-[#EF4444]'
                              : 'text-neutral-400'
                        }`}
                      >
                        {row.consensusBias}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </>
          ) : (
            <div className="py-12 text-center text-xs text-neutral-400">
              Waiting for live BiQuote M1 candles &amp; indicator telemetry...
            </div>
          )}
        </section>

        {/* Right: Current Decision Ticket & Safety Gates */}
        <section className="xl:col-span-5 rounded-lg border gold-hairline bg-[#0D0F14] p-4 space-y-4">
          <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-white/6">
            <h3 className="font-display text-sm font-semibold text-neutral-100">
              Entry Decision Ticket
            </h3>
            {signal && (
              <span className="font-tabular text-[11px] text-neutral-400">
                ID: {signal.id}
              </span>
            )}
          </div>

          {signal ? (
            <>
              <div className={`rounded-lg border p-3.5 ${decisionPanelBorder(signal.decision)}`}>
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-[11px] text-neutral-400 uppercase tracking-wider">
                      Verified Decision ({signal.timeframe})
                    </div>
                    <div className={`font-display text-2xl font-bold ${decisionTextColor(signal.decision)}`}>
                      {signal.decision}
                    </div>
                  </div>
                  <div className="text-right font-tabular text-xs text-neutral-300">
                    <div>{formatClockTime(signal.timestamp, timeMode)} {timeMode.toUpperCase()}</div>
                    <div className="text-[11px] text-neutral-400">
                      Spread: {signal.spreadUsd !== null ? `$${signal.spreadUsd.toFixed(2)}` : '—'} ·{' '}
                      Age: {signal.quoteAgeMs !== null ? `${(signal.quoteAgeMs / 1000).toFixed(1)}s` : '—'}
                    </div>
                  </div>
                </div>
              </div>

              {/* Execution Plan Levels (only shown cleanly for BUY/SELL or marked N/A) */}
              {signal.entryPrice !== null ? (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 font-tabular text-xs">
                  <div className="rounded border border-[#D4AF37]/35 bg-[#D4AF37]/8 p-2.5">
                    <div className="text-[10px] text-neutral-400">
                      Entry ({signal.decision === 'BUY' ? 'Ask' : 'Bid'})
                    </div>
                    <div className="text-sm font-bold text-[#F5E096]">
                      {formatGoldPrice(signal.entryPrice)}
                    </div>
                  </div>
                  <div className="rounded border border-[#EF4444]/35 bg-[#EF4444]/8 p-2.5">
                    <div className="text-[10px] text-neutral-400">Stop Loss</div>
                    <div className="text-sm font-bold text-[#FCA5A5]">
                      {formatGoldPrice(signal.stopLoss)}
                    </div>
                  </div>
                  <div className="rounded border border-[#10B981]/35 bg-[#10B981]/8 p-2.5">
                    <div className="text-[10px] text-neutral-400">
                      TP1 ({signal.riskRewardTp1 ? `${signal.riskRewardTp1}:1` : '—'})
                    </div>
                    <div className="text-sm font-bold text-[#6EE7B7]">
                      {formatGoldPrice(signal.tp1)}
                    </div>
                  </div>
                  <div className="rounded border border-white/10 bg-[#090B0E] p-2.5">
                    <div className="text-[10px] text-neutral-400">
                      TP2 ({signal.riskRewardTp2 ? `${signal.riskRewardTp2}:1` : '—'})
                    </div>
                    <div className="text-sm font-semibold text-[#10B981]">
                      {formatGoldPrice(signal.tp2)}
                    </div>
                  </div>
                  <div className="rounded border border-white/10 bg-[#090B0E] p-2.5">
                    <div className="text-[10px] text-neutral-400">
                      TP3 ({signal.riskRewardTp3 ? `${signal.riskRewardTp3}:1` : '—'})
                    </div>
                    <div className="text-sm font-semibold text-[#34D399]">
                      {formatGoldPrice(signal.tp3)}
                    </div>
                  </div>
                  <div className="rounded border border-white/10 bg-[#090B0E] p-2.5">
                    <div className="text-[10px] text-neutral-400">100 oz Lot Sizing</div>
                    <div className="text-sm font-semibold text-neutral-100">
                      {signal.recommendedLots?.toFixed(2)} lots (${signal.riskUsd?.toFixed(0)} risk)
                    </div>
                  </div>
                </div>
              ) : (
                <div className="rounded border border-white/8 bg-[#090B0E] px-3 py-2.5 text-xs text-neutral-400">
                  No active order levels — safety gates or adaptive threshold not satisfied. Wait for qualified confirmation.
                </div>
              )}

              {/* Safety Gates & News Blackout */}
              {signal.blockedReasons.length > 0 && (
                <div className="rounded border border-[#EF4444]/35 bg-[#EF4444]/8 p-3 space-y-1.5">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-[#FCA5A5]">
                    <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>Blocking Gates Triggered</span>
                  </div>
                  <ul className="list-disc pl-4 space-y-1 text-xs text-[#FCA5A5]/90">
                    {signal.blockedReasons.map((reason) => (
                      <li key={reason}>{reason}</li>
                    ))}
                  </ul>
                </div>
              )}

              {signal.blackoutStatus.nextUpcomingEvent && !signal.blackoutStatus.active && (
                <div className="rounded border border-white/8 bg-[#090B0E] px-3 py-2 flex items-center justify-between gap-2 text-xs">
                  <span className="flex items-center gap-1.5 text-neutral-400">
                    <Clock className="h-3.5 w-3.5 text-[#D4AF37]" aria-hidden="true" />
                    <span>Next USD Release: {signal.blackoutStatus.nextUpcomingEvent.name}</span>
                  </span>
                  <span className="font-tabular text-neutral-200">
                    in {signal.blackoutStatus.minutesToNextEvent}m
                  </span>
                </div>
              )}

              {/* Entry Rationale & Invalidation */}
              <div className="space-y-2 text-xs">
                <div>
                  <div className="text-[11px] font-medium text-neutral-400 mb-1">
                    Observed Evidence Rationale
                  </div>
                  <ul className="space-y-1 text-neutral-300">
                    {signal.rationale.map((line) => (
                      <li key={line} className="flex items-start gap-1.5">
                        <CheckCircle2 className="h-3.5 w-3.5 text-[#D4AF37] shrink-0 mt-0.5" aria-hidden="true" />
                        <span>{line}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="pt-2 border-t border-white/6">
                  <div className="text-[11px] font-medium text-neutral-400">Invalidation Condition</div>
                  <p className="mt-0.5 text-neutral-200">{signal.invalidationCondition}</p>
                </div>
              </div>
            </>
          ) : (
            <div className="py-12 text-center text-xs text-neutral-400">
              {health?.status === 'LIVE' ? 'Evaluating live market snapshot...' : 'Waiting for verified market feed...'}
            </div>
          )}
        </section>
      </div>

      {/* Custom Risk & Adaptive Threshold Configuration */}
      <section className="rounded-lg border gold-hairline bg-[#0D0F14] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-white/6">
          <div className="flex items-center gap-2">
            <Sliders className="h-4 w-4 text-[#D4AF37]" aria-hidden="true" />
            <h3 className="font-display text-sm font-semibold text-neutral-100">
              Custom Risk Management &amp; Adaptive Threshold Settings (XAUUSD 100 oz/lot)
            </h3>
          </div>
          <span className="text-[11px] text-neutral-500">
            Persists to local server audit store
          </span>
        </div>

        <form onSubmit={(e) => void handleSave(e)} className="mt-3 space-y-3">
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs">
            <label className="space-y-1">
              <span className="block text-[11px] text-neutral-400">Balance (USD)</span>
              <input
                type="number"
                min={100}
                step={100}
                value={formState.accountBalanceUsd}
                onChange={(e) =>
                  setFormState((s) => ({ ...s, accountBalanceUsd: Number(e.target.value) }))
                }
                className="w-full rounded border border-white/12 bg-[#090B0E] px-2.5 py-1.5 font-tabular text-neutral-100"
              />
            </label>

            <label className="space-y-1">
              <span className="block text-[11px] text-neutral-400">Risk / Trade (%)</span>
              <input
                type="number"
                min={0.1}
                max={10}
                step={0.1}
                value={formState.riskPerTradePct}
                onChange={(e) =>
                  setFormState((s) => ({ ...s, riskPerTradePct: Number(e.target.value) }))
                }
                className="w-full rounded border border-white/12 bg-[#090B0E] px-2.5 py-1.5 font-tabular text-neutral-100"
              />
            </label>

            <label className="space-y-1">
              <span className="block text-[11px] text-neutral-400">Max Daily Loss (%)</span>
              <input
                type="number"
                min={0.5}
                max={25}
                step={0.5}
                value={formState.maxDailyLossPct}
                onChange={(e) =>
                  setFormState((s) => ({ ...s, maxDailyLossPct: Number(e.target.value) }))
                }
                className="w-full rounded border border-white/12 bg-[#090B0E] px-2.5 py-1.5 font-tabular text-neutral-100"
              />
            </label>

            <label className="space-y-1">
              <span className="block text-[11px] text-neutral-400">Max Spread ($)</span>
              <input
                type="number"
                min={0.05}
                max={5}
                step={0.05}
                value={formState.maxSpreadUsd}
                onChange={(e) =>
                  setFormState((s) => ({ ...s, maxSpreadUsd: Number(e.target.value) }))
                }
                className="w-full rounded border border-white/12 bg-[#090B0E] px-2.5 py-1.5 font-tabular text-neutral-100"
              />
            </label>

            <label className="space-y-1">
              <span className="block text-[11px] text-neutral-400">ATR SL Mult</span>
              <input
                type="number"
                min={0.5}
                max={5}
                step={0.1}
                value={formState.atrSlMultiplier}
                onChange={(e) =>
                  setFormState((s) => ({ ...s, atrSlMultiplier: Number(e.target.value) }))
                }
                className="w-full rounded border border-white/12 bg-[#090B0E] px-2.5 py-1.5 font-tabular text-neutral-100"
              />
            </label>

            <label className="space-y-1">
              <span className="block text-[11px] text-neutral-400">Threshold Profile</span>
              <select
                value={formState.thresholdProfile}
                onChange={(e) =>
                  setFormState((s) => ({
                    ...s,
                    thresholdProfile: e.target.value as ThresholdProfile,
                  }))
                }
                className="w-full rounded border border-white/12 bg-[#090B0E] px-2 py-1.5 text-neutral-100"
              >
                <option value="CONSERVATIVE">CONSERVATIVE</option>
                <option value="ADAPTIVE">ADAPTIVE</option>
                <option value="SCALP_AGGRESSIVE">SCALP_AGGRESSIVE</option>
              </select>
            </label>

            <label className="space-y-1">
              <span className="block text-[11px] text-neutral-400">TP1 R-Multiple</span>
              <input
                type="number"
                min={0.5}
                max={5}
                step={0.1}
                value={formState.tp1R}
                onChange={(e) => setFormState((s) => ({ ...s, tp1R: Number(e.target.value) }))}
                className="w-full rounded border border-white/12 bg-[#090B0E] px-2.5 py-1.5 font-tabular text-neutral-100"
              />
            </label>

            <label className="space-y-1">
              <span className="block text-[11px] text-neutral-400">TP2 R-Multiple</span>
              <input
                type="number"
                min={1}
                max={10}
                step={0.1}
                value={formState.tp2R}
                onChange={(e) => setFormState((s) => ({ ...s, tp2R: Number(e.target.value) }))}
                className="w-full rounded border border-white/12 bg-[#090B0E] px-2.5 py-1.5 font-tabular text-neutral-100"
              />
            </label>

            <label className="space-y-1">
              <span className="block text-[11px] text-neutral-400">TP3 R-Multiple</span>
              <input
                type="number"
                min={1.5}
                max={15}
                step={0.1}
                value={formState.tp3R}
                onChange={(e) => setFormState((s) => ({ ...s, tp3R: Number(e.target.value) }))}
                className="w-full rounded border border-white/12 bg-[#090B0E] px-2.5 py-1.5 font-tabular text-neutral-100"
              />
            </label>

            <label className="space-y-1">
              <span className="block text-[11px] text-neutral-400">Max Spread / ATR</span>
              <input
                type="number"
                min={0.1}
                max={1.5}
                step={0.05}
                value={formState.maxSpreadAtrRatio}
                onChange={(e) =>
                  setFormState((s) => ({ ...s, maxSpreadAtrRatio: Number(e.target.value) }))
                }
                className="w-full rounded border border-white/12 bg-[#090B0E] px-2.5 py-1.5 font-tabular text-neutral-100"
              />
            </label>

            <label className="space-y-1">
              <span className="block text-[11px] text-neutral-400">Min Target (Pips)</span>
              <input
                type="number"
                min={10}
                max={200}
                step={5}
                value={formState.minTargetPips}
                onChange={(e) =>
                  setFormState((s) => ({ ...s, minTargetPips: Number(e.target.value) }))
                }
                className="w-full rounded border border-white/12 bg-[#090B0E] px-2.5 py-1.5 font-tabular text-neutral-100"
              />
            </label>

            <label className="space-y-1">
              <span className="block text-[11px] text-neutral-400">Max Open Trades</span>
              <input
                type="number"
                min={1}
                max={10}
                step={1}
                value={formState.maxOpenPositions}
                onChange={(e) =>
                  setFormState((s) => ({ ...s, maxOpenPositions: Number(e.target.value) }))
                }
                className="w-full rounded border border-white/12 bg-[#090B0E] px-2.5 py-1.5 font-tabular text-neutral-100"
              />
            </label>

            <label className="space-y-1">
              <span className="block text-[11px] text-neutral-400">Max Slippage ($)</span>
              <input
                type="number"
                min={0.05}
                max={3}
                step={0.05}
                value={formState.maxSlippageUsd}
                onChange={(e) =>
                  setFormState((s) => ({ ...s, maxSlippageUsd: Number(e.target.value) }))
                }
                className="w-full rounded border border-white/12 bg-[#090B0E] px-2.5 py-1.5 font-tabular text-neutral-100"
              />
            </label>

            <label className="space-y-1">
              <span className="block text-[11px] text-neutral-400">Signal TTL (sec)</span>
              <input
                type="number"
                min={15}
                max={600}
                step={15}
                value={formState.signalExpirySeconds}
                onChange={(e) =>
                  setFormState((s) => ({ ...s, signalExpirySeconds: Number(e.target.value) }))
                }
                className="w-full rounded border border-white/12 bg-[#090B0E] px-2.5 py-1.5 font-tabular text-neutral-100"
              />
            </label>

            <label className="col-span-2 flex items-center gap-2 pt-4 cursor-pointer">
              <input
                type="checkbox"
                checked={formState.requireCandleClose}
                onChange={(e) =>
                  setFormState((s) => ({ ...s, requireCandleClose: e.target.checked }))
                }
                className="h-4 w-4 accent-[#D4AF37]"
              />
              <span className="text-xs text-neutral-200">
                Require Closed Candle Confirmation (anti-repaint)
              </span>
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            <div className="text-xs">
              {saveMessage && <span className="text-[#10B981]">{saveMessage}</span>}
              {saveError && <span className="text-[#EF4444]">{saveError}</span>}
            </div>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 min-h-[38px] rounded border border-[#D4AF37]/50 bg-[#D4AF37]/15 text-[#F5E096] text-xs font-semibold hover:bg-[#D4AF37]/25 cursor-pointer disabled:opacity-50"
            >
              {saving ? 'Applying...' : 'Apply Risk & Threshold Config'}
            </button>
          </div>
        </form>
      </section>

      {/* Non-Repainting Auditable Signal History Table */}
      <section className="rounded-lg border gold-hairline bg-[#0D0F14] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-white/6">
          <div>
            <h3 className="font-display text-sm font-semibold text-neutral-100">
              Non-Repainting Signal Audit History ({auditHistory.length})
            </h3>
            <p className="text-[11px] text-neutral-400">
              Once a confirmed BUY/SELL entry is emitted for a candle bar, entry levels remain locked and outcomes reconcile strictly against subsequent bars.
            </p>
          </div>
          <span className="font-tabular text-[11px] text-neutral-500">
            Supported TFs: {TIMEFRAMES.join(' · ')}
          </span>
        </div>

        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-white/10 text-[11px] text-neutral-400">
                <th className="py-2 pr-3 font-medium">Signal ID</th>
                <th className="py-2 pr-3 font-medium">Time ({timeMode.toUpperCase()})</th>
                <th className="py-2 pr-3 font-medium">TF</th>
                <th className="py-2 pr-3 font-medium">Decision</th>
                <th className="py-2 pr-3 font-medium">Entry</th>
                <th className="py-2 pr-3 font-medium">SL</th>
                <th className="py-2 pr-3 font-medium">TP1 / TP2</th>
                <th className="py-2 pr-3 font-medium">Power</th>
                <th className="py-2 pr-3 font-medium">Outcome</th>
                <th className="py-2 font-medium">P&amp;L / Gate Note</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/6 font-tabular">
              {auditHistory.length === 0 ? (
                <tr>
                  <td colSpan={10} className="py-8 text-center text-neutral-500">
                    No signal audit events recorded yet on disk for {timeframe}.
                  </td>
                </tr>
              ) : (
                auditHistory.slice(0, 40).map((rec) => (
                  <tr key={rec.id} className="hover:bg-white/[0.02]">
                    <td className="py-2 pr-3 text-neutral-400 whitespace-nowrap">{rec.id}</td>
                    <td className="py-2 pr-3 text-neutral-300 whitespace-nowrap">
                      {formatClockTime(rec.timestamp, timeMode)}
                    </td>
                    <td className="py-2 pr-3 text-neutral-300">{rec.timeframe}</td>
                    <td className={`py-2 pr-3 font-bold whitespace-nowrap ${decisionTextColor(rec.decision)}`}>
                      {rec.decision}
                    </td>
                    <td className="py-2 pr-3 text-neutral-100">
                      {rec.entryPrice !== null ? formatGoldPrice(rec.entryPrice) : '—'}
                    </td>
                    <td className="py-2 pr-3 text-[#FCA5A5]">
                      {rec.stopLoss !== null ? formatGoldPrice(rec.stopLoss) : '—'}
                    </td>
                    <td className="py-2 pr-3 text-[#6EE7B7]">
                      {rec.tp1 !== null
                        ? `${formatGoldPrice(rec.tp1)} / ${formatGoldPrice(rec.tp2)}`
                        : '—'}
                    </td>
                    <td className="py-2 pr-3 text-neutral-300 whitespace-nowrap">
                      {rec.buyPowerPct.toFixed(0)}B/{rec.sellPowerPct.toFixed(0)}S ({rec.confluenceScore.toFixed(1)})
                    </td>
                    <td className={`py-2 pr-3 font-semibold whitespace-nowrap ${outcomeColor(rec.outcome)}`}>
                      {rec.outcome}
                    </td>
                    <td className="py-2 text-neutral-400 max-w-[260px] truncate" title={rec.blockedReasons[0] ?? rec.invalidationCondition}>
                      {rec.realizedPnlUsd !== null
                        ? `${rec.realizedPnlUsd >= 0 ? '+' : ''}$${rec.realizedPnlUsd.toFixed(2)} (${rec.realizedR?.toFixed(2)}R)`
                        : rec.blockedReasons[0] ?? rec.invalidationCondition}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Exness MT5 Bridge & Android AI Mobile Agent */}
      <Mt5AndOverlayPanel
        mt5Status={mt5Status}
        mobileAgentStatus={mobileAgentStatus}
        tick={tick}
        signal={signal}
        timeMode={timeMode}
        onUpdateControls={onUpdateMt5Controls}
        onClosePosition={onCloseMt5Position}
        onEmergencyStop={onEmergencyStop}
        onResetDemo={onResetDemo}
        onStartTradingOnPhone={onStartTradingOnPhone}
        onStopPhoneAgent={onStopPhoneAgent}
        onSetExecutionMode={onSetExecutionMode}
        onClearMobileEmergencyStop={onClearMobileEmergencyStop}
        onResetDemoChecklist={onResetDemoChecklist}
        onReconcileUncertainOrder={onReconcileUncertainOrder}
        androidOverlaySettings={androidOverlaySettings}
        onUpdateAndroidOverlaySettings={onUpdateAndroidOverlaySettings}
      />
    </div>
  );
}
