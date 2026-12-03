import {
  AlertTriangle,
  Check,
  Copy,
  KeyRound,
  Layers,
  OctagonAlert,
  RotateCcw,
  ShieldCheck,
  Smartphone,
  Terminal,
  X,
} from 'lucide-react';
import { useState } from 'react';
import type { NormalizedTick } from '../shared/marketTypes';
import type {
  ExecutionEngineMode,
  MobileAgentStatus,
  Mt5BridgeStatus,
  Mt5ExecutionMode,
  SignalDecisionSnapshot,
} from '../shared/signalTypes';
import { formatClockTime, formatGoldPrice } from '../utils/marketFormat';
import type { AndroidOverlaySettings } from '../shared/multiAiTypes';
import { MobileAgentControlPanel } from './MobileAgentControlPanel';

interface Mt5AndOverlayPanelProps {
  mt5Status: Mt5BridgeStatus | null;
  mobileAgentStatus: MobileAgentStatus | null;
  tick: NormalizedTick | null;
  signal: SignalDecisionSnapshot | null;
  timeMode: 'local' | 'utc';
  onUpdateControls: (input: {
    signalAlertsEnabled?: boolean;
    autoExecutionEnabled?: boolean;
    executionMode?: Mt5ExecutionMode;
    confirmLiveAuthorization?: string;
    emergencyStop?: boolean;
  }) => Promise<Mt5BridgeStatus>;
  onClosePosition: (ticketId: string) => Promise<Mt5BridgeStatus>;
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

export function Mt5AndOverlayPanel({
  mt5Status,
  mobileAgentStatus,
  tick,
  signal,
  timeMode,
  onUpdateControls,
  onClosePosition,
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
}: Mt5AndOverlayPanelProps) {
  const [liveAuthChecked, setLiveAuthChecked] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  // Overlay pairing token kept strictly in React memory (never persisted to browser storage)
  const [overlayToken, setOverlayToken] = useState<string | null>(null);
  const [overlayExpiresAt, setOverlayExpiresAt] = useState<string | null>(null);
  const [tokenCopied, setTokenCopied] = useState(false);
  const [inTabWidgetOpen, setInTabWidgetOpen] = useState(false);

  const settings = mt5Status?.settings;
  const isDemo = (settings?.executionMode ?? 'DEMO') === 'DEMO';

  const handleModeSwitch = async (nextMode: Mt5ExecutionMode) => {
    setStatusError(null);
    setStatusMessage(null);
    try {
      await onUpdateControls({
        executionMode: nextMode,
        confirmLiveAuthorization: nextMode === 'LIVE_EA' && liveAuthChecked ? 'AUTHORIZE_LIVE_EXNESS_EA' : undefined,
      });
      setStatusMessage(
        nextMode === 'DEMO'
          ? 'Switched safely to DEMO execution simulator.'
          : 'LIVE_EA mode authorized. Orders queue strictly for authenticated Exness EA confirmation.'
      );
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'Mode switch rejected');
    }
  };

  const handleGenerateOverlayToken = async () => {
    setStatusError(null);
    try {
      const res = await fetch('/api/overlay/token', { method: 'POST' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { token: string; expiresAt: string };
      setOverlayToken(data.token);
      setOverlayExpiresAt(data.expiresAt);
      setTokenCopied(false);
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'Failed to issue overlay token');
    }
  };

  const handleCopyToken = async () => {
    if (!overlayToken) return;
    try {
      await navigator.clipboard.writeText(overlayToken);
      setTokenCopied(true);
      setTimeout(() => setTokenCopied(false), 2000);
    } catch {
      setStatusError('Clipboard copy failed — copy the token text manually.');
    }
  };

  const serverOrigin = typeof window !== 'undefined' ? window.location.origin : 'https://your-server.example';

  return (
    <div id="mt5-overlay-panel" className="space-y-4">
      {statusError && (
        <div className="rounded-lg border border-[#EF4444]/40 bg-[#EF4444]/10 p-3 flex items-center gap-2 text-xs text-[#FCA5A5]">
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{statusError}</span>
        </div>
      )}
      {statusMessage && (
        <div className="rounded-lg border border-[#10B981]/40 bg-[#10B981]/10 p-3 text-xs text-[#A7F3D0]">
          {statusMessage}
        </div>
      )}

      {/* Android AI Mobile Control Agent Panel */}
      <MobileAgentControlPanel
        mobileAgentStatus={mobileAgentStatus}
        tick={tick}
        timeMode={timeMode}
        onStartTradingOnPhone={onStartTradingOnPhone}
        onStopPhoneAgent={onStopPhoneAgent}
        onSetExecutionMode={onSetExecutionMode}
        onClearEmergencyStop={onClearMobileEmergencyStop}
        onResetDemoChecklist={onResetDemoChecklist}
        onReconcileUncertainOrder={onReconcileUncertainOrder}
      />

      {/* Exness MT5 Bridge & Demo Account Section */}
      <section className="rounded-lg border gold-hairline bg-[#0D0F14] p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/8 pb-3">
          <div className="flex items-center gap-2">
            <Terminal className="h-4 w-4 text-[#D4AF37]" aria-hidden="true" />
            <div>
              <h3 className="font-display text-sm font-semibold text-neutral-100">
                Exness MT5 Bridge &amp; Safe Execution Engine
              </h3>
              <p className="text-[11px] text-neutral-400">
                Starts in DEMO MODE with Auto Execution OFF · Pre-trade safety checks run before any ticket
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleModeSwitch('DEMO')}
              className={`px-3 py-1.5 min-h-[36px] rounded border text-xs font-semibold cursor-pointer ${
                isDemo
                  ? 'border-[#D4AF37]/60 bg-[#D4AF37]/15 text-[#F5E096]'
                  : 'border-white/12 text-neutral-400 hover:text-neutral-200'
              }`}
            >
              DEMO Mode
            </button>
            <button
              type="button"
              onClick={() => void handleModeSwitch('LIVE_EA')}
              className={`px-3 py-1.5 min-h-[36px] rounded border text-xs font-semibold cursor-pointer ${
                !isDemo
                  ? 'border-[#10B981]/60 bg-[#10B981]/15 text-[#6EE7B7]'
                  : 'border-white/12 text-neutral-400 hover:text-neutral-200'
              }`}
            >
              LIVE Exness EA
            </button>
            {settings?.emergencyStop ? (
              <button
                type="button"
                onClick={() =>
                  void onUpdateControls({ emergencyStop: false }).catch((err) =>
                    setStatusError(err instanceof Error ? err.message : 'Failed to clear stop')
                  )
                }
                className="px-3 py-1.5 min-h-[36px] rounded border border-[#10B981]/50 bg-[#10B981]/15 text-xs font-semibold text-[#6EE7B7] cursor-pointer"
              >
                Clear Emergency Stop
              </button>
            ) : (
              <button
                type="button"
                onClick={() =>
                  void onEmergencyStop().catch((err) =>
                    setStatusError(err instanceof Error ? err.message : 'Emergency stop error')
                  )
                }
                className="px-3 py-1.5 min-h-[36px] rounded border border-[#EF4444]/60 bg-[#EF4444]/15 text-xs font-bold text-[#FCA5A5] hover:bg-[#EF4444]/25 flex items-center gap-1 cursor-pointer"
              >
                <OctagonAlert className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Kill Switch</span>
              </button>
            )}
          </div>
        </div>

        {/* Account Metrics Grid */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 font-tabular text-xs">
          <div className="rounded border border-white/8 bg-[#090B0E] p-3">
            <div className="text-[11px] text-neutral-400">Active Execution Mode</div>
            <div className={`text-sm font-bold mt-0.5 ${isDemo ? 'text-[#F5E096]' : 'text-[#6EE7B7]'}`}>
              {settings?.executionMode ?? 'DEMO'} ({settings?.autoExecutionEnabled ? 'AUTO' : 'MANUAL'})
            </div>
          </div>

          <div className="rounded border border-white/8 bg-[#090B0E] p-3">
            <div className="text-[11px] text-neutral-400">
              {isDemo ? 'DEMO Balance / Equity' : 'Exness EA Balance / Equity'}
            </div>
            <div className="text-sm font-bold text-neutral-100 mt-0.5">
              $
              {(isDemo
                ? (mt5Status?.demoBalanceUsd ?? 10000)
                : (mt5Status?.eaBalanceUsd ?? 0)
              ).toFixed(2)}{' '}
              / $
              {(isDemo
                ? (mt5Status?.demoEquityUsd ?? 10000)
                : (mt5Status?.eaEquityUsd ?? 0)
              ).toFixed(2)}
            </div>
          </div>

          <div className="rounded border border-white/8 bg-[#090B0E] p-3">
            <div className="text-[11px] text-neutral-400">Free Margin ({settings?.leverage ?? 200}x)</div>
            <div className="text-sm font-bold text-neutral-100 mt-0.5">
              $
              {(isDemo
                ? (mt5Status?.demoFreeMarginUsd ?? 10000)
                : (mt5Status?.eaFreeMarginUsd ?? 0)
              ).toFixed(2)}
            </div>
          </div>

          <div className="rounded border border-white/8 bg-[#090B0E] p-3">
            <div className="text-[11px] text-neutral-400">Exness MT5 EA Heartbeat</div>
            <div
              className={`text-sm font-bold mt-0.5 ${
                mt5Status?.eaConnected ? 'text-[#10B981]' : 'text-neutral-400'
              }`}
            >
              {mt5Status?.eaConnected
                ? `CONNECTED (${mt5Status.eaAccountLogin ?? 'MT5'})`
                : 'NOT ATTACHED'}
            </div>
          </div>
        </div>

        {/* Live EA Authorization Guard */}
        <div className="rounded border border-white/8 bg-[#090B0E] p-3 flex flex-wrap items-center justify-between gap-3 text-xs">
          <label className="flex items-start gap-2 cursor-pointer max-w-2xl">
            <input
              type="checkbox"
              checked={liveAuthChecked}
              onChange={(e) => setLiveAuthChecked(e.target.checked)}
              className="mt-0.5 h-4 w-4 accent-[#10B981]"
            />
            <span className="text-neutral-300">
              I confirm `MT5_EA_BRIDGE_SECRET` is configured in server secrets, the EA script at{' '}
              <code className="text-[#F5E096]">/mt5/GoldIntelligencePro_ExnessEA.mq5</code> is attached to
              Exness MetaTrader 5, and I authorize live order queueing (never reports filled until MT5 returns a ticket).
            </span>
          </label>

          <button
            type="button"
            onClick={() =>
              void onResetDemo(10_000).catch((err) =>
                setStatusError(err instanceof Error ? err.message : 'Demo reset failed')
              )
            }
            className="px-3 py-1.5 min-h-[36px] rounded border border-white/15 bg-white/[0.03] text-xs text-neutral-200 hover:border-[#D4AF37]/45 flex items-center gap-1.5 cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Reset $10,000 DEMO</span>
          </button>
        </div>

        {/* Open MT5 / DEMO Positions */}
        <div>
          <h4 className="text-xs font-semibold text-neutral-300 mb-2">
            Open Positions ({mt5Status?.openPositions.length ?? 0})
          </h4>
          {mt5Status && mt5Status.openPositions.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs font-tabular">
                <thead>
                  <tr className="border-b border-white/10 text-[11px] text-neutral-400">
                    <th className="py-1.5 pr-3">Ticket</th>
                    <th className="py-1.5 pr-3">Mode</th>
                    <th className="py-1.5 pr-3">Side</th>
                    <th className="py-1.5 pr-3">Lots</th>
                    <th className="py-1.5 pr-3">Entry</th>
                    <th className="py-1.5 pr-3">SL / TP</th>
                    <th className="py-1.5 pr-3">Unrealized</th>
                    <th className="py-1.5">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/6">
                  {mt5Status.openPositions.map((pos) => (
                    <tr key={pos.ticketId}>
                      <td className="py-2 pr-3 text-neutral-300">{pos.ticketId}</td>
                      <td className="py-2 pr-3 text-neutral-400">{pos.mode}</td>
                      <td
                        className={`py-2 pr-3 font-bold ${
                          pos.side === 'BUY' ? 'text-[#10B981]' : 'text-[#EF4444]'
                        }`}
                      >
                        {pos.side}
                      </td>
                      <td className="py-2 pr-3 text-neutral-200">{pos.lots.toFixed(2)}</td>
                      <td className="py-2 pr-3 text-neutral-100">{formatGoldPrice(pos.entryPrice)}</td>
                      <td className="py-2 pr-3 text-neutral-300">
                        {formatGoldPrice(pos.stopLoss)} / {formatGoldPrice(pos.takeProfit)}
                      </td>
                      <td
                        className={`py-2 pr-3 font-semibold ${
                          pos.unrealizedPnlUsd >= 0 ? 'text-[#10B981]' : 'text-[#EF4444]'
                        }`}
                      >
                        {pos.unrealizedPnlUsd >= 0 ? '+' : ''}${pos.unrealizedPnlUsd.toFixed(2)}
                      </td>
                      <td className="py-2">
                        {pos.mode === 'DEMO' ? (
                          <button
                            type="button"
                            onClick={() =>
                              void onClosePosition(pos.ticketId).catch((err) =>
                                setStatusError(err instanceof Error ? err.message : 'Close failed')
                              )
                            }
                            className="px-2 py-1 rounded border border-white/15 text-[11px] text-neutral-200 hover:border-[#EF4444]/60 cursor-pointer"
                          >
                            Close
                          </button>
                        ) : (
                          <span className="text-[11px] text-neutral-500">Managed by EA</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="rounded border border-white/6 bg-[#090B0E] px-3 py-3 text-xs text-neutral-500">
              No open DEMO or LIVE EA positions.
            </div>
          )}
        </div>

        {/* Recent Execution Receipts */}
        <div>
          <h4 className="text-xs font-semibold text-neutral-300 mb-2">
            Pre-Trade Validation &amp; Execution Receipts ({mt5Status?.recentReceipts.length ?? 0})
          </h4>
          {mt5Status && mt5Status.recentReceipts.length > 0 ? (
            <div className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
              {mt5Status.recentReceipts.slice(0, 12).map((rcpt) => (
                <div
                  key={rcpt.id}
                  className="rounded border border-white/8 bg-[#090B0E] px-3 py-2 text-xs flex flex-wrap items-center justify-between gap-2"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className={`font-tabular font-bold ${
                        rcpt.status === 'FILLED_DEMO' || rcpt.status === 'FILLED_MT5'
                          ? 'text-[#10B981]'
                          : rcpt.status === 'QUEUED_FOR_EA'
                            ? 'text-[#E8C968]'
                            : 'text-[#EF4444]'
                      }`}
                    >
                      {rcpt.status}
                    </span>
                    <span className="text-neutral-200 truncate">{rcpt.message}</span>
                  </div>
                  <span className="font-tabular text-[11px] text-neutral-500 whitespace-nowrap">
                    {formatClockTime(rcpt.timestamp, timeMode)} {rcpt.ticketId ? `· ${rcpt.ticketId}` : ''}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <div className="rounded border border-white/6 bg-[#090B0E] px-3 py-3 text-xs text-neutral-500">
              No order submissions recorded yet.
            </div>
          )}
        </div>
      </section>

      {/* Android Floating Overlay Companion Section */}
      <section className="rounded-lg border gold-hairline bg-[#0D0F14] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/8 pb-3">
          <div className="flex items-center gap-2">
            <Smartphone className="h-4 w-4 text-[#D4AF37]" aria-hidden="true" />
            <div>
              <h3 className="font-display text-sm font-semibold text-neutral-100">
                Android Floating Overlay Companion (<code className="text-[#F5E096]">/android/</code>)
              </h3>
              <p className="text-[11px] text-neutral-400">
                System-wide floating overlay over Exness / TradingView / MetaTrader requires packaging the native Android project in{' '}
                <code>/android/</code> with <code>SYSTEM_ALERT_WINDOW</code> &amp; Foreground Service.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onUpdateAndroidOverlaySettings && (
              <button
                type="button"
                onClick={() =>
                  void onUpdateAndroidOverlaySettings({
                    overlayOperationMode:
                      (androidOverlaySettings?.overlayOperationMode ?? 'SIGNAL_MODE') === 'SIGNAL_MODE'
                        ? 'TRADING_MODE'
                        : 'SIGNAL_MODE',
                  })
                }
                className="px-3 py-1.5 min-h-[38px] rounded border border-white/15 bg-white/[0.03] text-xs text-neutral-200 hover:border-[#D4AF37]/40 cursor-pointer"
              >
                Mode: {androidOverlaySettings?.overlayOperationMode ?? 'SIGNAL_MODE'}
              </button>
            )}

            <button
              type="button"
              onClick={() => void handleGenerateOverlayToken()}
              className="px-3 py-1.5 min-h-[38px] rounded border border-[#D4AF37]/50 bg-[#D4AF37]/15 text-[#F5E096] text-xs font-semibold hover:bg-[#D4AF37]/25 flex items-center gap-1.5 cursor-pointer"
            >
              <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Generate Android Pairing Token</span>
            </button>

            <button
              type="button"
              onClick={() => setInTabWidgetOpen((v) => !v)}
              className="px-3 py-1.5 min-h-[38px] rounded border border-white/15 bg-white/[0.03] text-xs text-neutral-200 hover:border-[#D4AF37]/40 flex items-center gap-1.5 cursor-pointer"
            >
              <Layers className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{inTabWidgetOpen ? 'Hide In-Tab Widget' : 'In-Tab Compact Floating Preview'}</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
          <div className="rounded border border-white/8 bg-[#090B0E] p-3 space-y-1.5">
            <div className="text-[11px] text-neutral-400 font-medium">Backend Overlay Sync Endpoint</div>
            <div className="font-tabular text-neutral-100 break-all">{serverOrigin}/api/overlay/snapshot</div>
            <div className="text-[11px] text-neutral-500">
              Supports WebSocket at <code>/ws/signals</code> &amp; SSE at <code>/api/overlay/stream</code>. Scoped strictly to authenticated signal telemetry (zero AI keys or MT5 passwords sent).
            </div>
          </div>

          <div className="rounded border border-white/8 bg-[#090B0E] p-3 space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-neutral-400 font-medium">
                Scoped Bearer Token (Memory Only · 24h TTL)
              </span>
              {overlayToken && (
                <button
                  type="button"
                  onClick={() => void handleCopyToken()}
                  className="text-[11px] text-[#F5E096] flex items-center gap-1 cursor-pointer"
                >
                  {tokenCopied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                  <span>{tokenCopied ? 'Copied' : 'Copy'}</span>
                </button>
              )}
            </div>
            <div className="font-tabular text-[11px] text-neutral-200 break-all">
              {overlayToken ?? 'Click "Generate Android Pairing Token" to pair native Android overlay.'}
            </div>
            {overlayExpiresAt && (
              <div className="text-[10px] text-neutral-500">Expires: {overlayExpiresAt}</div>
            )}
          </div>
        </div>
      </section>

      {/* Optional In-Tab Web Preview Dual Floating BUY & SELL Glassmorphism Widgets */}
      {inTabWidgetOpen && (
        <div
          className="fixed bottom-16 right-4 z-50 w-80 space-y-2.5"
          role="dialog"
          aria-label="In-Tab Web Preview Dual Floating Signal Widgets"
        >
          <div className="flex items-center justify-between rounded-lg border border-white/15 bg-[#090B0F]/90 backdrop-blur-xl px-3 py-1.5">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#F5E096]">
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                PREVIEW OVERLAYS · {androidOverlaySettings?.overlayOperationMode ?? 'SIGNAL_MODE'}
              </span>
            </div>
            <div className="flex items-center gap-2 font-tabular text-xs">
              <span className="text-neutral-200 font-bold">{formatGoldPrice(tick?.mid)}</span>
              <button
                type="button"
                onClick={() => setInTabWidgetOpen(false)}
                className="p-0.5 text-neutral-400 hover:text-white cursor-pointer"
                aria-label="Close Preview Widget"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5 font-tabular">
            {/* Dual BUY Panel Preview */}
            <div
              className={`rounded-xl border p-3 backdrop-blur-xl ${
                signal?.buttonState === 'CONFIRMED' && signal.decision === 'BUY'
                  ? 'border-[#10B981] bg-[#062319]/90 shadow-[0_0_24px_rgba(16,185,129,0.28)]'
                  : 'border-[#10B981]/35 bg-[#061812]/85'
              }`}
              style={{ opacity: androidOverlaySettings?.panelTransparency ?? 0.92 }}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-extrabold text-[#6EE7B7]">
                  {signal?.buttonState === 'CONFIRMED' && signal.decision === 'BUY'
                    ? 'BUY NOW'
                    : signal?.buttonState ?? 'WAIT'}
                </span>
                <span className="text-[10px] text-[#A7F3D0]">
                  {(signal?.marketPower.confluenceScore ?? 0).toFixed(1)}/10
                </span>
              </div>
              <div className="mt-1 text-xl font-black text-[#10B981]">
                {(signal?.marketPower.buyPowerPct ?? 50).toFixed(1)}%
              </div>
              <div className="mt-1 flex items-center justify-between text-[10px] text-[#A7F3D0]/80">
                <span>BUY Strength</span>
                <span>+{signal?.decision === 'BUY' ? (signal?.projectedMovePips ?? 0).toFixed(0) : '0'}p</span>
              </div>
            </div>

            {/* Dual SELL Panel Preview */}
            <div
              className={`rounded-xl border p-3 backdrop-blur-xl ${
                signal?.buttonState === 'CONFIRMED' && signal.decision === 'SELL'
                  ? 'border-[#EF4444] bg-[#290B0E]/90 shadow-[0_0_24px_rgba(239,68,68,0.28)]'
                  : 'border-[#EF4444]/35 bg-[#19090B]/85'
              }`}
              style={{ opacity: androidOverlaySettings?.panelTransparency ?? 0.92 }}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-extrabold text-[#FCA5A5]">
                  {signal?.buttonState === 'CONFIRMED' && signal.decision === 'SELL'
                    ? 'SELL NOW'
                    : signal?.buttonState ?? 'WAIT'}
                </span>
                <span className="text-[10px] text-[#FECACA]">
                  {(signal?.marketPower.confluenceScore ?? 0).toFixed(1)}/10
                </span>
              </div>
              <div className="mt-1 text-xl font-black text-[#EF4444]">
                {(signal?.marketPower.sellPowerPct ?? 50).toFixed(1)}%
              </div>
              <div className="mt-1 flex items-center justify-between text-[10px] text-[#FECACA]/80">
                <span>SELL Strength</span>
                <span>+{signal?.decision === 'SELL' ? (signal?.projectedMovePips ?? 0).toFixed(0) : '0'}p</span>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
