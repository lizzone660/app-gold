import fs from 'node:fs';
import path from 'node:path';
import type { ConnectionHealth, NormalizedTick } from '../src/shared/marketTypes.ts';
import type {
  ExecutionEngineMode,
  MobileAgentActionCommand,
  MobileAgentAuditEntry,
  MobileAgentDemoTestItem,
  MobileAgentObservation,
  MobileAgentStatus,
  MobileAgentStepName,
  RiskManagementConfig,
  SignalDecisionSnapshot,
  UncertainOrderRecord,
} from '../src/shared/signalTypes.ts';

const MT5_ANDROID_PACKAGE = 'net.metaquotes.metatrader5';

function createInitialDemoChecklist(): MobileAgentDemoTestItem[] {
  const items: Array<{ id: string; label: string }> = [
    { id: 'app_launch', label: '1. MT5 App Launch & Foreground Verification' },
    { id: 'account_id', label: '2. Exness DEMO Account Identification' },
    { id: 'xauusd_id', label: '3. XAUUSD Symbol Selection & Chart Focus' },
    { id: 'price_read', label: '4. Live Bid/Ask Screen Read vs BiQuote Cross-Check' },
    { id: 'order_nav', label: '5. BUY / SELL New Order Screen Navigation' },
    { id: 'order_submit', label: '6. Validated Order Submission & Ticket Receipt' },
    { id: 'sl_tp_verify', label: '7. Broker-Side SL / TP Verification' },
    { id: 'position_monitor', label: '8. Open Position Monitoring on Trade Tab' },
    { id: 'order_reject', label: '9. Order Rejection & Error Dialog Handling' },
    { id: 'screen_disconnect', label: '10. Screen Lock / MediaProjection Disconnection' },
    { id: 'service_recovery', label: '11. Android Service Interruption & Recovery' },
    { id: 'emergency_stop', label: '12. Emergency STOP & Uncertain Order Reconciliation' },
  ];
  return items.map((item) => ({
    id: item.id,
    label: item.label,
    status: 'UNTESTED',
    lastCheckedAt: null,
    detail: 'Pending live Exness MT5 DEMO verification on device or test runner.',
  }));
}

interface PersistedMobileAgentState {
  preferredExecutionMode: ExecutionEngineMode;
  safetyMode: 'DEMO' | 'LIVE_AUTHORIZED';
  demoChecklist: MobileAgentDemoTestItem[];
  uncertainOrders: UncertainOrderRecord[];
  auditLog: MobileAgentAuditEntry[];
}

export class MobileAgentService {
  private readonly filePath: string;
  private preferredExecutionMode: ExecutionEngineMode = 'MT5_EA_VPS';
  private agentArmed = false;
  private safetyMode: 'DEMO' | 'LIVE_AUTHORIZED' = 'DEMO';
  private autoExecutePhoneOrders = false;
  private emergencyStop = false;
  private currentStep: MobileAgentStepName = 'IDLE';

  private deviceLastHeartbeatMs = 0;
  private deviceModel: string | null = null;
  private accessibilityEnabled = false;
  private mediaProjectionActive = false;
  private overlayPermissionGranted = false;
  private overlayRunning = false;
  private notificationPermissionGranted = false;
  private batteryOptimizationExempt = false;
  private androidVersion: string | null = null;
  private lastSignalIdReceived: string | null = null;
  private screenUnlocked = false;
  private mt5Installed = false;
  private mt5Foreground = false;

  private lastObservation: MobileAgentObservation | null = null;
  private pendingCommand: MobileAgentActionCommand | null = null;
  private uncertainOrders: UncertainOrderRecord[] = [];
  private activeExecutionAlertId: string | null = null;
  private executedPhoneAlertIds = new Set<string>();
  private demoChecklist: MobileAgentDemoTestItem[] = createInitialDemoChecklist();
  private auditLog: MobileAgentAuditEntry[] = [];

  constructor(dataDir = path.resolve(process.cwd(), 'data')) {
    this.filePath = path.join(dataDir, 'mobile-agent-state.json');
    this.load();
  }

  private load(): void {
    try {
      if (!fs.existsSync(this.filePath)) return;
      const raw = fs.readFileSync(this.filePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<PersistedMobileAgentState>;
      if (
        parsed.preferredExecutionMode === 'ANDROID_UI_AUTOMATION' ||
        parsed.preferredExecutionMode === 'MT5_EA_VPS'
      ) {
        this.preferredExecutionMode = parsed.preferredExecutionMode;
      }
      if (Array.isArray(parsed.demoChecklist) && parsed.demoChecklist.length === 12) {
        this.demoChecklist = parsed.demoChecklist;
      }
      if (Array.isArray(parsed.uncertainOrders)) {
        this.uncertainOrders = parsed.uncertainOrders.slice(0, 50);
      }
      if (Array.isArray(parsed.auditLog)) {
        this.auditLog = parsed.auditLog.slice(0, 100);
      }
      // Safe boot invariant: never auto-arm phone automation or LIVE mode on boot
      this.safetyMode = 'DEMO';
      this.agentArmed = false;
      this.autoExecutePhoneOrders = false;
    } catch {
      // Clean defaults
    }
  }

  private save(): void {
    try {
      const dir = path.dirname(this.filePath);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      const payload: PersistedMobileAgentState = {
        preferredExecutionMode: this.preferredExecutionMode,
        safetyMode: this.safetyMode,
        demoChecklist: this.demoChecklist,
        uncertainOrders: this.uncertainOrders.slice(0, 50),
        auditLog: this.auditLog.slice(0, 100),
      };
      fs.writeFileSync(this.filePath, JSON.stringify(payload, null, 2), 'utf8');
    } catch {
      // Non-fatal persistence
    }
  }

  private addAudit(
    step: MobileAgentStepName,
    outcome: MobileAgentAuditEntry['outcome'],
    message: string
  ): void {
    const entry: MobileAgentAuditEntry = {
      id: `ma-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      timestamp: new Date().toISOString(),
      step,
      outcome,
      message,
    };
    this.auditLog = [entry, ...this.auditLog].slice(0, 100);
  }

  private markChecklistItem(id: string, status: 'PASSED' | 'FAILED', detail: string): void {
    const item = this.demoChecklist.find((c) => c.id === id);
    if (!item) return;
    item.status = status;
    item.lastCheckedAt = new Date().toISOString();
    item.detail = detail;
  }

  resetDemoChecklist(): MobileAgentStatus {
    this.demoChecklist = createInitialDemoChecklist();
    this.addAudit('IDLE', 'INFO', 'Reset 12-case Exness MT5 DEMO verification checklist.');
    this.save();
    return this.getStatus();
  }

  setPreferredExecutionMode(mode: ExecutionEngineMode): MobileAgentStatus {
    this.preferredExecutionMode = mode;
    this.addAudit(
      this.currentStep,
      'INFO',
      mode === 'MT5_EA_VPS'
        ? 'Selected Mode B: MT5 Expert Advisor + VPS (broker-side execution recommended).'
        : 'Selected Mode A: Android UI Automation (requires active unlocked phone session).'
    );
    this.save();
    return this.getStatus();
  }

  startTradingOnPhone(input: {
    autoExecutePhoneOrders?: boolean;
    safetyMode?: 'DEMO' | 'LIVE_AUTHORIZED';
    confirmLivePhrase?: string;
  }): { ok: boolean; error?: string; status: MobileAgentStatus } {
    if (this.emergencyStop) {
      return {
        ok: false,
        error: 'Clear Emergency Stop before starting Android Mobile Agent.',
        status: this.getStatus(),
      };
    }

    if (input.safetyMode === 'LIVE_AUTHORIZED') {
      const allPassed = this.demoChecklist.every((c) => c.status === 'PASSED');
      if (!allPassed) {
        return {
          ok: false,
          error: 'All 12 Exness MT5 DEMO verification tests must PASS before authorizing live phone execution.',
          status: this.getStatus(),
        };
      }
      if (input.confirmLivePhrase !== 'AUTHORIZE_LIVE_MOBILE_TRADING') {
        return {
          ok: false,
          error: 'Explicit authorization phrase AUTHORIZE_LIVE_MOBILE_TRADING required.',
          status: this.getStatus(),
        };
      }
      this.safetyMode = 'LIVE_AUTHORIZED';
    } else if (input.safetyMode === 'DEMO') {
      this.safetyMode = 'DEMO';
    }

    this.preferredExecutionMode = 'ANDROID_UI_AUTOMATION';
    this.agentArmed = true;
    this.autoExecutePhoneOrders = Boolean(input.autoExecutePhoneOrders);
    this.currentStep = 'LAUNCH_MT5';

    this.pendingCommand = {
      commandId: `cmd-launch-${Date.now()}`,
      issuedAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      step: 'LAUNCH_MT5',
      actionType: 'LAUNCH_PACKAGE',
      targetPackage: MT5_ANDROID_PACKAGE,
      requiresPostActionVerification: true,
      rationale: 'START TRADING ON MY PHONE activated: launch Exness MetaTrader 5 and verify DEMO account.',
    };

    this.addAudit(
      'LAUNCH_MT5',
      'INFO',
      `Mobile Agent armed (${this.safetyMode}, autoExecute=${this.autoExecutePhoneOrders}). Commanded Android Accessibility service to open MetaTrader 5.`
    );
    this.save();
    return { ok: true, status: this.getStatus() };
  }

  stopPhoneAgent(reason = 'Stopped by user'): MobileAgentStatus {
    this.agentArmed = false;
    this.autoExecutePhoneOrders = false;
    this.pendingCommand = null;
    this.currentStep = 'IDLE';
    this.addAudit('IDLE', 'INFO', `Mobile Agent paused: ${reason}`);
    this.save();
    return this.getStatus();
  }

  triggerEmergencyStop(): MobileAgentStatus {
    this.emergencyStop = true;
    this.agentArmed = false;
    this.autoExecutePhoneOrders = false;
    this.currentStep = 'EMERGENCY_STOPPED';
    this.pendingCommand = {
      commandId: `cmd-estop-${Date.now()}`,
      issuedAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      step: 'EMERGENCY_STOPPED',
      actionType: 'ABORT_EMERGENCY',
      requiresPostActionVerification: false,
      rationale: 'EMERGENCY STOP activated: abort any pending UI taps immediately.',
    };
    this.markChecklistItem('emergency_stop', 'PASSED', 'Emergency STOP immediately aborted mobile agent and blocked new orders.');
    this.addAudit('EMERGENCY_STOPPED', 'BLOCKED', 'EMERGENCY STOP triggered on Mobile Agent.');
    this.save();
    return this.getStatus();
  }

  clearEmergencyStop(): MobileAgentStatus {
    this.emergencyStop = false;
    this.currentStep = 'IDLE';
    this.pendingCommand = null;
    this.addAudit('IDLE', 'INFO', 'Emergency Stop cleared on Mobile Agent.');
    this.save();
    return this.getStatus();
  }

  recordDeviceHeartbeat(payload: {
    deviceModel: string;
    accessibilityEnabled: boolean;
    mediaProjectionActive: boolean;
    overlayPermissionGranted: boolean;
    overlayRunning: boolean;
    notificationPermissionGranted?: boolean;
    batteryOptimizationExempt?: boolean;
    androidVersion?: string | null;
    lastSignalIdReceived?: string | null;
    screenUnlocked: boolean;
    mt5Installed: boolean;
    mt5Foreground: boolean;
  }): MobileAgentStatus {
    const wasDisconnected =
      this.deviceLastHeartbeatMs > 0 && Date.now() - this.deviceLastHeartbeatMs > 15_000;
    this.deviceLastHeartbeatMs = Date.now();
    this.deviceModel = payload.deviceModel;
    this.accessibilityEnabled = payload.accessibilityEnabled;
    this.mediaProjectionActive = payload.mediaProjectionActive;
    this.overlayPermissionGranted = payload.overlayPermissionGranted;
    this.overlayRunning = payload.overlayRunning;
    if (typeof payload.notificationPermissionGranted === 'boolean') {
      this.notificationPermissionGranted = payload.notificationPermissionGranted;
    }
    if (typeof payload.batteryOptimizationExempt === 'boolean') {
      this.batteryOptimizationExempt = payload.batteryOptimizationExempt;
    }
    if (typeof payload.androidVersion === 'string') {
      this.androidVersion = payload.androidVersion;
    }
    if (typeof payload.lastSignalIdReceived === 'string' && payload.lastSignalIdReceived.trim()) {
      this.lastSignalIdReceived = payload.lastSignalIdReceived.trim();
    }
    this.screenUnlocked = payload.screenUnlocked;
    this.mt5Installed = payload.mt5Installed;
    this.mt5Foreground = payload.mt5Foreground;

    if (wasDisconnected && payload.accessibilityEnabled && payload.overlayRunning) {
      this.markChecklistItem(
        'service_recovery',
        'PASSED',
        `Android Foreground/Accessibility service recovered cleanly on ${payload.deviceModel}.`
      );
      this.addAudit('IDLE', 'VERIFIED', `Device ${payload.deviceModel} reconnected cleanly.`);
    }

    if (this.agentArmed && (!payload.screenUnlocked || !payload.accessibilityEnabled || !payload.mediaProjectionActive)) {
      const reasons: string[] = [];
      if (!payload.screenUnlocked) reasons.push('phone screen locked');
      if (!payload.accessibilityEnabled) reasons.push('Accessibility Service disabled');
      if (!payload.mediaProjectionActive) reasons.push('MediaProjection screen capture stopped');

      this.currentStep = 'PAUSED_DISCONNECTED';
      this.pendingCommand = null;

      // If an order submission was in flight when capture/screen dropped, flag for reconciliation
      if (this.activeExecutionAlertId) {
        this.recordUncertainOrder(
          this.activeExecutionAlertId,
          'BUY',
          0.01,
          0,
          0,
          0,
          `Screen/capture lost mid-execution (${reasons.join(', ')}). Verification on Trade tab required.`
        );
        this.activeExecutionAlertId = null;
      }

      this.markChecklistItem(
        'screen_disconnect',
        'PASSED',
        `Safely paused execution on disconnect (${reasons.join(', ')}).`
      );
      this.addAudit(
        'PAUSED_DISCONNECTED',
        'BLOCKED',
        `Agent paused safely: ${reasons.join(', ')}.`
      );
    }

    this.save();
    return this.getStatus();
  }

  private recordUncertainOrder(
    alertId: string,
    side: 'BUY' | 'SELL',
    lots: number,
    requestedPrice: number,
    stopLoss: number,
    takeProfit: number,
    reason: string
  ): UncertainOrderRecord {
    const rec: UncertainOrderRecord = {
      id: `unc-${Date.now()}`,
      alertId,
      side,
      lots,
      requestedPrice,
      stopLoss,
      takeProfit,
      createdAt: new Date().toISOString(),
      reason,
      reconciliationStatus: 'PENDING_VERIFICATION',
      resolvedTicketId: null,
      resolvedAt: null,
    };
    this.uncertainOrders = [rec, ...this.uncertainOrders].slice(0, 50);
    this.currentStep = 'RECONCILE_UNCERTAIN_ORDER';
    this.pendingCommand = {
      commandId: `cmd-reconcile-${Date.now()}`,
      issuedAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 90_000).toISOString(),
      step: 'RECONCILE_UNCERTAIN_ORDER',
      actionType: 'NAVIGATE_TAB',
      targetLabel: 'Trade',
      requiresPostActionVerification: true,
      rationale: 'Uncertain submission detected: open MT5 Trade tab to verify open position or history.',
    };
    return rec;
  }

  reportActionDispatchResult(payload: {
    commandId: string;
    dispatched: boolean;
    uncertainReason?: string;
    alertId?: string;
    side?: 'BUY' | 'SELL';
    lots?: number;
    requestedPrice?: number;
    stopLoss?: number;
    takeProfit?: number;
  }): MobileAgentStatus {
    if (!payload.dispatched) {
      this.addAudit(
        this.currentStep,
        'ERROR',
        payload.uncertainReason ?? `Accessibility failed to dispatch ${payload.commandId}`
      );
      if (this.currentStep === 'SUBMIT_ORDER' && payload.alertId) {
        this.recordUncertainOrder(
          payload.alertId,
          payload.side ?? 'BUY',
          payload.lots ?? 0.01,
          payload.requestedPrice ?? 0,
          payload.stopLoss ?? 0,
          payload.takeProfit ?? 0,
          payload.uncertainReason ?? 'Submit button tap returned uncertain dispatch state'
        );
      }
      this.pendingCommand = null;
    } else {
      this.addAudit(
        this.currentStep,
        'INFO',
        `Android Accessibility dispatched ${payload.commandId}; awaiting screen verification.`
      );
      if (this.currentStep === 'SUBMIT_ORDER' && payload.alertId) {
        this.activeExecutionAlertId = payload.alertId;
      }
    }
    this.save();
    return this.getStatus();
  }

  reconcileUncertainOrder(payload: {
    uncertainId: string;
    resolution: 'CONFIRMED_FILLED' | 'CONFIRMED_NOT_PLACED';
    ticketId?: string | null;
  }): { ok: boolean; error?: string; status: MobileAgentStatus } {
    const rec = this.uncertainOrders.find((u) => u.id === payload.uncertainId);
    if (!rec) {
      return { ok: false, error: `Uncertain order ${payload.uncertainId} not found.`, status: this.getStatus() };
    }
    rec.reconciliationStatus = payload.resolution;
    rec.resolvedTicketId = payload.ticketId ?? null;
    rec.resolvedAt = new Date().toISOString();

    const stillPending = this.uncertainOrders.some((u) => u.reconciliationStatus === 'PENDING_VERIFICATION');
    if (!stillPending && this.currentStep === 'RECONCILE_UNCERTAIN_ORDER') {
      this.currentStep = this.agentArmed ? 'MONITOR_POSITIONS' : 'IDLE';
      this.pendingCommand = null;
    }
    this.markChecklistItem(
      'emergency_stop',
      'PASSED',
      `Uncertain order ${rec.id} reconciled as ${payload.resolution}${rec.resolvedTicketId ? ` (Ticket #${rec.resolvedTicketId})` : ''}.`
    );
    this.addAudit(
      'RECONCILE_UNCERTAIN_ORDER',
      'VERIFIED',
      `Reconciled ${rec.id} as ${payload.resolution}${rec.resolvedTicketId ? ` (#${rec.resolvedTicketId})` : ''}.`
    );
    this.save();
    return { ok: true, status: this.getStatus() };
  }

  /**
   * Processes a verified Android Accessibility + Gemini Vision screen observation,
   * validates against BiQuote independent live data & signal engine, and issues
   * at most ONE verified next UI command — never assuming a tap succeeded.
   */
  processObservation(params: {
    observation: MobileAgentObservation;
    tick: NormalizedTick | null;
    health: ConnectionHealth | null;
    signal: SignalDecisionSnapshot | null;
    riskConfig: RiskManagementConfig;
    openPositionsCount: number;
  }): { status: MobileAgentStatus; nextCommand: MobileAgentActionCommand | null } {
    const { observation, tick, health, signal, riskConfig, openPositionsCount } = params;
    this.lastObservation = observation;
    this.mt5Foreground = observation.detectedAppPackage === MT5_ANDROID_PACKAGE;
    const nowMs = Date.now();

    // Update automated Exness MT5 DEMO checklist milestones from real observations
    if (this.mt5Foreground) {
      this.markChecklistItem('app_launch', 'PASSED', `Verified ${MT5_ANDROID_PACKAGE} foreground (${observation.screenType}).`);
    }
    if (observation.accountType === 'DEMO') {
      this.markChecklistItem('account_id', 'PASSED', `Verified DEMO account: ${observation.accountLabel ?? 'Exness Trial/Demo'}.`);
    }
    if (observation.symbolVisible && observation.symbolVisible.includes('XAUUSD')) {
      this.markChecklistItem('xauusd_id', 'PASSED', `Verified symbol ${observation.symbolVisible} visible on screen.`);
    }
    if (observation.visibleBid !== null && observation.visibleAsk !== null) {
      const diffNote = tick
        ? ` (BiQuote Δ $${Math.abs(observation.visibleBid - tick.bid).toFixed(2)})`
        : '';
      this.markChecklistItem(
        'price_read',
        'PASSED',
        `Read Bid ${observation.visibleBid.toFixed(2)} / Ask ${observation.visibleAsk.toFixed(2)}${diffNote}.`
      );
    }
    if (observation.screenType === 'NEW_ORDER') {
      this.markChecklistItem('order_nav', 'PASSED', 'Verified MT5 New Order interface reached.');
      if (observation.visibleSlText && observation.visibleTpText) {
        this.markChecklistItem('sl_tp_verify', 'PASSED', `SL (${observation.visibleSlText}) & TP (${observation.visibleTpText}) verified on screen.`);
      }
    }
    if (observation.screenType === 'TRADE_POSITIONS') {
      this.markChecklistItem(
        'position_monitor',
        'PASSED',
        observation.openPositionSummary ?? 'Trade tab open positions monitored.'
      );
    }
    if (observation.screenType === 'DIALOG_RESULT' && observation.orderResultText) {
      const lowerRes = observation.orderResultText.toLowerCase();
      if (/invalid|no money|not enough|rejected|closed|requote/.test(lowerRes)) {
        this.markChecklistItem('order_reject', 'PASSED', `Handled MT5 rejection dialog: ${observation.orderResultText}`);
        this.addAudit('VERIFY_EXECUTION_RESULT', 'BLOCKED', `MT5 rejected order: ${observation.orderResultText}`);
        this.activeExecutionAlertId = null;
      } else if (observation.ticketNumberVisible || /done|open|accepted/i.test(lowerRes)) {
        this.markChecklistItem(
          'order_submit',
          'PASSED',
          `Verified MT5 acceptance: ${observation.orderResultText}${observation.ticketNumberVisible ? ` (#${observation.ticketNumberVisible})` : ''}`
        );
        this.addAudit(
          'VERIFY_EXECUTION_RESULT',
          'VERIFIED',
          `Confirmed MT5 execution result: ${observation.orderResultText}${observation.ticketNumberVisible ? ` (#${observation.ticketNumberVisible})` : ''}`
        );
        this.activeExecutionAlertId = null;
      }
    }

    // Security / Auth Screen Rule: never bypass PIN/biometric/login
    if (observation.screenType === 'LOGIN_OR_LOCKED') {
      this.currentStep = 'PAUSED_DISCONNECTED';
      this.pendingCommand = null;
      this.addAudit('PAUSED_DISCONNECTED', 'BLOCKED', 'Authentication/lock screen visible — waiting for user.');
      this.save();
      return { status: this.getStatus(), nextCommand: null };
    }

    if (this.emergencyStop) {
      this.currentStep = 'EMERGENCY_STOPPED';
      this.save();
      return { status: this.getStatus(), nextCommand: this.pendingCommand };
    }

    if (!this.agentArmed) {
      this.currentStep = 'IDLE';
      this.pendingCommand = null;
      this.save();
      return { status: this.getStatus(), nextCommand: null };
    }

    // Enforce uncertain order reconciliation before any new trade actions
    if (this.uncertainOrders.some((u) => u.reconciliationStatus === 'PENDING_VERIFICATION')) {
      if (observation.screenType === 'TRADE_POSITIONS' && observation.ticketNumberVisible) {
        const firstPending = this.uncertainOrders.find((u) => u.reconciliationStatus === 'PENDING_VERIFICATION');
        if (firstPending) {
          this.reconcileUncertainOrder({
            uncertainId: firstPending.id,
            resolution: 'CONFIRMED_FILLED',
            ticketId: observation.ticketNumberVisible,
          });
        }
      }
      this.save();
      return { status: this.getStatus(), nextCommand: this.pendingCommand };
    }

    // Enforce DEMO mode guard strictly if REAL account is detected
    if (this.safetyMode === 'DEMO' && observation.accountType === 'REAL') {
      this.currentStep = 'IDENTIFY_ACCOUNT';
      this.pendingCommand = null;
      this.addAudit(
        'IDENTIFY_ACCOUNT',
        'BLOCKED',
        'DEMO MODE GUARD: Exness REAL account detected on mobile MT5. Execution blocked until switched to DEMO account.'
      );
      this.save();
      return { status: this.getStatus(), nextCommand: null };
    }

    let nextCmd: MobileAgentActionCommand | null = null;
    const cmdExpiry = new Date(nowMs + 45_000).toISOString();

    if (!this.mt5Foreground) {
      this.currentStep = 'LAUNCH_MT5';
      nextCmd = {
        commandId: `cmd-${nowMs}-launch`,
        issuedAt: new Date(nowMs).toISOString(),
        expiresAt: cmdExpiry,
        step: 'LAUNCH_MT5',
        actionType: 'LAUNCH_PACKAGE',
        targetPackage: MT5_ANDROID_PACKAGE,
        requiresPostActionVerification: true,
        rationale: 'Bring MetaTrader 5 to foreground and verify active screen.',
      };
    } else if (observation.accountType === 'UNKNOWN' && observation.screenType !== 'NEW_ORDER') {
      this.currentStep = 'IDENTIFY_ACCOUNT';
      nextCmd = {
        commandId: `cmd-${nowMs}-acct`,
        issuedAt: new Date(nowMs).toISOString(),
        expiresAt: cmdExpiry,
        step: 'IDENTIFY_ACCOUNT',
        actionType: 'READ_ONLY_OBSERVE',
        requiresPostActionVerification: true,
        rationale: 'Identify DEMO vs REAL Exness account status before enabling order placement.',
      };
    } else if (!observation.symbolVisible || !observation.symbolVisible.includes('XAUUSD')) {
      this.currentStep = 'NAVIGATE_XAUUSD';
      nextCmd = {
        commandId: `cmd-${nowMs}-xau`,
        issuedAt: new Date(nowMs).toISOString(),
        expiresAt: cmdExpiry,
        step: 'NAVIGATE_XAUUSD',
        actionType: 'TAP_TARGET',
        targetLabel: 'XAUUSD',
        requiresPostActionVerification: true,
        rationale: 'Navigate to XAUUSD symbol row or chart.',
      };
    } else if (
      signal &&
      signal.buttonState === 'CONFIRMED' &&
      (signal.decision === 'BUY' || signal.decision === 'SELL') &&
      this.autoExecutePhoneOrders &&
      !this.executedPhoneAlertIds.has(signal.alertId)
    ) {
      // Independent Market Data + Risk Engine Validation before touching Order Screen
      const feedLive = health?.status === 'LIVE' && health.signalGate === 'READY_PHASE1_MONITORING';
      const notExpired = !signal.expiresAt || nowMs <= Date.parse(signal.expiresAt);
      const posOk = openPositionsCount < riskConfig.maxOpenPositions;
      const spreadOk =
        observation.visibleSpreadUsd === null || observation.visibleSpreadUsd <= riskConfig.maxSpreadUsd;
      const priceMatchOk =
        tick === null ||
        observation.visibleBid === null ||
        Math.abs(observation.visibleBid - tick.bid) <= Math.max(riskConfig.maxSlippageUsd * 3, 1.0);

      if (!feedLive || !notExpired || !posOk || !spreadOk || !priceMatchOk) {
        this.currentStep = 'READ_MT5_QUOTES';
        this.addAudit(
          'READ_MT5_QUOTES',
          'BLOCKED',
          `Pre-trade phone gate blocked ${signal.decision}: feedLive=${feedLive}, notExpired=${notExpired}, posOk=${posOk}, spreadOk=${spreadOk}, screenPriceSync=${priceMatchOk}.`
        );
      } else if (observation.screenType !== 'NEW_ORDER') {
        this.currentStep = 'OPEN_ORDER_SCREEN';
        nextCmd = {
          commandId: `cmd-${nowMs}-neworder`,
          issuedAt: new Date(nowMs).toISOString(),
          expiresAt: cmdExpiry,
          step: 'OPEN_ORDER_SCREEN',
          actionType: 'TAP_TARGET',
          targetLabel: 'New Order',
          side: signal.decision,
          alertId: signal.alertId,
          requiresPostActionVerification: true,
          rationale: `Qualified ${signal.decision} (${signal.projectedMovePips}p target): open MT5 New Order sheet.`,
        };
      } else {
        this.currentStep = 'SUBMIT_ORDER';
        this.executedPhoneAlertIds.add(signal.alertId);
        nextCmd = {
          commandId: `cmd-${nowMs}-submit`,
          issuedAt: new Date(nowMs).toISOString(),
          expiresAt: cmdExpiry,
          step: 'SUBMIT_ORDER',
          actionType: 'TAP_TARGET',
          targetLabel: signal.decision === 'BUY' ? 'BUY' : 'SELL',
          side: signal.decision,
          alertId: signal.alertId,
          inputValue: JSON.stringify({
            lots: signal.recommendedLots ?? 0.01,
            sl: signal.stopLoss,
            tp: signal.tp2 ?? signal.tp1,
          }),
          requiresPostActionVerification: true,
          rationale: `Submit verified ${signal.decision} ${(signal.recommendedLots ?? 0.01).toFixed(2)} lots (SL $${signal.stopLoss?.toFixed(2)} / TP $${(signal.tp2 ?? signal.tp1)?.toFixed(2)}).`,
        };
      }
    } else {
      this.currentStep =
        observation.screenType === 'TRADE_POSITIONS' ? 'MONITOR_POSITIONS' : 'READ_MT5_QUOTES';
    }

    this.pendingCommand = nextCmd;
    this.save();
    return { status: this.getStatus(), nextCommand: nextCmd };
  }

  getStatus(): MobileAgentStatus {
    const deviceConnected =
      this.deviceLastHeartbeatMs > 0 && Date.now() - this.deviceLastHeartbeatMs < 15_000;
    return {
      preferredExecutionMode: this.preferredExecutionMode,
      agentArmed: this.agentArmed,
      safetyMode: this.safetyMode,
      autoExecutePhoneOrders: this.autoExecutePhoneOrders,
      emergencyStop: this.emergencyStop,
      currentStep: this.currentStep,
      deviceConnected,
      deviceLastHeartbeatAt:
        this.deviceLastHeartbeatMs > 0 ? new Date(this.deviceLastHeartbeatMs).toISOString() : null,
      deviceModel: this.deviceModel,
      accessibilityEnabled: this.accessibilityEnabled,
      mediaProjectionActive: this.mediaProjectionActive,
      overlayPermissionGranted: this.overlayPermissionGranted,
      overlayRunning: this.overlayRunning,
      notificationPermissionGranted: this.notificationPermissionGranted,
      batteryOptimizationExempt: this.batteryOptimizationExempt,
      androidVersion: this.androidVersion,
      lastSignalIdReceived: this.lastSignalIdReceived,
      screenUnlocked: this.screenUnlocked,
      mt5Installed: this.mt5Installed,
      mt5Foreground: this.mt5Foreground,
      lastObservation: this.lastObservation,
      pendingCommand: this.pendingCommand,
      uncertainOrders: this.uncertainOrders.slice(0, 20),
      activeExecutionAlertId: this.activeExecutionAlertId,
      demoChecklist: this.demoChecklist,
      auditLog: this.auditLog.slice(0, 40),
    };
  }
}
