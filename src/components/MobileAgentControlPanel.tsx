import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Eye,
  KeyRound,
  OctagonAlert,
  Pause,
  Play,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Terminal,
  XCircle,
} from 'lucide-react';
import { useState } from 'react';
import type { NormalizedTick } from '../shared/marketTypes';
import type {
  ExecutionEngineMode,
  MobileAgentStatus,
} from '../shared/signalTypes';
import { formatClockTime, formatGoldPrice } from '../utils/marketFormat';

interface MobileAgentControlPanelProps {
  mobileAgentStatus: MobileAgentStatus | null;
  tick: NormalizedTick | null;
  timeMode: 'local' | 'utc';
  onStartTradingOnPhone: (input: {
    autoExecutePhoneOrders?: boolean;
    safetyMode?: 'DEMO' | 'LIVE_AUTHORIZED';
    confirmLivePhrase?: string;
  }) => Promise<MobileAgentStatus>;
  onStopPhoneAgent: (reason?: string) => Promise<MobileAgentStatus>;
  onSetExecutionMode: (mode: ExecutionEngineMode) => Promise<MobileAgentStatus>;
  onClearEmergencyStop: () => Promise<MobileAgentStatus>;
  onResetDemoChecklist: () => Promise<MobileAgentStatus>;
  onReconcileUncertainOrder: (input: {
    uncertainId: string;
    resolution: 'CONFIRMED_FILLED' | 'CONFIRMED_NOT_PLACED';
    ticketId?: string | null;
  }) => Promise<MobileAgentStatus>;
}

export function MobileAgentControlPanel({
  mobileAgentStatus,
  tick,
  timeMode,
  onStartTradingOnPhone,
  onStopPhoneAgent,
  onSetExecutionMode,
  onClearEmergencyStop,
  onResetDemoChecklist,
  onReconcileUncertainOrder,
}: MobileAgentControlPanelProps) {
  const [autoExecutePhone, setAutoExecutePhone] = useState(false);
  const [liveAuthChecked, setLiveAuthChecked] = useState(false);
  const [livePhraseInput, setLivePhraseInput] = useState('');
  const [busyAction, setBusyAction] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);
  const [ticketInputs, setTicketInputs] = useState<Record<string, string>>({});

  // Scoped mobile-agent:control Bearer token held strictly in React state memory
  const [controlToken, setControlToken] = useState<string | null>(null);
  const [controlTokenExpiresAt, setControlTokenExpiresAt] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const status = mobileAgentStatus;
  const preferredMode = status?.preferredExecutionMode ?? 'MT5_EA_VPS';
  const checklist = status?.demoChecklist ?? [];
  const passedCount = checklist.filter((c) => c.status === 'PASSED').length;
  const allDemoPassed = checklist.length === 12 && passedCount === 12;
  const pendingUncertain = (status?.uncertainOrders ?? []).filter(
    (u) => u.reconciliationStatus === 'PENDING_VERIFICATION'
  );

  const handleStartPhone = async (requestedSafety: 'DEMO' | 'LIVE_AUTHORIZED') => {
    setBusyAction(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      await onStartTradingOnPhone({
        autoExecutePhoneOrders: autoExecutePhone,
        safetyMode: requestedSafety,
        confirmLivePhrase:
          requestedSafety === 'LIVE_AUTHORIZED' ? livePhraseInput.trim() : undefined,
      });
      setNoticeMsg(
        requestedSafety === 'DEMO'
          ? 'Android Mobile Agent armed in DEMO MODE. Awaiting Android phone Accessibility + MediaProjection handshake.'
          : 'Android Mobile Agent armed in LIVE AUTHORIZED mode.'
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to start mobile agent');
    } finally {
      setBusyAction(false);
    }
  };

  const handleGenerateControlToken = async () => {
    setErrorMsg(null);
    try {
      const res = await fetch('/api/mobile-agent/token', { method: 'POST' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { token: string; expiresAt: string };
      setControlToken(data.token);
      setControlTokenExpiresAt(data.expiresAt);
      setCopied(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to issue mobile agent token');
    }
  };

  const handleCopyToken = async () => {
    if (!controlToken) return;
    try {
      await navigator.clipboard.writeText(controlToken);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setErrorMsg('Clipboard blocked — copy the token manually.');
    }
  };

  const obs = status?.lastObservation ?? null;
  const priceDelta =
    obs?.visibleBid !== null && obs?.visibleBid !== undefined && tick
      ? Math.abs(obs.visibleBid - tick.bid)
      : null;

  return (
    <section
      id="mobile-agent-panel"
      className="rounded-lg border gold-hairline bg-[#0D0F14] p-4 space-y-4"
      aria-label="Android AI Mobile Control Agent"
    >
      {/* Header & Primary START TRADING ON MY PHONE Trigger */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/8 pb-3">
        <div className="flex items-start gap-2.5">
          <div className="h-9 w-9 rounded-lg border border-[#D4AF37]/45 bg-[#D4AF37]/12 flex items-center justify-center shrink-0">
            <Smartphone className="h-4 w-4 text-[#F5E096]" aria-hidden="true" />
          </div>
          <div>
            <h3 className="font-display text-sm sm:text-base font-bold text-neutral-100">
              Android AI Mobile Control Agent (Exness MT5)
            </h3>
            <p className="text-[11px] text-neutral-400">
              Accessibility UI observation + MediaProjection Gemini Vision · DEMO MODE enforced by default · Never bypasses lock/PIN screens
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!status?.agentArmed ? (
            <button
              type="button"
              disabled={busyAction || Boolean(status?.emergencyStop)}
              onClick={() => void handleStartPhone('DEMO')}
              className="px-4 py-2 min-h-[40px] rounded-lg border border-[#10B981]/60 bg-[#10B981]/20 text-[#D1FAE5] hover:bg-[#10B981]/30 text-xs font-extrabold tracking-wide flex items-center gap-2 cursor-pointer disabled:opacity-45"
            >
              <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
              <span>START TRADING ON MY PHONE</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={busyAction}
              onClick={() => void onStopPhoneAgent('Paused from web console')}
              className="px-4 py-2 min-h-[40px] rounded-lg border border-[#F59E0B]/60 bg-[#F59E0B]/15 text-[#FDE68A] hover:bg-[#F59E0B]/25 text-xs font-bold flex items-center gap-2 cursor-pointer"
            >
              <Pause className="h-3.5 w-3.5" aria-hidden="true" />
              <span>PAUSE PHONE AGENT ({status.currentStep})</span>
            </button>
          )}

          {status?.emergencyStop && (
            <button
              type="button"
              onClick={() =>
                void onClearEmergencyStop().catch((err) =>
                  setErrorMsg(err instanceof Error ? err.message : 'Failed to clear emergency stop')
                )
              }
              className="px-3 py-2 min-h-[40px] rounded-lg border border-[#10B981]/50 bg-[#10B981]/15 text-xs font-semibold text-[#6EE7B7] cursor-pointer"
            >
              Clear Agent Emergency Stop
            </button>
          )}
        </div>
      </div>

      {errorMsg && (
        <div className="rounded border border-[#EF4444]/40 bg-[#EF4444]/10 p-2.5 text-xs text-[#FCA5A5] flex items-center gap-2">
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{errorMsg}</span>
        </div>
      )}

      {noticeMsg && (
        <div className="rounded border border-[#10B981]/40 bg-[#10B981]/10 p-2.5 text-xs text-[#A7F3D0]">
          {noticeMsg}
        </div>
      )}

      {/* Explicit Execution Engine Architecture Choice: Mode A vs Mode B */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
        <button
          type="button"
          onClick={() => void onSetExecutionMode('ANDROID_UI_AUTOMATION')}
          className={`text-left rounded-lg border p-3 transition-colors cursor-pointer space-y-1.5 ${
            preferredMode === 'ANDROID_UI_AUTOMATION'
              ? 'border-[#D4AF37]/65 bg-[#D4AF37]/10'
              : 'border-white/10 bg-[#090B0E] hover:border-white/25'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="font-display font-bold text-neutral-100">
              Mode A — Android UI Automation
            </span>
            <span className="font-tabular text-[11px] font-semibold text-[#FDE68A]">
              {preferredMode === 'ANDROID_UI_AUTOMATION' ? 'SELECTED' : 'Phone Session'}
            </span>
          </div>
          <p className="text-[11px] text-neutral-400 leading-relaxed">
            Drives MetaTrader 5 Android UI directly via Accessibility + authorized MediaProjection + Gemini Vision.
            <strong className="text-neutral-200"> Reliability notice:</strong> requires an active unlocked phone screen in MT5 foreground and is less reliable than broker-side EA execution.
          </p>
        </button>

        <button
          type="button"
          onClick={() => void onSetExecutionMode('MT5_EA_VPS')}
          className={`text-left rounded-lg border p-3 transition-colors cursor-pointer space-y-1.5 ${
            preferredMode === 'MT5_EA_VPS'
              ? 'border-[#10B981]/65 bg-[#10B981]/10'
              : 'border-white/10 bg-[#090B0E] hover:border-white/25'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="font-display font-bold text-neutral-100">
              Mode B — MT5 Expert Advisor + VPS (Recommended)
            </span>
            <span className="font-tabular text-[11px] font-semibold text-[#6EE7B7]">
              {preferredMode === 'MT5_EA_VPS' ? 'SELECTED' : 'Broker-Side'}
            </span>
          </div>
          <p className="text-[11px] text-neutral-400 leading-relaxed">
            Executes natively inside Exness MT5 via <code>/mt5/GoldIntelligencePro_ExnessEA.mq5</code> with zero UI dependency, deterministic ticket IDs, and continuous uptime even when your phone is locked.
          </p>
        </button>
      </div>

      {/* Live Phone Device & Safety Telemetry */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 font-tabular text-xs">
        <div className="rounded border border-white/8 bg-[#090B0E] p-2.5">
          <div className="text-[10px] text-neutral-400">Phone Link / Device</div>
          <div className={`font-bold mt-0.5 ${status?.deviceConnected ? 'text-[#10B981]' : 'text-neutral-400'}`}>
            {status?.deviceConnected ? (status.deviceModel ?? 'CONNECTED') : 'OFFLINE / NOT PAIRED'}
          </div>
        </div>

        <div className="rounded border border-white/8 bg-[#090B0E] p-2.5">
          <div className="text-[10px] text-neutral-400">Android Permissions</div>
          <div className="text-[11px] text-neutral-200 mt-0.5">
            A11y:{status?.accessibilityEnabled ? 'ON' : 'OFF'} · Cap:{status?.mediaProjectionActive ? 'ON' : 'OFF'} · Ovl:{status?.overlayPermissionGranted ? 'ON' : 'OFF'}
          </div>
        </div>

        <div className="rounded border border-white/8 bg-[#090B0E] p-2.5">
          <div className="text-[10px] text-neutral-400">Phone Session / MT5</div>
          <div className="text-[11px] text-neutral-200 mt-0.5">
            Screen:{status?.screenUnlocked ? 'UNLOCKED' : 'LOCKED'} · MT5:{status?.mt5Foreground ? 'FG' : status?.mt5Installed ? 'BG' : 'N/A'}
          </div>
        </div>

        <div className="rounded border border-white/8 bg-[#090B0E] p-2.5">
          <div className="text-[10px] text-neutral-400">Agent State &amp; Safety</div>
          <div className={`font-bold mt-0.5 ${status?.emergencyStop ? 'text-[#EF4444]' : status?.agentArmed ? 'text-[#6EE7B7]' : 'text-[#F5E096]'}`}>
            {status?.currentStep ?? 'IDLE'} · {status?.safetyMode ?? 'DEMO'}
          </div>
        </div>
      </div>

      {/* Phone Order Execution Options & Live Mode Safety Lock */}
      <div className="rounded border border-white/8 bg-[#090B0E] p-3 space-y-2.5 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={autoExecutePhone}
              onChange={(e) => setAutoExecutePhone(e.target.checked)}
              className="h-4 w-4 accent-[#10B981]"
            />
            <span className="text-neutral-200">
              Allow Phone Agent to tap New Order &amp; BUY/SELL on confirmed ≥40-pip signals (uncheck for Read-Only MT5 observation)
            </span>
          </label>

          <span className="font-tabular text-[11px] text-[#F5E096]">
            DEMO Checklist: {passedCount}/12 Verified
          </span>
        </div>

        <div className="pt-2 border-t border-white/6 flex flex-wrap items-center justify-between gap-2">
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={liveAuthChecked}
              disabled={!allDemoPassed}
              onChange={(e) => setLiveAuthChecked(e.target.checked)}
              className="h-4 w-4 accent-[#EF4444] disabled:opacity-40"
            />
            <span className={allDemoPassed ? 'text-neutral-200' : 'text-neutral-500'}>
              Unlock LIVE Phone Mode (requires 12/12 DEMO tests PASSED)
            </span>
          </label>

          {liveAuthChecked && allDemoPassed && (
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={livePhraseInput}
                onChange={(e) => setLivePhraseInput(e.target.value)}
                placeholder="Type AUTHORIZE_LIVE_MOBILE_TRADING"
                className="px-2.5 py-1 rounded border border-white/15 bg-[#060709] text-xs text-neutral-100 w-60 font-tabular"
              />
              <button
                type="button"
                disabled={busyAction}
                onClick={() => void handleStartPhone('LIVE_AUTHORIZED')}
                className="px-3 py-1 rounded border border-[#EF4444]/60 bg-[#EF4444]/20 text-xs font-bold text-[#FCA5A5] cursor-pointer"
              >
                Arm LIVE Phone Agent
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Latest Observed MT5 Screen & Pending Command */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 text-xs">
        <div className="rounded border border-white/8 bg-[#090B0E] p-3 space-y-2">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-neutral-200 flex items-center gap-1.5">
              <Eye className="h-3.5 w-3.5 text-[#D4AF37]" aria-hidden="true" />
              <span>Observed MT5 Screen State</span>
            </span>
            <span className="font-tabular text-[11px] text-neutral-500">
              {obs ? formatClockTime(obs.observedAt, timeMode) : 'No phone frame yet'}
            </span>
          </div>
          {obs ? (
            <div className="grid grid-cols-2 gap-2 font-tabular text-[11px]">
              <div>
                <span className="text-neutral-500">Screen: </span>
                <span className="text-neutral-100 font-semibold">{obs.screenType}</span>
              </div>
              <div>
                <span className="text-neutral-500">Account: </span>
                <span className={obs.accountType === 'REAL' ? 'text-[#EF4444] font-bold' : 'text-[#10B981] font-semibold'}>
                  {obs.accountType} {obs.accountLabel ? `(${obs.accountLabel})` : ''}
                </span>
              </div>
              <div>
                <span className="text-neutral-500">Symbol: </span>
                <span className="text-[#F5E096]">{obs.symbolVisible ?? '—'}</span>
              </div>
              <div>
                <span className="text-neutral-500">Screen Bid/Ask: </span>
                <span className="text-neutral-100">
                  {formatGoldPrice(obs.visibleBid)} / {formatGoldPrice(obs.visibleAsk)}
                  {priceDelta !== null ? ` (Δ $${priceDelta.toFixed(2)})` : ''}
                </span>
              </div>
              {obs.orderResultText && (
                <div className="col-span-2 text-[#A7F3D0]">
                  Result: {obs.orderResultText} {obs.ticketNumberVisible ? `(#${obs.ticketNumberVisible})` : ''}
                </div>
              )}
              {obs.safetyAlert && (
                <div className="col-span-2 text-[#FCA5A5] font-semibold">{obs.safetyAlert}</div>
              )}
            </div>
          ) : (
            <div className="text-[11px] text-neutral-500">
              Waiting for Android Accessibility + MediaProjection screen observation.
            </div>
          )}
        </div>

        <div className="rounded border border-white/8 bg-[#090B0E] p-3 space-y-2">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-neutral-200 flex items-center gap-1.5">
              <Terminal className="h-3.5 w-3.5 text-[#10B981]" aria-hidden="true" />
              <span>Pending Verified Action Command</span>
            </span>
            <span className="font-tabular text-[11px] text-neutral-500">
              {status?.pendingCommand ? status.pendingCommand.actionType : 'NONE'}
            </span>
          </div>
          {status?.pendingCommand ? (
            <div className="space-y-1 text-[11px]">
              <div className="font-semibold text-[#F5E096]">
                {status.pendingCommand.step} → {status.pendingCommand.targetPackage ?? status.pendingCommand.targetLabel ?? 'Observe'}
              </div>
              <div className="text-neutral-300">{status.pendingCommand.rationale}</div>
              <div className="font-tabular text-neutral-500">
                Requires post-action verification: {status.pendingCommand.requiresPostActionVerification ? 'YES' : 'NO'}
              </div>
            </div>
          ) : (
            <div className="text-[11px] text-neutral-500">
              No pending UI command queued. Tap START TRADING ON MY PHONE to initiate MetaTrader 5 launch verification.
            </div>
          )}
        </div>
      </div>

      {/* Uncertain Order Reconciliation Drawer */}
      {pendingUncertain.length > 0 && (
        <div className="rounded-lg border border-[#F59E0B]/50 bg-[#F59E0B]/10 p-3 space-y-2 text-xs">
          <div className="flex items-center gap-2 font-bold text-[#FDE68A]">
            <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Uncertain Order Verification Required ({pendingUncertain.length}) — New Orders Paused</span>
          </div>
          {pendingUncertain.map((rec) => (
            <div
              key={rec.id}
              className="rounded border border-white/10 bg-[#090B0E] p-2.5 flex flex-wrap items-center justify-between gap-2"
            >
              <div className="text-[11px]">
                <div className="font-semibold text-neutral-100">
                  {rec.side} {rec.lots.toFixed(2)} lots · {rec.reason}
                </div>
                <div className="font-tabular text-neutral-400">
                  Alert: {rec.alertId} · Created: {formatClockTime(rec.createdAt, timeMode)}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <input
                  type="text"
                  placeholder="MT5 Ticket #"
                  value={ticketInputs[rec.id] ?? ''}
                  onChange={(e) =>
                    setTicketInputs((prev) => ({ ...prev, [rec.id]: e.target.value }))
                  }
                  className="px-2 py-1 rounded border border-white/15 bg-[#060709] text-xs text-neutral-100 w-28 font-tabular"
                />
                <button
                  type="button"
                  onClick={() =>
                    void onReconcileUncertainOrder({
                      uncertainId: rec.id,
                      resolution: 'CONFIRMED_FILLED',
                      ticketId: ticketInputs[rec.id] || null,
                    })
                  }
                  className="px-2.5 py-1 rounded border border-[#10B981]/50 bg-[#10B981]/15 text-[11px] font-semibold text-[#6EE7B7] cursor-pointer"
                >
                  Confirm Filled
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void onReconcileUncertainOrder({
                      uncertainId: rec.id,
                      resolution: 'CONFIRMED_NOT_PLACED',
                      ticketId: null,
                    })
                  }
                  className="px-2.5 py-1 rounded border border-white/20 text-[11px] text-neutral-200 cursor-pointer"
                >
                  Not Placed
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Scoped Mobile Agent Control Token (Memory Only) */}
      <div className="rounded border border-white/8 bg-[#090B0E] p-3 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="text-[11px] font-semibold text-neutral-300 flex items-center gap-1.5">
            <ShieldCheck className="h-3.5 w-3.5 text-[#D4AF37]" aria-hidden="true" />
            <span>Android Mobile Agent Control Token (<code>mobile-agent:control</code> · Memory Only · 24h TTL)</span>
          </div>
          <div className="font-tabular text-[11px] text-neutral-400 break-all">
            {controlToken ?? 'Issue a scoped pairing token to authenticate /api/mobile-agent/heartbeat & /observe on your Android device.'}
          </div>
          {controlTokenExpiresAt && (
            <div className="text-[10px] text-neutral-500">Expires: {controlTokenExpiresAt}</div>
          )}
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {controlToken && (
            <button
              type="button"
              onClick={() => void handleCopyToken()}
              className="px-2.5 py-1.5 min-h-[36px] rounded border border-white/15 text-xs text-[#F5E096] flex items-center gap-1 cursor-pointer"
            >
              {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              <span>{copied ? 'Copied' : 'Copy'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void handleGenerateControlToken()}
            className="px-3 py-1.5 min-h-[36px] rounded border border-[#D4AF37]/50 bg-[#D4AF37]/15 text-xs font-semibold text-[#F5E096] flex items-center gap-1.5 cursor-pointer"
          >
            <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Generate Agent Token</span>
          </button>
        </div>
      </div>

      {/* 12-Case Exness MT5 DEMO Verification Matrix */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-xs font-semibold text-neutral-300 font-tabular">
            Exness MT5 DEMO Verification Matrix ({passedCount}/12 Passed)
          </h4>
          <button
            type="button"
            onClick={() => void onResetDemoChecklist()}
            className="px-2.5 py-1 rounded border border-white/15 text-[11px] text-neutral-300 hover:border-[#D4AF37]/40 flex items-center gap-1 cursor-pointer"
          >
            <RotateCcw className="h-3 w-3" aria-hidden="true" />
            <span>Reset Checklist</span>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
          {checklist.map((item) => (
            <div
              key={item.id}
              className={`rounded border px-2.5 py-2 text-[11px] flex items-start gap-2 ${
                item.status === 'PASSED'
                  ? 'border-[#10B981]/35 bg-[#10B981]/8'
                  : item.status === 'FAILED'
                    ? 'border-[#EF4444]/40 bg-[#EF4444]/10'
                    : 'border-white/8 bg-[#090B0E]'
              }`}
            >
              {item.status === 'PASSED' ? (
                <CheckCircle2 className="h-3.5 w-3.5 text-[#10B981] shrink-0 mt-0.5" aria-hidden="true" />
              ) : item.status === 'FAILED' ? (
                <XCircle className="h-3.5 w-3.5 text-[#EF4444] shrink-0 mt-0.5" aria-hidden="true" />
              ) : (
                <OctagonAlert className="h-3.5 w-3.5 text-neutral-500 shrink-0 mt-0.5" aria-hidden="true" />
              )}
              <div className="min-w-0">
                <div className="font-semibold text-neutral-200">{item.label}</div>
                <div className="text-neutral-400 break-words">{item.detail}</div>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Recent Mobile Agent Audit Trail */}
      {status && status.auditLog.length > 0 && (
        <div className="space-y-1.5">
          <h4 className="text-xs font-semibold text-neutral-300">
            Mobile Agent Verification Audit ({status.auditLog.length})
          </h4>
          <div className="max-h-40 overflow-y-auto space-y-1 pr-1">
            {status.auditLog.slice(0, 12).map((entry) => (
              <div
                key={entry.id}
                className="rounded border border-white/6 bg-[#090B0E] px-2.5 py-1.5 text-[11px] flex items-center justify-between gap-2"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className={`font-tabular font-bold shrink-0 ${
                      entry.outcome === 'VERIFIED'
                        ? 'text-[#10B981]'
                        : entry.outcome === 'BLOCKED' || entry.outcome === 'ERROR'
                          ? 'text-[#EF4444]'
                          : 'text-[#F5E096]'
                    }`}
                  >
                    {entry.outcome}
                  </span>
                  <span className="text-neutral-300 truncate">{entry.message}</span>
                </div>
                <span className="font-tabular text-neutral-500 whitespace-nowrap">
                  {formatClockTime(entry.timestamp, timeMode)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
