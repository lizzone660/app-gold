import type { AnalysisBias, EconomicCalendarEvent } from './analysisTypes.ts';
import type { MultiTimeframeIndicatorRow } from './indicatorTypes.ts';
import type { TimeframeKey } from './marketTypes.ts';

/**
 * Explicit XAUUSD pip convention across GOLD INTELLIGENCE PRO:
 * BiQuote XAUUSD quotes with 2 decimal digits ($0.01 tick / point).
 * 1 standard XAUUSD pip = $0.10 price move (10 points).
 * Therefore a 40-pip scalping target equals a $4.00 XAUUSD spot move.
 */
export const XAUUSD_PIP_SIZE_USD = 0.1;
export const XAUUSD_PIP_CONVENTION_LABEL = '1 XAUUSD pip = $0.10 (10 points; 40 pips = $4.00)';

export type SignalDecision = 'BUY' | 'SELL' | 'WAIT' | 'NO TRADE';
export type SignalButtonState = 'WAITING' | 'ANALYZING' | 'CONFIRMED' | 'NO TRADE';

export type MarketRegime =
  | 'TRENDING_BULL'
  | 'TRENDING_BEAR'
  | 'RANGING'
  | 'HIGH_VOLATILITY_EXPANSION'
  | 'LOW_VOLATILITY_SQUEEZE';

export type ThresholdProfile = 'CONSERVATIVE' | 'ADAPTIVE' | 'SCALP_AGGRESSIVE';

export type SignalOutcome =
  | 'OPEN'
  | 'TP1_HIT'
  | 'TP2_HIT'
  | 'TP3_HIT'
  | 'SL_HIT'
  | 'INVALIDATED'
  | 'EXPIRED'
  | 'NOT_ENTERED';

export interface QualificationGateItem {
  id: string;
  label: string;
  passed: boolean;
  detail: string;
}

export interface RiskManagementConfig {
  accountBalanceUsd: number;
  riskPerTradePct: number;
  maxDailyLossPct: number;
  maxOpenPositions: number;
  maxSpreadUsd: number;
  maxSpreadAtrRatio: number;
  maxSlippageUsd: number;
  minRiskReward: number;
  minTargetPips: number;
  signalExpirySeconds: number;
  atrSlMultiplier: number;
  tp1R: number;
  tp2R: number;
  tp3R: number;
  thresholdProfile: ThresholdProfile;
  requireCandleClose: boolean;
}

export const DEFAULT_RISK_CONFIG: RiskManagementConfig = {
  accountBalanceUsd: 10_000,
  riskPerTradePct: 1.0,
  maxDailyLossPct: 3.0,
  maxOpenPositions: 2,
  maxSpreadUsd: 0.6,
  maxSpreadAtrRatio: 0.45,
  maxSlippageUsd: 0.35,
  minRiskReward: 1.5,
  minTargetPips: 40,
  signalExpirySeconds: 90,
  atrSlMultiplier: 1.4,
  tp1R: 1.0,
  tp2R: 2.0,
  tp3R: 3.0,
  thresholdProfile: 'ADAPTIVE',
  requireCandleClose: true,
};

export interface NewsBlackoutConfig {
  enabled: boolean;
  preEventMinutes: number;
  postEventMinutes: number;
  minimumImportance: 'high' | 'medium';
  currencies: string[];
}

export const DEFAULT_NEWS_BLACKOUT_CONFIG: NewsBlackoutConfig = {
  enabled: true,
  preEventMinutes: 15,
  postEventMinutes: 15,
  minimumImportance: 'high',
  currencies: ['USD'],
};

export interface NewsBlackoutStatus {
  active: boolean;
  reason: string | null;
  triggerEvent: EconomicCalendarEvent | null;
  minutesRemaining: number | null;
  nextUpcomingEvent: EconomicCalendarEvent | null;
  minutesToNextEvent: number | null;
}

export interface MarketPowerBreakdown {
  buyPowerPct: number;
  sellPowerPct: number;
  netAdvantagePct: number;
  advantageLabel: 'BUY ADVANTAGE' | 'SELL ADVANTAGE' | 'NO CLEAR ADVANTAGE';
  confluenceScore: number; // 0..10
  adaptiveThreshold: number; // 0..10
  regime: MarketRegime;
  mtfScore: number; // -100..+100
  mtfAlignedCount: number;
  mtfTotalCount: number;
  familyScores: Array<{
    family: string;
    bias: AnalysisBias;
    weight: number;
    contribution: number;
  }>;
}

export interface SignalDecisionSnapshot {
  id: string;
  alertId: string;
  timestamp: string;
  barTime: number;
  barOpenTime: string;
  expiresAt: string | null;
  timeframe: TimeframeKey;
  decision: SignalDecision;
  buttonState: SignalButtonState;
  marketPower: MarketPowerBreakdown;
  entryPrice: number | null;
  stopLoss: number | null;
  tp1: number | null;
  tp2: number | null;
  tp3: number | null;
  slDistanceUsd: number | null;
  pipConvention: string;
  projectedMovePips: number;
  stopLossPips: number | null;
  tp1Pips: number | null;
  tp2Pips: number | null;
  tp3Pips: number | null;
  riskRewardTp1: number | null;
  riskRewardTp2: number | null;
  riskRewardTp3: number | null;
  recommendedLots: number | null;
  riskUsd: number | null;
  spreadUsd: number | null;
  quoteAgeMs: number | null;
  volatilityLabel: string;
  qualificationChecklist: QualificationGateItem[];
  rationale: string[];
  invalidationCondition: string;
  blockedReasons: string[];
  blackoutStatus: NewsBlackoutStatus;
  mtfSummary: MultiTimeframeIndicatorRow[];
}

export interface SignalAuditRecord {
  id: string;
  timestamp: string;
  barTime: number;
  barOpenTime: string;
  timeframe: TimeframeKey;
  decision: SignalDecision;
  entryPrice: number | null;
  stopLoss: number | null;
  tp1: number | null;
  tp2: number | null;
  tp3: number | null;
  recommendedLots: number | null;
  riskUsd: number | null;
  buyPowerPct: number;
  sellPowerPct: number;
  confluenceScore: number;
  adaptiveThreshold: number;
  regime: MarketRegime;
  rationale: string[];
  invalidationCondition: string;
  blockedReasons: string[];
  outcome: SignalOutcome;
  outcomeUpdatedAt: string | null;
  exitPrice: number | null;
  realizedPnlUsd: number | null;
  realizedR: number | null;
  source: 'LIVE_ENGINE';
}

export type Mt5ExecutionMode = 'DEMO' | 'LIVE_EA';

export interface Mt5ControlSettings {
  executionMode: Mt5ExecutionMode;
  signalAlertsEnabled: boolean;
  autoExecutionEnabled: boolean;
  emergencyStop: boolean;
  brokerName: string;
  symbol: string;
  leverage: number;
  contractSizeOz: number;
}

export interface Mt5Position {
  ticketId: string;
  alertId: string;
  side: 'BUY' | 'SELL';
  lots: number;
  entryPrice: number;
  stopLoss: number;
  takeProfit: number;
  openedAt: string;
  mode: Mt5ExecutionMode;
  status: 'OPEN' | 'CLOSED';
  unrealizedPnlUsd: number;
  closedAt?: string | null;
  closePrice?: number | null;
  realizedPnlUsd?: number | null;
}

export interface Mt5ExecutionReceipt {
  id: string;
  timestamp: string;
  alertId: string;
  side: 'BUY' | 'SELL';
  mode: Mt5ExecutionMode;
  status: 'FILLED_DEMO' | 'QUEUED_FOR_EA' | 'FILLED_MT5' | 'REJECTED';
  ticketId: string | null;
  requestedLots: number;
  executedPrice: number | null;
  stopLoss: number;
  takeProfit: number;
  spreadUsd: number | null;
  slippageUsd: number | null;
  message: string;
}

export interface Mt5BridgeStatus {
  settings: Mt5ControlSettings;
  eaConnected: boolean;
  eaLastHeartbeatAt: string | null;
  eaAccountLogin: string | null;
  eaAccountServer: string | null;
  eaBid: number | null;
  eaAsk: number | null;
  eaBalanceUsd: number;
  eaEquityUsd: number;
  eaFreeMarginUsd: number;
  demoBalanceUsd: number;
  demoEquityUsd: number;
  demoFreeMarginUsd: number;
  openPositions: Mt5Position[];
  recentReceipts: Mt5ExecutionReceipt[];
  pendingEaOrdersCount: number;
}

export type ExecutionEngineMode = 'ANDROID_UI_AUTOMATION' | 'MT5_EA_VPS';

export type MobileAgentScreenType =
  | 'UNKNOWN'
  | 'HOME_OR_OTHER_APP'
  | 'LOGIN_OR_LOCKED'
  | 'QUOTES'
  | 'CHART'
  | 'NEW_ORDER'
  | 'TRADE_POSITIONS'
  | 'HISTORY'
  | 'DIALOG_RESULT';

export type MobileAgentStepName =
  | 'IDLE'
  | 'LAUNCH_MT5'
  | 'IDENTIFY_ACCOUNT'
  | 'NAVIGATE_XAUUSD'
  | 'READ_MT5_QUOTES'
  | 'OPEN_ORDER_SCREEN'
  | 'SELECT_SIDE_AND_PARAMS'
  | 'SUBMIT_ORDER'
  | 'VERIFY_EXECUTION_RESULT'
  | 'MONITOR_POSITIONS'
  | 'RECONCILE_UNCERTAIN_ORDER'
  | 'EMERGENCY_STOPPED'
  | 'PAUSED_DISCONNECTED';

export interface MobileAgentUiNode {
  text: string;
  resourceId?: string;
  className?: string;
  clickable?: boolean;
  editable?: boolean;
  bounds?: { left: number; top: number; right: number; bottom: number };
}

export interface MobileAgentObservation {
  observedAt: string;
  source: 'ACCESSIBILITY_PLUS_GEMINI_VISION' | 'ACCESSIBILITY_ONLY' | 'MANUAL_VERIFICATION';
  detectedAppPackage: string | null;
  screenType: MobileAgentScreenType;
  accountLabel: string | null;
  accountType: 'DEMO' | 'REAL' | 'UNKNOWN';
  symbolVisible: string | null;
  visibleBid: number | null;
  visibleAsk: number | null;
  visibleSpreadUsd: number | null;
  visibleVolumeText: string | null;
  visibleSlText: string | null;
  visibleTpText: string | null;
  orderResultText: string | null;
  ticketNumberVisible: string | null;
  openPositionSummary: string | null;
  safetyAlert: string | null;
  warnings: string[];
}

export interface MobileAgentActionCommand {
  commandId: string;
  issuedAt: string;
  expiresAt: string;
  step: MobileAgentStepName;
  actionType:
    | 'LAUNCH_PACKAGE'
    | 'TAP_TARGET'
    | 'INPUT_TEXT'
    | 'NAVIGATE_TAB'
    | 'READ_ONLY_OBSERVE'
    | 'ABORT_EMERGENCY';
  targetPackage?: string;
  targetLabel?: string;
  targetBounds?: { x: number; y: number };
  inputValue?: string;
  side?: 'BUY' | 'SELL';
  alertId?: string;
  requiresPostActionVerification: boolean;
  rationale: string;
}

export interface UncertainOrderRecord {
  id: string;
  alertId: string;
  side: 'BUY' | 'SELL';
  lots: number;
  requestedPrice: number;
  stopLoss: number;
  takeProfit: number;
  createdAt: string;
  reason: string;
  reconciliationStatus: 'PENDING_VERIFICATION' | 'CONFIRMED_FILLED' | 'CONFIRMED_NOT_PLACED';
  resolvedTicketId: string | null;
  resolvedAt: string | null;
}

export interface MobileAgentDemoTestItem {
  id: string;
  label: string;
  status: 'UNTESTED' | 'PASSED' | 'FAILED';
  lastCheckedAt: string | null;
  detail: string;
}

export interface MobileAgentAuditEntry {
  id: string;
  timestamp: string;
  step: MobileAgentStepName;
  outcome: 'INFO' | 'VERIFIED' | 'BLOCKED' | 'ERROR';
  message: string;
}

export interface MobileAgentStatus {
  preferredExecutionMode: ExecutionEngineMode;
  agentArmed: boolean;
  safetyMode: 'DEMO' | 'LIVE_AUTHORIZED';
  autoExecutePhoneOrders: boolean;
  emergencyStop: boolean;
  currentStep: MobileAgentStepName;
  deviceConnected: boolean;
  deviceLastHeartbeatAt: string | null;
  deviceModel: string | null;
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
  lastObservation: MobileAgentObservation | null;
  pendingCommand: MobileAgentActionCommand | null;
  uncertainOrders: UncertainOrderRecord[];
  activeExecutionAlertId: string | null;
  demoChecklist: MobileAgentDemoTestItem[];
  auditLog: MobileAgentAuditEntry[];
}

