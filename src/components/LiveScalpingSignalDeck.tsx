import {
  ArrowDownRight,
  ArrowUpRight,
  Bell,
  BellOff,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Layers,
  OctagonAlert,
  Play,
  ShieldCheck,
  Smartphone,
  Volume2,
  VolumeX,
  XCircle,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ConnectionHealth } from '../shared/marketTypes';
import type {
  MobileAgentStatus,
  Mt5BridgeStatus,
  Mt5ExecutionReceipt,
  RiskManagementConfig,
  SignalDecisionSnapshot,
} from '../shared/signalTypes';
import {
  playBuyConfirmTone,
  playSellConfirmTone,
  triggerAlertVibration,
  unlockAlertAudio,
} from '../utils/alertAudio';
import { formatGoldPrice } from '../utils/marketFormat';

interface LiveScalpingSignalDeckProps {
  signal: SignalDecisionSnapshot | null;
  health: ConnectionHealth | null;
  riskConfig: RiskManagementConfig;
  mt5Status: Mt5BridgeStatus | null;
  mobileAgentStatus: MobileAgentStatus | null;
  onToggleSignalAlerts: (enabled: boolean) => Promise<unknown>;
  onToggleAutoExecution: (enabled: boolean) => Promise<unknown>;
  onEmergencyStop: () => Promise<unknown>;
  onExecuteTrade: (side: 'BUY' | 'SELL') => Promise<{ receipt: Mt5ExecutionReceipt }>;
  onStartTradingOnPhone: () => Promise<unknown>;
  onOpenMt5OverlayPanel: () => void;
}

export function LiveScalpingSignalDeck({
  signal,
  health,
  riskConfig,
  mt5Status,
  mobileAgentStatus,
  onToggleSignalAlerts,
  onToggleAutoExecution,
  onEmergencyStop,
  onExecuteTrade,
  onStartTradingOnPhone,
  onOpenMt5OverlayPanel,
}: LiveScalpingSignalDeckProps) {
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [vibrationEnabled, setVibrationEnabled] = useState(true);
  const [showChecklist, setShowChecklist] = useState(false);
  const [acknowledgedAlertId, setAcknowledgedAlertId] = useState<string | null>(null);
  const [executingSide, setExecutingSide] = useState<'BUY' | 'SELL' | null>(null);
  const [actionFeedback, setActionFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [nowTickMs, setNowTickMs] = useState(() => Date.now());
  const firedInitialRef = useRef<Set<string>>(new Set());

  const alertsEnabled = mt5Status?.settings.signalAlertsEnabled ?? true;
  const autoExecEnabled = mt5Status?.settings.autoExecutionEnabled ?? false;
  const emergencyStop = mt5Status?.settings.emergencyStop ?? false;
  const executionMode = mt5Status?.settings.executionMode ?? 'DEMO';

  const buyConfirmed =
    !emergencyStop &&
    signal?.buttonState === 'CONFIRMED' &&
    signal?.decision === 'BUY';
  const sellConfirmed =
    !emergencyStop &&
    signal?.buttonState === 'CONFIRMED' &&
    signal?.decision === 'SELL';

  const expiryMs = signal?.expiresAt ? Date.parse(signal.expiresAt) : null;
  const remainingSeconds =
    expiryMs !== null && Number.isFinite(expiryMs)
      ? Math.max(0, Math.ceil((expiryMs - nowTickMs) / 1000))
      : null;

  const isConfirmedActive =
    Boolean(signal) &&
    (buyConfirmed || sellConfirmed) &&
    (remainingSeconds === null || remainingSeconds > 0);

  const isBeeping =
    isConfirmedActive &&
    alertsEnabled &&
    signal !== null &&
    acknowledgedAlertId !== signal.alertId;

  useEffect(() => {
    if (!isConfirmedActive) return;
    const timer = setInterval(() => setNowTickMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [isConfirmedActive]);

  // Fast non-duplicate beeping entry alert loop on newly confirmed BUY or SELL signal
  useEffect(() => {
    if (!isBeeping || !signal) return;
    if (signal.decision !== 'BUY' && signal.decision !== 'SELL') return;

    const side = signal.decision;
    const firePulse = () => {
      if (soundEnabled) {
        if (side === 'BUY') {
          playBuyConfirmTone();
        } else {
          playSellConfirmTone();
        }
      }
      if (vibrationEnabled) {
        triggerAlertVibration(side);
      }
    };

    if (!firedInitialRef.current.has(signal.alertId)) {
      firedInitialRef.current.add(signal.alertId);
      firePulse();
    }

    const repeatTimer = setInterval(firePulse, 1800);
    return () => clearInterval(repeatTimer);
  }, [isBeeping, signal, soundEnabled, vibrationEnabled]);

  const gatesPassed = useMemo(
    () => (signal?.qualificationChecklist ?? []).filter((g) => g.passed).length,
    [signal]
  );
  const gatesTotal = signal?.qualificationChecklist.length ?? 9;

  const buyPct = signal?.marketPower.buyPowerPct ?? 50;
  const sellPct = signal?.marketPower.sellPowerPct ?? 50;
  const qualityScore = signal?.marketPower.confluenceScore ?? 0;
  const thresholdScore = signal?.marketPower.adaptiveThreshold ?? 6.2;
  const projectedPips = signal?.projectedMovePips ?? 0;

  const buyStatusLabel = emergencyStop
    ? 'NO TRADE'
    : buyConfirmed
      ? 'CONFIRMED'
      : signal?.buttonState === 'CONFIRMED'
        ? 'WAITING'
        : (signal?.buttonState ?? (health?.status === 'LIVE' ? 'ANALYZING' : 'WAITING'));

  const sellStatusLabel = emergencyStop
    ? 'NO TRADE'
    : sellConfirmed
      ? 'CONFIRMED'
      : signal?.buttonState === 'CONFIRMED'
        ? 'WAITING'
        : (signal?.buttonState ?? (health?.status === 'LIVE' ? 'ANALYZING' : 'WAITING'));

  const handleManualAction = async (side: 'BUY' | 'SELL') => {
    await unlockAlertAudio();
    setExecutingSide(side);
    setActionFeedback(null);
    try {
      const res = await onExecuteTrade(side);
      if (signal?.alertId) {
        setAcknowledgedAlertId(signal.alertId);
      }
      setActionFeedback({
        ok: res.receipt.status !== 'REJECTED',
        text: res.receipt.message,
      });
    } catch (err) {
      setActionFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'Execution request failed',
      });
    } finally {
      setExecutingSide(null);
    }
  };

  const handleTestTone = async () => {
    await unlockAlertAudio();
    const toneOk = buyPct >= sellPct ? playBuyConfirmTone() : playSellConfirmTone();
    if (vibrationEnabled) {
      triggerAlertVibration(buyPct >= sellPct ? 'BUY' : 'SELL');
    }
    setActionFeedback({
      ok: toneOk,
      text: toneOk
        ? `Web Audio alert test played (${buyPct >= sellPct ? 'BUY' : 'SELL'} tone).`
        : 'Audio blocked by browser until page interaction.',
    });
  };

  const primaryBlockNote =
    signal?.blockedReasons[0] ??
    `Awaiting all ${gatesTotal} qualification criteria & ≥${riskConfig.minTargetPips}-pip target clearance.`;

  return (
    <section
      className="rounded-xl border gold-hairline bg-[#090B0F]/95 p-3 sm:p-4 space-y-3"
      aria-label="Live Scalping Signal Buttons and Alert Controls"
    >
      {/* Active Confirmed Alert Strip */}
      {isBeeping && signal && (
        <div
          role="alert"
          className={`rounded-lg border px-3 py-2.5 flex flex-wrap items-center justify-between gap-2 ${
            buyConfirmed
              ? 'border-[#10B981]/65 bg-[#10B981]/15 text-[#D1FAE5]'
              : 'border-[#EF4444]/65 bg-[#EF4444]/15 text-[#FEE2E2]'
          }`}
        >
          <div className="flex items-center gap-2 text-xs font-semibold">
            <Bell className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              {signal.decision} CONFIRMED ({signal.timeframe}) · Target +{projectedPips.toFixed(1)} pips ·{' '}
              {remainingSeconds !== null ? `Expires in ${remainingSeconds}s` : 'Active'}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setAcknowledgedAlertId(signal.alertId)}
            className="px-3 py-1.5 min-h-[34px] rounded border border-white/25 bg-black/40 text-xs font-semibold text-white hover:bg-black/60 cursor-pointer"
          >
            Acknowledge &amp; Silence
          </button>
        </div>
      )}

      {/* Top Execution & Safety Control Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/8 pb-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              void unlockAlertAudio();
              void onToggleSignalAlerts(!alertsEnabled);
            }}
            className={`px-2.5 py-1.5 min-h-[38px] rounded border text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors ${
              alertsEnabled
                ? 'border-[#D4AF37]/50 bg-[#D4AF37]/15 text-[#F5E096]'
                : 'border-white/12 bg-white/[0.03] text-neutral-400'
            }`}
          >
            {alertsEnabled ? <Bell className="h-3.5 w-3.5" aria-hidden="true" /> : <BellOff className="h-3.5 w-3.5" aria-hidden="true" />}
            <span>Signal Alerts {alertsEnabled ? 'ON' : 'OFF'}</span>
          </button>

          <button
            type="button"
            onClick={() => void onToggleAutoExecution(!autoExecEnabled)}
            disabled={emergencyStop}
            className={`px-2.5 py-1.5 min-h-[38px] rounded border text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors disabled:opacity-45 ${
              autoExecEnabled
                ? 'border-[#10B981]/55 bg-[#10B981]/15 text-[#6EE7B7]'
                : 'border-white/12 bg-white/[0.03] text-neutral-300 hover:border-white/25'
            }`}
          >
            <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
            <span>
              Auto Exec {autoExecEnabled ? 'ON' : 'OFF'} · {executionMode}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              void unlockAlertAudio();
              setSoundEnabled((v) => !v);
            }}
            className="px-2.5 py-1.5 min-h-[38px] rounded border border-white/12 bg-white/[0.03] text-xs text-neutral-300 hover:border-white/25 flex items-center gap-1.5 cursor-pointer"
            title="Toggle Entry Sound Alert"
          >
            {soundEnabled ? <Volume2 className="h-3.5 w-3.5 text-[#E8C968]" aria-hidden="true" /> : <VolumeX className="h-3.5 w-3.5 text-neutral-500" aria-hidden="true" />}
            <span className="hidden sm:inline">{soundEnabled ? 'Sound ON' : 'Muted'}</span>
          </button>

          <button
            type="button"
            onClick={() => setVibrationEnabled((v) => !v)}
            className={`px-2.5 py-1.5 min-h-[38px] rounded border text-xs flex items-center gap-1.5 cursor-pointer ${
              vibrationEnabled
                ? 'border-white/12 bg-white/[0.03] text-neutral-200'
                : 'border-white/10 bg-transparent text-neutral-500'
            }`}
            title="Toggle Mobile Vibration Alert"
          >
            <Smartphone className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">{vibrationEnabled ? 'Vibrate ON' : 'Vibrate OFF'}</span>
          </button>

          <button
            type="button"
            onClick={() => void handleTestTone()}
            className="px-2.5 py-1.5 min-h-[38px] rounded border border-white/12 bg-white/[0.03] text-xs text-neutral-300 hover:text-white flex items-center gap-1 cursor-pointer"
          >
            <Play className="h-3 w-3" aria-hidden="true" />
            <span>Test Beep</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={emergencyStop || Boolean(mobileAgentStatus?.emergencyStop)}
            onClick={() => {
              if (mobileAgentStatus?.agentArmed) {
                onOpenMt5OverlayPanel();
              } else {
                void onStartTradingOnPhone()
                  .then(() => onOpenMt5OverlayPanel())
                  .catch((err) =>
                    setActionFeedback({
                      ok: false,
                      text: err instanceof Error ? err.message : 'Unable to start phone agent',
                    })
                  );
              }
            }}
            className={`px-3 py-1.5 min-h-[38px] rounded border text-xs font-extrabold flex items-center gap-1.5 cursor-pointer disabled:opacity-45 ${
              mobileAgentStatus?.agentArmed
                ? 'border-[#10B981]/60 bg-[#10B981]/20 text-[#6EE7B7]'
                : 'border-[#D4AF37]/60 bg-[#D4AF37]/15 text-[#F5E096] hover:bg-[#D4AF37]/25'
            }`}
          >
            <Smartphone className="h-3.5 w-3.5" aria-hidden="true" />
            <span>
              {mobileAgentStatus?.agentArmed
                ? `PHONE AGENT ACTIVE · ${mobileAgentStatus.currentStep}`
                : 'START TRADING ON MY PHONE'}
            </span>
          </button>

          <button
            type="button"
            onClick={onOpenMt5OverlayPanel}
            className="px-2.5 py-1.5 min-h-[38px] rounded border border-white/15 bg-white/[0.03] text-xs font-medium text-neutral-200 hover:border-[#D4AF37]/40 flex items-center gap-1.5 cursor-pointer"
          >
            <Layers className="h-3.5 w-3.5" aria-hidden="true" />
            <span>MT5 &amp; Android Agent</span>
          </button>

          <button
            type="button"
            onClick={() => void onEmergencyStop()}
            className={`px-3 py-1.5 min-h-[38px] rounded border text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors ${
              emergencyStop
                ? 'border-[#EF4444] bg-[#EF4444] text-white'
                : 'border-[#EF4444]/60 bg-[#EF4444]/15 text-[#FCA5A5] hover:bg-[#EF4444]/30'
            }`}
          >
            <OctagonAlert className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{emergencyStop ? 'EMERGENCY STOPPED' : 'EMERGENCY STOP'}</span>
          </button>
        </div>
      </div>

      {/* Two Large Glassmorphism Signal Buttons: BUY NOW (Emerald) & SELL NOW (Crimson) */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
        {/* BUY NOW GLASS BUTTON */}
        <button
          type="button"
          onClick={() => void handleManualAction('BUY')}
          disabled={executingSide !== null}
          className={`group relative overflow-hidden text-left rounded-xl border p-4 sm:p-5 min-h-[148px] transition-all cursor-pointer glass-buy-card ${
            buyConfirmed
              ? 'border-[#10B981] animate-signal-bull'
              : 'border-[#10B981]/35 hover:border-[#10B981]/65'
          }`}
        >
          <div className="pointer-events-none absolute inset-0 glass-specular" aria-hidden="true" />
          <div className="relative z-10 flex flex-col justify-between h-full gap-3">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="h-10 w-10 rounded-lg border border-[#10B981]/45 bg-[#10B981]/20 flex items-center justify-center shrink-0">
                  <ArrowUpRight className="h-6 w-6 text-[#6EE7B7]" aria-hidden="true" />
                </div>
                <div>
                  <div className="font-display text-xl sm:text-2xl font-extrabold tracking-tight text-white">
                    BUY NOW
                  </div>
                  <div className="text-[11px] font-medium text-[#A7F3D0]/85">
                    Status: <span className="font-bold text-white">{buyStatusLabel}</span>
                    {buyConfirmed && remainingSeconds !== null ? ` · ${remainingSeconds}s TTL` : ''}
                  </div>
                </div>
              </div>

              <div className="text-right font-tabular">
                <div className="text-2xl sm:text-3xl font-extrabold text-[#6EE7B7] leading-none">
                  {buyPct.toFixed(1)}%
                </div>
                <div className="text-[10px] text-[#A7F3D0]/75 mt-1 uppercase tracking-wider">
                  Buy Strength
                </div>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2 pt-2 border-t border-white/12 font-tabular text-xs">
              <div>
                <div className="text-[10px] text-neutral-300/75">Setup Quality</div>
                <div className="font-bold text-white">
                  {qualityScore.toFixed(1)} / 10
                  <span className="text-[10px] font-normal text-neutral-300/70">
                    {' '}
                    (min {thresholdScore.toFixed(1)})
                  </span>
                </div>
              </div>
              <div>
                <div className="text-[10px] text-neutral-300/75">Target Move</div>
                <div className="font-bold text-[#6EE7B7]">
                  {buyPct >= sellPct ? `+${projectedPips.toFixed(1)}` : `${projectedPips.toFixed(1)}`} pips
                </div>
              </div>
              <div className="text-right">
                <div className="text-[10px] text-neutral-300/75">
                  {buyConfirmed ? `Entry (${executionMode})` : 'Action'}
                </div>
                <div className="font-bold text-white">
                  {executingSide === 'BUY'
                    ? 'Submitting...'
                    : buyConfirmed && signal?.entryPrice
                      ? formatGoldPrice(signal.entryPrice)
                      : 'Gated Check'}
                </div>
              </div>
            </div>

            <div className="text-[11px] text-emerald-100/85 truncate">
              {buyConfirmed && signal
                ? `SL ${formatGoldPrice(signal.stopLoss)} (-${signal.stopLossPips}p) · TP2 ${formatGoldPrice(signal.tp2)} (+${signal.tp2Pips}p) · ${signal.recommendedLots?.toFixed(2)} lots`
                : buyPct >= sellPct
                  ? primaryBlockNote
                  : `Bearish bias currently dominant (${sellPct.toFixed(1)}% SELL).`}
            </div>
          </div>
        </button>

        {/* SELL NOW GLASS BUTTON */}
        <button
          type="button"
          onClick={() => void handleManualAction('SELL')}
          disabled={executingSide !== null}
          className={`group relative overflow-hidden text-left rounded-xl border p-4 sm:p-5 min-h-[148px] transition-all cursor-pointer glass-sell-card ${
            sellConfirmed
              ? 'border-[#EF4444] animate-signal-bear'
              : 'border-[#EF4444]/35 hover:border-[#EF4444]/65'
          }`}
        >
          <div className="pointer-events-none absolute inset-0 glass-specular" aria-hidden="true" />
          <div className="relative z-10 flex flex-col justify-between h-full gap-3">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="h-10 w-10 rounded-lg border border-[#EF4444]/45 bg-[#EF4444]/20 flex items-center justify-center shrink-0">
                  <ArrowDownRight className="h-6 w-6 text-[#FCA5A5]" aria-hidden="true" />
                </div>
                <div>
                  <div className="font-display text-xl sm:text-2xl font-extrabold tracking-tight text-white">
                    SELL NOW
                  </div>
                  <div className="text-[11px] font-medium text-[#FECACA]/85">
                    Status: <span className="font-bold text-white">{sellStatusLabel}</span>
                    {sellConfirmed && remainingSeconds !== null ? ` · ${remainingSeconds}s TTL` : ''}
                  </div>
                </div>
              </div>

              <div className="text-right font-tabular">
                <div className="text-2xl sm:text-3xl font-extrabold text-[#FCA5A5] leading-none">
                  {sellPct.toFixed(1)}%
                </div>
                <div className="text-[10px] text-[#FECACA]/75 mt-1 uppercase tracking-wider">
                  Sell Strength
                </div>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2 pt-2 border-t border-white/12 font-tabular text-xs">
              <div>
                <div className="text-[10px] text-neutral-300/75">Setup Quality</div>
                <div className="font-bold text-white">
                  {qualityScore.toFixed(1)} / 10
                  <span className="text-[10px] font-normal text-neutral-300/70">
                    {' '}
                    (min {thresholdScore.toFixed(1)})
                  </span>
                </div>
              </div>
              <div>
                <div className="text-[10px] text-neutral-300/75">Target Move</div>
                <div className="font-bold text-[#FCA5A5]">
                  {sellPct > buyPct ? `-${projectedPips.toFixed(1)}` : `${projectedPips.toFixed(1)}`} pips
                </div>
              </div>
              <div className="text-right">
                <div className="text-[10px] text-neutral-300/75">
                  {sellConfirmed ? `Entry (${executionMode})` : 'Action'}
                </div>
                <div className="font-bold text-white">
                  {executingSide === 'SELL'
                    ? 'Submitting...'
                    : sellConfirmed && signal?.entryPrice
                      ? formatGoldPrice(signal.entryPrice)
                      : 'Gated Check'}
                </div>
              </div>
            </div>

            <div className="text-[11px] text-rose-100/85 truncate">
              {sellConfirmed && signal
                ? `SL ${formatGoldPrice(signal.stopLoss)} (-${signal.stopLossPips}p) · TP2 ${formatGoldPrice(signal.tp2)} (+${signal.tp2Pips}p) · ${signal.recommendedLots?.toFixed(2)} lots`
                : sellPct > buyPct
                  ? primaryBlockNote
                  : `Bullish bias currently dominant (${buyPct.toFixed(1)}% BUY).`}
            </div>
          </div>
        </button>
      </div>

      {/* Feedback Banner (from manual button click or tone test) */}
      {actionFeedback && (
        <div
          className={`rounded-lg border px-3 py-2 text-xs ${
            actionFeedback.ok
              ? 'border-[#10B981]/40 bg-[#10B981]/10 text-[#A7F3D0]'
              : 'border-[#F59E0B]/40 bg-[#F59E0B]/10 text-[#FDE68A]'
          }`}
        >
          {actionFeedback.text}
        </div>
      )}

      {/* Compact 9-Gate Qualification Footer */}
      <div className="pt-1">
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-neutral-400">
          <button
            type="button"
            onClick={() => setShowChecklist((v) => !v)}
            className="flex items-center gap-1.5 text-neutral-200 hover:text-[#F5E096] font-medium cursor-pointer"
          >
            {showChecklist ? (
              <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span className="font-tabular">
              9-Gate Qualification: {gatesPassed}/{gatesTotal} Passed · Min Target Criterion:{' '}
              {riskConfig.minTargetPips} pips ($
              {(riskConfig.minTargetPips * 0.1).toFixed(2)} @ $0.10/pip)
            </span>
          </button>

          <span className="font-tabular text-neutral-500">
            {signal?.volatilityLabel ?? 'Waiting for live ATR & regime...'}
          </span>
        </div>

        {showChecklist && signal && (
          <div className="mt-2.5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {signal.qualificationChecklist.map((item) => (
              <div
                key={item.id}
                className={`rounded border px-2.5 py-2 text-[11px] flex items-start gap-2 ${
                  item.passed
                    ? 'border-[#10B981]/30 bg-[#10B981]/6'
                    : 'border-white/10 bg-[#0D0F14]'
                }`}
              >
                {item.passed ? (
                  <CheckCircle2 className="h-3.5 w-3.5 text-[#10B981] shrink-0 mt-0.5" aria-hidden="true" />
                ) : (
                  <XCircle className="h-3.5 w-3.5 text-[#EF4444] shrink-0 mt-0.5" aria-hidden="true" />
                )}
                <div className="min-w-0">
                  <div className="font-semibold text-neutral-200">{item.label}</div>
                  <div className="text-neutral-400 break-words">{item.detail}</div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
