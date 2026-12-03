import { z } from 'zod';
import type { TimeframeKey } from './marketTypes.ts';
import type { SignalDecision } from './signalTypes.ts';

export type AiProviderId = 'groq' | 'huggingface';
export type ProviderHealthStatus =
  | 'connected'
  | 'invalid_key'
  | 'rate_limited'
  | 'degraded'
  | 'offline'
  | 'disabled';
export type AiDirection = 'BUY' | 'SELL' | 'WAIT';

export const AiModelResponseSchema = z.object({
  direction: z.enum(['BUY', 'SELL', 'WAIT']),
  reasoningSummary: z.string().min(4).max(1500),
  supportingEvidence: z.array(z.string().max(300)).max(12).default([]),
  contradictoryEvidence: z.array(z.string().max(300)).max(12).default([]),
  invalidatingConditions: z.array(z.string().max(300)).max(10).default([]),
  suggestedEntryZone: z.string().max(120).nullable().default(null),
  suggestedStopLoss: z.number().finite().positive().nullable().default(null),
  suggestedTakeProfitLevels: z.array(z.number().finite().positive()).max(5).default([]),
  estimatedTargetDistancePips: z.number().finite().nonnegative().nullable().default(null),
  relevantTimeframe: z.string().max(24).default('M1'),
  dataTimestamp: z.string().max(64).default(''),
  missingInformation: z.array(z.string().max(240)).max(10).default([]),
});

export type AiModelRawResponse = z.infer<typeof AiModelResponseSchema>;

export interface AiStructuredAssessment extends AiModelRawResponse {
  provider: AiProviderId;
  modelIdentifier: string;
  providerRoute?: string | null;
  evaluatedAt: string;
  latencyMs: number;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  estimatedCostUsd: number;
  rawJsonValid: boolean;
  isProbabilityClaim: false;
  error?: string | null;
}

export interface ModelCatalogEntry {
  id: string;
  provider: AiProviderId;
  ownedBy?: string;
  contextWindow?: number | null;
  inferenceProviders?: string[];
  supportsStructuredJson?: boolean;
  suitableForGoldAnalysis: boolean;
  historicalValidated?: boolean;
  historicalNotes?: string;
}

export interface GroqProviderConfig {
  enabled: boolean;
  modelId: string;
  temperature: number;
  maxTokens: number;
  timeoutMs: number;
}

export interface HuggingFaceProviderConfig {
  enabled: boolean;
  modelId: string;
  providerPreference: string;
  temperature: number;
  maxTokens: number;
  timeoutMs: number;
  allowUnvalidatedModel: boolean;
}

export interface MultiAiConfig {
  groq: GroqProviderConfig;
  huggingface: HuggingFaceProviderConfig;
  primaryProvider: AiProviderId;
  secondaryProvider: AiProviderId;
  analysisIntervalMs: number;
  minScoreForDeepAnalysis: number;
  enableProviderFallback: boolean;
  cooldownOnRateLimitMs: number;
  maxRetries: number;
  requireAgreementForTrade: boolean;
}

export const DEFAULT_MULTI_AI_CONFIG: MultiAiConfig = {
  groq: {
    enabled: true,
    modelId: '',
    temperature: 0.15,
    maxTokens: 900,
    timeoutMs: 12_000,
  },
  huggingface: {
    enabled: true,
    modelId: '',
    providerPreference: 'auto',
    temperature: 0.2,
    maxTokens: 900,
    timeoutMs: 16_000,
    allowUnvalidatedModel: true,
  },
  primaryProvider: 'groq',
  secondaryProvider: 'huggingface',
  analysisIntervalMs: 45_000,
  minScoreForDeepAnalysis: 5.5,
  enableProviderFallback: true,
  cooldownOnRateLimitMs: 30_000,
  maxRetries: 2,
  requireAgreementForTrade: true,
};

export type VoiceLanguage = 'en' | 'sw';
export type VoiceGenderPreference = 'any' | 'male' | 'female';
export type VoiceDetailLevel = 'QUICK' | 'DETAILED';

export interface VoiceSettingsConfig {
  enabled: boolean;
  voiceGender: VoiceGenderPreference;
  language: VoiceLanguage;
  detailLevel: VoiceDetailLevel;
  speed: number;
  volume: number;
  beepFrequencyHz: number;
  repetitions: number;
  soundAlertsEnabled: boolean;
  vibrationEnabled: boolean;
  quietHoursEnabled: boolean;
  quietHoursStart: string;
  quietHoursEnd: string;
  announceConfirmedSignals: boolean;
  announceInvalidated: boolean;
  announceExpired: boolean;
  announceTradeExecuted: boolean;
  announceTradeRejected: boolean;
  announceSlTpHits: boolean;
  announceConnectionLost: boolean;
}

export const DEFAULT_VOICE_SETTINGS: VoiceSettingsConfig = {
  enabled: true,
  voiceGender: 'any',
  language: 'en',
  detailLevel: 'QUICK',
  speed: 1.0,
  volume: 1.0,
  beepFrequencyHz: 960,
  repetitions: 2,
  soundAlertsEnabled: true,
  vibrationEnabled: true,
  quietHoursEnabled: false,
  quietHoursStart: '23:00',
  quietHoursEnd: '06:00',
  announceConfirmedSignals: true,
  announceInvalidated: true,
  announceExpired: true,
  announceTradeExecuted: true,
  announceTradeRejected: true,
  announceSlTpHits: true,
  announceConnectionLost: true,
};

export type VoiceEventType =
  | 'BUY_CONFIRMED'
  | 'SELL_CONFIRMED'
  | 'SIGNAL_INVALIDATED'
  | 'SIGNAL_EXPIRED'
  | 'TRADE_EXECUTED'
  | 'TRADE_REJECTED'
  | 'SL_HIT'
  | 'TP_HIT'
  | 'CONNECTION_LOST';

export interface VoiceAnnouncementEvent {
  id: string;
  type: VoiceEventType;
  timestamp: string;
  timeframe: TimeframeKey;
  symbol: 'XAUUSD';
  decision: SignalDecision;
  entryPrice: number | null;
  stopLoss: number | null;
  takeProfit: number | null;
  projectedPips: number | null;
  qualityScore: number | null;
  ticketId: string | null;
  reason: string;
  mt5ConfirmedOnly: boolean;
}

export interface ProviderRuntimeMetrics {
  provider: AiProviderId;
  keyConfigured: boolean;
  status: ProviderHealthStatus;
  lastCheckedAt: string | null;
  lastSuccessAt: string | null;
  lastLatencyMs: number | null;
  avgLatencyMs: number | null;
  requestCount: number;
  successCount: number;
  errorCount: number;
  rateLimitCount: number;
  cooldownUntil: string | null;
  totalPromptTokens: number;
  totalCompletionTokens: number;
  totalTokens: number;
  estimatedTotalCostUsd: number;
  activeModelId: string | null;
  lastError: string | null;
  availableModelsCount: number;
}

export interface DisagreementRecord {
  id: string;
  timestamp: string;
  timeframe: TimeframeKey;
  quantDecision: SignalDecision;
  groqDirection: AiDirection | null;
  huggingfaceDirection: AiDirection | null;
  finalDecision: SignalDecision;
  reason: string;
}

export interface HistoricalModelValidationResult {
  provider: AiProviderId;
  modelId: string;
  testedAt: string;
  passed: boolean;
  schemaValid: boolean;
  latencyMs: number;
  directionReturned: AiDirection | null;
  notes: string;
}

export type CredentialSource = 'env' | 'vault' | 'none';

export interface CredentialStatusEntry {
  provider: AiProviderId;
  configured: boolean;
  source: CredentialSource;
  maskedKey: string | null;
  status: ProviderHealthStatus;
  updatedAt: string | null;
  rotatedCount: number;
  lastValidatedAt: string | null;
  validationNote: string | null;
}

export interface UsageQuotaPolicy {
  maxRequestsPerMinutePerUser: number;
  maxDailyAiCallsPerUser: number;
  activeUsersTracked: number;
  totalCallsToday: number;
}

export interface AdminAuthStatus {
  passcodeConfiguredViaEnv: boolean;
  needsFirstRunClaim: boolean;
  authenticated: boolean;
  expiresAt: string | null;
}

export type OverlayOperationMode = 'SIGNAL_MODE' | 'TRADING_MODE';
export type FloatingPanelSize = 'COMPACT' | 'STANDARD' | 'LARGE';

export interface AndroidOverlaySettings {
  floatingModeEnabled: boolean;
  backgroundMonitoringEnabled: boolean;
  overlayOperationMode: OverlayOperationMode;
  panelSize: FloatingPanelSize;
  panelTransparency: number;
  autoReconnectEnabled: boolean;
  updatedAt: string;
}

export const DEFAULT_ANDROID_OVERLAY_SETTINGS: AndroidOverlaySettings = {
  floatingModeEnabled: false,
  backgroundMonitoringEnabled: false,
  overlayOperationMode: 'SIGNAL_MODE',
  panelSize: 'STANDARD',
  panelTransparency: 0.9,
  autoReconnectEnabled: true,
  updatedAt: new Date(0).toISOString(),
};

export interface MultiAiOrchestratorSnapshot {
  evaluatedAt: string | null;
  contextHash: string | null;
  triggerReason: string | null;
  timeframe: TimeframeKey;
  quantDecision: SignalDecision;
  finalDecision: SignalDecision;
  finalBlockedReasons: string[];
  disagreementDetected: boolean;
  disagreementNote: string | null;
  signalExpiredDuringAi: boolean;
  groqAssessment: AiStructuredAssessment | null;
  huggingfaceAssessment: AiStructuredAssessment | null;
  config: MultiAiConfig;
  voiceSettings: VoiceSettingsConfig;
  providers: {
    groq: ProviderRuntimeMetrics;
    huggingface: ProviderRuntimeMetrics;
  };
  catalogs: {
    groq: ModelCatalogEntry[];
    huggingface: ModelCatalogEntry[];
  };
  disagreementHistory: DisagreementRecord[];
  historicalValidations: HistoricalModelValidationResult[];
  recentVoiceEvents: VoiceAnnouncementEvent[];
  disclosure: string;
}
