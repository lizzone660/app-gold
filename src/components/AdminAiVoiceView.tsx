import {
  Activity,
  AlertTriangle,
  BrainCircuit,
  CheckCircle2,
  Cpu,
  KeyRound,
  Layers,
  Lock,
  Play,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Square,
  Unlock,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import type { ConnectionHealth, TimeframeKey } from '../shared/marketTypes';
import {
  DEFAULT_ANDROID_OVERLAY_SETTINGS,
  DEFAULT_MULTI_AI_CONFIG,
  DEFAULT_VOICE_SETTINGS,
  type AdminAuthStatus,
  type AiProviderId,
  type AiStructuredAssessment,
  type AndroidOverlaySettings,
  type CredentialStatusEntry,
  type FloatingPanelSize,
  type MultiAiConfig,
  type MultiAiOrchestratorSnapshot,
  type OverlayOperationMode,
  type ProviderHealthStatus,
  type UsageQuotaPolicy,
  type VoiceSettingsConfig,
} from '../shared/multiAiTypes';
import type { MobileAgentStatus, SignalDecisionSnapshot } from '../shared/signalTypes';
import { formatClockTime } from '../utils/marketFormat';
import { voiceSignalEngine } from '../utils/voiceSignalEngine';

interface AdminAiVoiceViewProps {
  timeframe: TimeframeKey;
  timeMode: 'local' | 'utc';
  snapshot: MultiAiOrchestratorSnapshot | null;
  health: ConnectionHealth | null;
  mobileAgentStatus: MobileAgentStatus | null;
  signalSnapshot: SignalDecisionSnapshot | null;
  androidOverlaySettings: AndroidOverlaySettings;
  adminAuthStatus: AdminAuthStatus;
  credentialStatuses: {
    groq: CredentialStatusEntry;
    huggingface: CredentialStatusEntry;
  } | null;
  quotaPolicy: UsageQuotaPolicy | null;
  onSaveMultiAiConfig: (partial: Partial<MultiAiConfig>) => Promise<MultiAiConfig>;
  onSaveVoiceSettings: (partial: Partial<VoiceSettingsConfig>) => Promise<VoiceSettingsConfig>;
  onEvaluateNow: (tf: TimeframeKey, force: boolean) => Promise<MultiAiOrchestratorSnapshot>;
  onTestProvider: (
    provider: AiProviderId,
    evaluateHistorical?: boolean
  ) => Promise<{ testResult?: { ok?: boolean; error?: string; modelsCount?: number } }>;
  onRefreshCatalogs: () => Promise<MultiAiOrchestratorSnapshot>;
  onUpdateAndroidOverlaySettings: (
    partial: Partial<AndroidOverlaySettings>
  ) => Promise<AndroidOverlaySettings>;
  onClaimAdminPasscode: (passcode: string) => Promise<void>;
  onLoginAdmin: (passcode: string) => Promise<void>;
  onLogoutAdmin: () => Promise<void>;
  onSaveApiCredential: (
    provider: AiProviderId,
    secretKey: string,
    isRotation?: boolean
  ) => Promise<void>;
  onRevokeApiCredential: (provider: AiProviderId) => Promise<void>;
  onTestApiCredential: (
    provider: AiProviderId
  ) => Promise<{ testResult?: { ok?: boolean; error?: string; modelsCount?: number } }>;
  onUpdateQuotaPolicy: (partial: {
    maxRequestsPerMinutePerUser?: number;
    maxDailyAiCallsPerUser?: number;
  }) => Promise<UsageQuotaPolicy>;
}

function statusDotColor(status: ProviderHealthStatus): string {
  switch (status) {
    case 'connected':
      return 'bg-[#10B981]';
    case 'degraded':
    case 'rate_limited':
      return 'bg-[#F59E0B]';
    case 'invalid_key':
    case 'offline':
      return 'bg-[#EF4444]';
    case 'disabled':
      return 'bg-neutral-500';
  }
}

function statusTextColor(status: ProviderHealthStatus): string {
  switch (status) {
    case 'connected':
      return 'text-[#10B981]';
    case 'degraded':
    case 'rate_limited':
      return 'text-[#F59E0B]';
    case 'invalid_key':
    case 'offline':
      return 'text-[#EF4444]';
    case 'disabled':
      return 'text-neutral-500';
  }
}

function formatProviderStatusLabel(status: ProviderHealthStatus): string {
  switch (status) {
    case 'connected':
      return 'CONNECTED';
    case 'invalid_key':
      return 'INVALID KEY';
    case 'rate_limited':
      return 'RATE LIMITED';
    case 'degraded':
      return 'DEGRADED';
    case 'offline':
      return 'OFFLINE';
    case 'disabled':
      return 'DISABLED';
  }
}

function AssessmentColumn({
  title,
  assessment,
  timeMode,
}: {
  title: string;
  assessment: AiStructuredAssessment | null;
  timeMode: 'local' | 'utc';
}) {
  return (
    <div className="rounded-lg border border-white/10 bg-[#090B0F] p-3.5 space-y-2.5">
      <div className="flex items-center justify-between gap-2 border-b border-white/8 pb-2">
        <span className="text-xs font-semibold text-neutral-100">{title}</span>
        <span
          className={`font-tabular text-xs font-bold ${
            assessment?.direction === 'BUY'
              ? 'text-[#10B981]'
              : assessment?.direction === 'SELL'
                ? 'text-[#EF4444]'
                : 'text-neutral-400'
          }`}
        >
          {assessment?.direction ?? 'NOT RUN'}
        </span>
      </div>

      {!assessment ? (
        <p className="text-xs text-neutral-500">
          No assessment recorded yet. Click Run Multi-AI Evaluation or wait for live context update.
        </p>
      ) : (
        <div className="space-y-2 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 font-tabular text-[11px] text-neutral-400">
            <span className="truncate max-w-[180px]" title={assessment.modelIdentifier}>
              {assessment.modelIdentifier}
            </span>
            <span>
              {assessment.latencyMs}ms · {assessment.totalTokens} tok
            </span>
          </div>

          {assessment.error ? (
            <div className="text-xs text-[#FCA5A5] break-words">{assessment.error}</div>
          ) : (
            <p className="text-neutral-200 leading-relaxed">{assessment.reasoningSummary}</p>
          )}

          {assessment.supportingEvidence.length > 0 && (
            <div>
              <div className="text-[10px] uppercase tracking-wider text-[#10B981] font-semibold">
                Supporting
              </div>
              <ul className="mt-1 space-y-0.5 text-[11px] text-neutral-300 list-disc pl-4">
                {assessment.supportingEvidence.slice(0, 3).map((item, idx) => (
                  <li key={`${idx}-${item.slice(0, 20)}`}>{item}</li>
                ))}
              </ul>
            </div>
          )}

          {assessment.contradictoryEvidence.length > 0 && (
            <div>
              <div className="text-[10px] uppercase tracking-wider text-[#F59E0B] font-semibold">
                Contradictions
              </div>
              <ul className="mt-1 space-y-0.5 text-[11px] text-neutral-300 list-disc pl-4">
                {assessment.contradictoryEvidence.slice(0, 3).map((item, idx) => (
                  <li key={`${idx}-${item.slice(0, 20)}`}>{item}</li>
                ))}
              </ul>
            </div>
          )}

          <div className="pt-1 border-t border-white/6 flex items-center justify-between text-[11px] font-tabular text-neutral-500">
            <span>Target: {assessment.estimatedTargetDistancePips ?? '—'}p</span>
            <span>{formatClockTime(assessment.evaluatedAt, timeMode)}</span>
          </div>
        </div>
      )}
    </div>
  );
}

export function AdminAiVoiceView({
  timeframe,
  timeMode,
  snapshot,
  health,
  mobileAgentStatus,
  signalSnapshot,
  androidOverlaySettings,
  adminAuthStatus,
  credentialStatuses,
  quotaPolicy,
  onSaveMultiAiConfig,
  onSaveVoiceSettings,
  onEvaluateNow,
  onTestProvider,
  onRefreshCatalogs,
  onUpdateAndroidOverlaySettings,
  onClaimAdminPasscode,
  onLoginAdmin,
  onLogoutAdmin,
  onSaveApiCredential,
  onRevokeApiCredential,
  onTestApiCredential,
  onUpdateQuotaPolicy,
}: AdminAiVoiceViewProps) {
  const [aiDraft, setAiDraft] = useState<MultiAiConfig>(() => ({
    ...DEFAULT_MULTI_AI_CONFIG,
    ...(snapshot?.config ?? {}),
    groq: { ...DEFAULT_MULTI_AI_CONFIG.groq, ...(snapshot?.config?.groq ?? {}) },
    huggingface: {
      ...DEFAULT_MULTI_AI_CONFIG.huggingface,
      ...(snapshot?.config?.huggingface ?? {}),
    },
  }));
  const [voiceDraft, setVoiceDraft] = useState<VoiceSettingsConfig>(() => ({
    ...DEFAULT_VOICE_SETTINGS,
    ...(snapshot?.voiceSettings ?? {}),
  }));
  const [overlayDraft, setOverlayDraft] = useState<AndroidOverlaySettings>(() => ({
    ...DEFAULT_ANDROID_OVERLAY_SETTINGS,
    ...androidOverlaySettings,
  }));

  const [evaluating, setEvaluating] = useState(false);
  const [refreshingCatalogs, setRefreshingCatalogs] = useState(false);
  const [testingProvider, setTestingProvider] = useState<AiProviderId | null>(null);
  const [savingAi, setSavingAi] = useState(false);
  const [savingVoice, setSavingVoice] = useState(false);
  const [savingOverlay, setSavingOverlay] = useState(false);

  // Admin RBAC & Encrypted Credential Vault form states (kept ephemeral in React memory)
  const [adminPasscodeInput, setAdminPasscodeInput] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [groqKeyInput, setGroqKeyInput] = useState('');
  const [hfTokenInput, setHfTokenInput] = useState('');
  const [credBusy, setCredBusy] = useState<AiProviderId | null>(null);
  const [rpmLimitInput, setRpmLimitInput] = useState(quotaPolicy?.maxRequestsPerMinutePerUser ?? 20);
  const [dailyQuotaInput, setDailyQuotaInput] = useState(quotaPolicy?.maxDailyAiCallsPerUser ?? 250);
  const [savingQuota, setSavingQuota] = useState(false);

  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    if (snapshot?.config) {
      setAiDraft({
        ...DEFAULT_MULTI_AI_CONFIG,
        ...snapshot.config,
        groq: { ...DEFAULT_MULTI_AI_CONFIG.groq, ...(snapshot.config.groq ?? {}) },
        huggingface: {
          ...DEFAULT_MULTI_AI_CONFIG.huggingface,
          ...(snapshot.config.huggingface ?? {}),
        },
      });
    }
  }, [snapshot?.config]);

  useEffect(() => {
    if (snapshot?.voiceSettings) {
      setVoiceDraft({
        ...DEFAULT_VOICE_SETTINGS,
        ...snapshot.voiceSettings,
      });
    }
  }, [snapshot?.voiceSettings]);

  useEffect(() => {
    setOverlayDraft({
      ...DEFAULT_ANDROID_OVERLAY_SETTINGS,
      ...androidOverlaySettings,
    });
  }, [androidOverlaySettings]);

  useEffect(() => {
    if (quotaPolicy) {
      setRpmLimitInput(quotaPolicy.maxRequestsPerMinutePerUser);
      setDailyQuotaInput(quotaPolicy.maxDailyAiCallsPerUser);
    }
  }, [quotaPolicy]);

  const groqMetrics = snapshot?.providers.groq;
  const hfMetrics = snapshot?.providers.huggingface;
  const groqModels = snapshot?.catalogs.groq ?? [];
  const hfModels = snapshot?.catalogs.huggingface ?? [];

  const handleSaveAi = async () => {
    setSavingAi(true);
    setFeedback(null);
    try {
      await onSaveMultiAiConfig(aiDraft);
      setFeedback({ ok: true, text: 'Multi-AI orchestrator configuration saved to server.' });
    } catch (err) {
      setFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'Failed to save Multi-AI configuration',
      });
    } finally {
      setSavingAi(false);
    }
  };

  const handleSaveVoice = async (override?: Partial<VoiceSettingsConfig>) => {
    const next = override ? { ...voiceDraft, ...override } : voiceDraft;
    if (override) setVoiceDraft(next);
    setSavingVoice(true);
    setFeedback(null);
    try {
      await onSaveVoiceSettings(next);
      setFeedback({ ok: true, text: 'Voice Signal Engine settings saved and synced.' });
    } catch (err) {
      setFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'Failed to save voice settings',
      });
    } finally {
      setSavingVoice(false);
    }
  };

  const handleRunEval = async () => {
    setEvaluating(true);
    setFeedback(null);
    try {
      await onEvaluateNow(timeframe, true);
      setFeedback({ ok: true, text: `Completed live Multi-AI + Deterministic review for ${timeframe}.` });
    } catch (err) {
      setFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'Multi-AI evaluation error',
      });
    } finally {
      setEvaluating(false);
    }
  };

  const handleTestProvider = async (provider: AiProviderId, historical = true) => {
    setTestingProvider(provider);
    setFeedback(null);
    try {
      await onSaveMultiAiConfig(aiDraft);
      const res = await onTestProvider(provider, historical);
      const ok = Boolean(res.testResult?.ok);
      setFeedback({
        ok,
        text: ok
          ? `${provider.toUpperCase()} API check passed (${res.testResult?.modelsCount ?? 0} models available).`
          : res.testResult?.error ?? `${provider.toUpperCase()} health check failed.`,
      });
    } catch (err) {
      setFeedback({
        ok: false,
        text: err instanceof Error ? err.message : `Failed testing ${provider}`,
      });
    } finally {
      setTestingProvider(null);
    }
  };

  const handleRefreshCatalogs = async () => {
    setRefreshingCatalogs(true);
    setFeedback(null);
    try {
      const snap = await onRefreshCatalogs();
      setFeedback({
        ok: true,
        text: `Discovered ${snap.catalogs.groq.length} Groq chat models & ${snap.catalogs.huggingface.length} Hugging Face models.`,
      });
    } catch (err) {
      setFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'Model catalog refresh failed',
      });
    } finally {
      setRefreshingCatalogs(false);
    }
  };

  const handleAdminAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminPasscodeInput.trim()) return;
    setAuthBusy(true);
    setFeedback(null);
    try {
      if (adminAuthStatus.needsFirstRunClaim) {
        await onClaimAdminPasscode(adminPasscodeInput);
        setFeedback({
          ok: true,
          text: 'Administrator passcode set (scrypt-hashed) and session unlocked in memory.',
        });
      } else {
        await onLoginAdmin(adminPasscodeInput);
        setFeedback({ ok: true, text: 'Administrator Vault unlocked for this session.' });
      }
      setAdminPasscodeInput('');
    } catch (err) {
      setFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'Administrator authentication failed',
      });
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSaveVaultCredential = async (provider: AiProviderId, isRotation = false) => {
    const raw = provider === 'groq' ? groqKeyInput : hfTokenInput;
    if (!raw.trim()) {
      setFeedback({
        ok: false,
        text: `Paste a ${provider === 'groq' ? 'Groq API key' : 'Hugging Face token'} first.`,
      });
      return;
    }
    setCredBusy(provider);
    setFeedback(null);
    try {
      await onSaveApiCredential(provider, raw.trim(), isRotation);
      if (provider === 'groq') setGroqKeyInput('');
      else setHfTokenInput('');
      setFeedback({
        ok: true,
        text: `${provider.toUpperCase()} credential encrypted with AES-256-GCM and stored on backend. Click Test Key to verify live API connectivity.`,
      });
    } catch (err) {
      setFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'Failed to store API credential',
      });
    } finally {
      setCredBusy(null);
    }
  };

  const handleRevokeVaultCredential = async (provider: AiProviderId) => {
    setCredBusy(provider);
    setFeedback(null);
    try {
      await onRevokeApiCredential(provider);
      setFeedback({
        ok: true,
        text: `${provider.toUpperCase()} vault credential revoked. System degrades gracefully without it.`,
      });
    } catch (err) {
      setFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'Failed to revoke credential',
      });
    } finally {
      setCredBusy(null);
    }
  };

  const handleTestVaultCredential = async (provider: AiProviderId) => {
    setCredBusy(provider);
    setFeedback(null);
    try {
      const res = await onTestApiCredential(provider);
      const ok = Boolean(res.testResult?.ok);
      setFeedback({
        ok,
        text: ok
          ? `${provider.toUpperCase()} connection verified (${res.testResult?.modelsCount ?? 0} models accessible).`
          : res.testResult?.error ?? `${provider.toUpperCase()} validation failed.`,
      });
    } catch (err) {
      setFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'Credential validation failed',
      });
    } finally {
      setCredBusy(null);
    }
  };

  const handleSaveQuotas = async () => {
    setSavingQuota(true);
    setFeedback(null);
    try {
      await onUpdateQuotaPolicy({
        maxRequestsPerMinutePerUser: rpmLimitInput,
        maxDailyAiCallsPerUser: dailyQuotaInput,
      });
      setFeedback({ ok: true, text: 'Per-user AI rate limits and daily quota updated.' });
    } catch (err) {
      setFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'Quota update failed',
      });
    } finally {
      setSavingQuota(false);
    }
  };

  const handleSaveOverlay = async (override?: Partial<AndroidOverlaySettings>) => {
    const next = override ? { ...overlayDraft, ...override } : overlayDraft;
    if (override) setOverlayDraft(next);
    setSavingOverlay(true);
    setFeedback(null);
    try {
      await onUpdateAndroidOverlaySettings(next);
      setFeedback({
        ok: true,
        text: 'Android Floating Overlay & Background Monitoring settings synced over live stream.',
      });
    } catch (err) {
      setFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'Failed to update overlay settings',
      });
    } finally {
      setSavingOverlay(false);
    }
  };

  const selectedHfEntry = hfModels.find((m) => m.id === aiDraft.huggingface.modelId) ?? hfModels[0];
  const hfProvidersList = Array.from(
    new Set([
      'auto',
      'hf-inference',
      'together',
      'sambanova',
      'fireworks-ai',
      'novita',
      ...(selectedHfEntry?.inferenceProviders ?? []),
    ])
  );

  return (
    <div className="space-y-4">
      {feedback && (
        <div
          className={`rounded-lg border px-3.5 py-2.5 text-xs flex items-center gap-2 ${
            feedback.ok
              ? 'border-[#10B981]/45 bg-[#10B981]/10 text-[#A7F3D0]'
              : 'border-[#F59E0B]/45 bg-[#F59E0B]/10 text-[#FDE68A]'
          }`}
        >
          {feedback.ok ? (
            <CheckCircle2 className="h-4 w-4 shrink-0 text-[#10B981]" aria-hidden="true" />
          ) : (
            <AlertTriangle className="h-4 w-4 shrink-0 text-[#F59E0B]" aria-hidden="true" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* SECTION 1: MULTI-AI ORCHESTRATION DESK */}
      <section className="rounded-xl border gold-hairline bg-[#0D0F14] p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/8 pb-3">
          <div>
            <div className="flex items-center gap-2">
              <BrainCircuit className="h-4 w-4 text-[#E8C968]" aria-hidden="true" />
              <h2 className="font-display text-sm sm:text-base font-bold text-neutral-100">
                Multi-AI Deep Intelligence Orchestrator ({timeframe})
              </h2>
            </div>
            <p className="text-xs text-neutral-400 mt-0.5">
              Combines Quantitative Engine, Groq, and Hugging Face into a Deterministic Final Decision Engine.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleRefreshCatalogs()}
              disabled={refreshingCatalogs}
              className="px-3 py-1.5 min-h-[36px] rounded border border-white/15 bg-white/[0.03] text-xs font-medium text-neutral-200 hover:border-[#D4AF37]/40 flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshingCatalogs ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span>Refresh Model Catalogs</span>
            </button>

            <button
              type="button"
              onClick={() => void handleRunEval()}
              disabled={evaluating}
              className="px-3.5 py-1.5 min-h-[36px] rounded border border-[#D4AF37]/55 bg-[#D4AF37]/15 text-xs font-bold text-[#F5E096] hover:bg-[#D4AF37]/25 flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              <Activity className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{evaluating ? 'Analyzing...' : 'Run Multi-AI Evaluation'}</span>
            </button>
          </div>
        </div>

        {/* Deterministic Consensus Verdict Bar */}
        <div className="grid grid-cols-1 md:grid-cols-4 gap-3 font-tabular">
          <div className="rounded-lg border border-white/10 bg-[#090B0F] p-3">
            <div className="text-[11px] text-neutral-400">Quant Engine</div>
            <div className="mt-1 text-base font-bold text-neutral-100">
              {snapshot?.quantDecision ?? 'WAIT'}
            </div>
          </div>
          <div className="rounded-lg border border-white/10 bg-[#090B0F] p-3">
            <div className="text-[11px] text-neutral-400">Deterministic Final</div>
            <div
              className={`mt-1 text-base font-extrabold ${
                snapshot?.finalDecision === 'BUY'
                  ? 'text-[#10B981]'
                  : snapshot?.finalDecision === 'SELL'
                    ? 'text-[#EF4444]'
                    : 'text-[#F5E096]'
              }`}
            >
              {snapshot?.finalDecision ?? 'WAIT'}
            </div>
          </div>
          <div className="rounded-lg border border-white/10 bg-[#090B0F] p-3">
            <div className="text-[11px] text-neutral-400">Consensus Status</div>
            <div
              className={`mt-1 text-xs font-bold ${
                snapshot?.disagreementDetected ? 'text-[#F59E0B]' : 'text-[#10B981]'
              }`}
            >
              {snapshot?.disagreementDetected ? 'DISAGREEMENT -> WAIT' : 'ALIGNED / GATED'}
            </div>
          </div>
          <div className="rounded-lg border border-white/10 bg-[#090B0F] p-3">
            <div className="text-[11px] text-neutral-400">Last Orchestrator Run</div>
            <div className="mt-1 text-xs font-medium text-neutral-200">
              {snapshot?.evaluatedAt ? formatClockTime(snapshot.evaluatedAt, timeMode) : 'Pending'}
            </div>
          </div>
        </div>

        {(snapshot?.disagreementNote || snapshot?.signalExpiredDuringAi || (snapshot?.finalBlockedReasons?.length ?? 0) > 0) && (
          <div className="rounded-lg border border-[#F59E0B]/35 bg-[#F59E0B]/8 p-3 text-xs text-[#FDE68A] space-y-1">
            {snapshot?.disagreementNote && <div className="font-semibold">{snapshot.disagreementNote}</div>}
            {snapshot?.signalExpiredDuringAi && (
              <div className="font-semibold text-[#FCA5A5]">
                Signal expired before AI response completed — execution safely blocked.
              </div>
            )}
            {snapshot?.finalBlockedReasons.slice(0, 3).map((reason) => (
              <div key={reason} className="text-neutral-300">
                • {reason}
              </div>
            ))}
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          <AssessmentColumn
            title="Groq Fast Inference Analyst"
            assessment={snapshot?.groqAssessment ?? null}
            timeMode={timeMode}
          />
          <AssessmentColumn
            title="Hugging Face Inference Analyst"
            assessment={snapshot?.huggingfaceAssessment ?? null}
            timeMode={timeMode}
          />
        </div>

        <div className="text-[11px] text-neutral-500 border-t border-white/6 pt-2">
          {snapshot?.disclosure ??
            'AI assessments interpret observed data only and never represent win probability or guaranteed profit.'}
        </div>
      </section>

      {/* SECTION 2: ADMIN AI CONFIGURATION DASHBOARD */}
      <section className="rounded-xl border gold-hairline bg-[#0D0F14] p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/8 pb-3">
          <div className="flex items-center gap-2">
            <Cpu className="h-4 w-4 text-[#E8C968]" aria-hidden="true" />
            <div>
              <h3 className="font-display text-sm font-bold text-neutral-100">
                Admin AI Provider &amp; Orchestration Settings
              </h3>
              <p className="text-xs text-neutral-400">
                API keys (`GROQ_API_KEY`, `HF_TOKEN`) remain strictly on the Node.js server.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void handleSaveAi()}
            disabled={savingAi}
            className="px-3.5 py-1.5 min-h-[36px] rounded border border-[#10B981]/50 bg-[#10B981]/15 text-xs font-bold text-[#6EE7B7] hover:bg-[#10B981]/25 cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
          >
            {savingAi ? 'Saving...' : 'Save AI Config'}
          </button>
        </div>

        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          {/* Groq Card */}
          <div className="rounded-lg border border-white/10 bg-[#090B0F] p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span
                  className={`h-2 w-2 rounded-full ${statusDotColor(groqMetrics?.status ?? 'offline')}`}
                />
                <span className="text-xs font-bold text-neutral-100">Groq OpenAI-Compatible API</span>
                <span
                  className={`text-[11px] font-semibold uppercase ${statusTextColor(
                    groqMetrics?.status ?? 'offline'
                  )}`}
                >
                  {formatProviderStatusLabel(groqMetrics?.status ?? 'offline')}
                </span>
              </div>

              <label className="flex items-center gap-1.5 text-xs text-neutral-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={aiDraft.groq.enabled}
                  onChange={(e) =>
                    setAiDraft((prev) => ({
                      ...prev,
                      groq: { ...prev.groq, enabled: e.target.checked },
                    }))
                  }
                />
                <span>Enabled</span>
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
              <label className="space-y-1 sm:col-span-2">
                <span className="text-[11px] text-neutral-400">Groq Model ID (Live /models Catalog)</span>
                <select
                  value={aiDraft.groq.modelId}
                  onChange={(e) =>
                    setAiDraft((prev) => ({
                      ...prev,
                      groq: { ...prev.groq, modelId: e.target.value },
                    }))
                  }
                  className="w-full rounded border border-white/15 bg-[#0D0F14] px-2.5 py-2 text-xs text-neutral-100"
                >
                  <option value="">Auto-select best active chat model</option>
                  {groqModels.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.id} ({m.contextWindow ? `${Math.round(m.contextWindow / 1000)}k ctx` : m.ownedBy})
                    </option>
                  ))}
                </select>
              </label>

              <label className="space-y-1">
                <span className="text-[11px] text-neutral-400">Temperature (0–1)</span>
                <input
                  type="number"
                  step="0.05"
                  min={0}
                  max={1}
                  value={aiDraft.groq.temperature}
                  onChange={(e) =>
                    setAiDraft((prev) => ({
                      ...prev,
                      groq: { ...prev.groq, temperature: Number(e.target.value) },
                    }))
                  }
                  className="w-full rounded border border-white/15 bg-[#0D0F14] px-2.5 py-1.5 font-tabular text-xs text-neutral-100"
                />
              </label>

              <label className="space-y-1">
                <span className="text-[11px] text-neutral-400">Timeout (ms)</span>
                <input
                  type="number"
                  step="500"
                  min={2000}
                  max={60000}
                  value={aiDraft.groq.timeoutMs}
                  onChange={(e) =>
                    setAiDraft((prev) => ({
                      ...prev,
                      groq: { ...prev.groq, timeoutMs: Number(e.target.value) },
                    }))
                  }
                  className="w-full rounded border border-white/15 bg-[#0D0F14] px-2.5 py-1.5 font-tabular text-xs text-neutral-100"
                />
              </label>
            </div>

            <div className="grid grid-cols-4 gap-2 pt-2 border-t border-white/6 font-tabular text-[11px]">
              <div>
                <div className="text-neutral-500">Key</div>
                <div className="text-neutral-200 font-semibold">
                  {groqMetrics?.keyConfigured ? 'Configured' : 'Missing'}
                </div>
              </div>
              <div>
                <div className="text-neutral-500">Avg Latency</div>
                <div className="text-neutral-200 font-semibold">
                  {groqMetrics?.avgLatencyMs !== null && groqMetrics?.avgLatencyMs !== undefined
                    ? `${groqMetrics.avgLatencyMs}ms`
                    : '—'}
                </div>
              </div>
              <div>
                <div className="text-neutral-500">Tokens</div>
                <div className="text-neutral-200 font-semibold">{groqMetrics?.totalTokens ?? 0}</div>
              </div>
              <div>
                <div className="text-neutral-500">Est. Cost</div>
                <div className="text-neutral-200 font-semibold">
                  ${(groqMetrics?.estimatedTotalCostUsd ?? 0).toFixed(4)}
                </div>
              </div>
            </div>

            {groqMetrics?.lastError && (
              <div className="text-[11px] text-[#FCA5A5] break-words">Last error: {groqMetrics.lastError}</div>
            )}

            <button
              type="button"
              onClick={() => void handleTestProvider('groq', false)}
              disabled={testingProvider === 'groq'}
              className="px-3 py-1.5 min-h-[34px] rounded border border-white/15 bg-white/[0.04] text-xs font-semibold text-neutral-200 hover:border-[#D4AF37]/45 cursor-pointer whitespace-nowrap"
            >
              {testingProvider === 'groq' ? 'Testing Groq API...' : 'Test Groq Connection'}
            </button>
          </div>

          {/* Hugging Face Card */}
          <div className="rounded-lg border border-white/10 bg-[#090B0F] p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span
                  className={`h-2 w-2 rounded-full ${statusDotColor(hfMetrics?.status ?? 'offline')}`}
                />
                <span className="text-xs font-bold text-neutral-100">Hugging Face Router API</span>
                <span
                  className={`text-[11px] font-semibold uppercase ${statusTextColor(
                    hfMetrics?.status ?? 'offline'
                  )}`}
                >
                  {formatProviderStatusLabel(hfMetrics?.status ?? 'offline')}
                </span>
              </div>

              <label className="flex items-center gap-1.5 text-xs text-neutral-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={aiDraft.huggingface.enabled}
                  onChange={(e) =>
                    setAiDraft((prev) => ({
                      ...prev,
                      huggingface: { ...prev.huggingface, enabled: e.target.checked },
                    }))
                  }
                />
                <span>Enabled</span>
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
              <label className="space-y-1">
                <span className="text-[11px] text-neutral-400">HF Model ID (Discovered)</span>
                <select
                  value={aiDraft.huggingface.modelId}
                  onChange={(e) =>
                    setAiDraft((prev) => ({
                      ...prev,
                      huggingface: { ...prev.huggingface, modelId: e.target.value },
                    }))
                  }
                  className="w-full rounded border border-white/15 bg-[#0D0F14] px-2.5 py-2 text-xs text-neutral-100"
                >
                  <option value="">Auto-select Qwen/Llama/DeepSeek</option>
                  {hfModels.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.id} {m.historicalValidated ? '(Validated)' : ''}
                    </option>
                  ))}
                </select>
              </label>

              <label className="space-y-1">
                <span className="text-[11px] text-neutral-400">Inference Provider Route</span>
                <select
                  value={aiDraft.huggingface.providerPreference}
                  onChange={(e) =>
                    setAiDraft((prev) => ({
                      ...prev,
                      huggingface: { ...prev.huggingface, providerPreference: e.target.value },
                    }))
                  }
                  className="w-full rounded border border-white/15 bg-[#0D0F14] px-2.5 py-2 text-xs text-neutral-100"
                >
                  {hfProvidersList.map((prov) => (
                    <option key={prov} value={prov}>
                      {prov}
                    </option>
                  ))}
                </select>
              </label>

              <label className="space-y-1">
                <span className="text-[11px] text-neutral-400">Temperature (0–1)</span>
                <input
                  type="number"
                  step="0.05"
                  min={0}
                  max={1}
                  value={aiDraft.huggingface.temperature}
                  onChange={(e) =>
                    setAiDraft((prev) => ({
                      ...prev,
                      huggingface: { ...prev.huggingface, temperature: Number(e.target.value) },
                    }))
                  }
                  className="w-full rounded border border-white/15 bg-[#0D0F14] px-2.5 py-1.5 font-tabular text-xs text-neutral-100"
                />
              </label>

              <label className="space-y-1">
                <span className="text-[11px] text-neutral-400">Timeout (ms)</span>
                <input
                  type="number"
                  step="500"
                  min={2000}
                  max={60000}
                  value={aiDraft.huggingface.timeoutMs}
                  onChange={(e) =>
                    setAiDraft((prev) => ({
                      ...prev,
                      huggingface: { ...prev.huggingface, timeoutMs: Number(e.target.value) },
                    }))
                  }
                  className="w-full rounded border border-white/15 bg-[#0D0F14] px-2.5 py-1.5 font-tabular text-xs text-neutral-100"
                />
              </label>
            </div>

            <div className="grid grid-cols-4 gap-2 pt-2 border-t border-white/6 font-tabular text-[11px]">
              <div>
                <div className="text-neutral-500">Token</div>
                <div className="text-neutral-200 font-semibold">
                  {hfMetrics?.keyConfigured ? 'Configured' : 'Missing'}
                </div>
              </div>
              <div>
                <div className="text-neutral-500">Avg Latency</div>
                <div className="text-neutral-200 font-semibold">
                  {hfMetrics?.avgLatencyMs !== null && hfMetrics?.avgLatencyMs !== undefined
                    ? `${hfMetrics.avgLatencyMs}ms`
                    : '—'}
                </div>
              </div>
              <div>
                <div className="text-neutral-500">Tokens</div>
                <div className="text-neutral-200 font-semibold">{hfMetrics?.totalTokens ?? 0}</div>
              </div>
              <div>
                <div className="text-neutral-500">Est. Cost</div>
                <div className="text-neutral-200 font-semibold">
                  ${(hfMetrics?.estimatedTotalCostUsd ?? 0).toFixed(4)}
                </div>
              </div>
            </div>

            {hfMetrics?.lastError && (
              <div className="text-[11px] text-[#FCA5A5] break-words">Last error: {hfMetrics.lastError}</div>
            )}

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void handleTestProvider('huggingface', true)}
                disabled={testingProvider === 'huggingface'}
                className="px-3 py-1.5 min-h-[34px] rounded border border-white/15 bg-white/[0.04] text-xs font-semibold text-neutral-200 hover:border-[#D4AF37]/45 cursor-pointer whitespace-nowrap"
              >
                {testingProvider === 'huggingface'
                  ? 'Testing HF + XAUUSD Check...'
                  : 'Test HF & Validate XAUUSD Suitability'}
              </button>
              <label className="flex items-center gap-1.5 text-[11px] text-neutral-400 cursor-pointer">
                <input
                  type="checkbox"
                  checked={aiDraft.huggingface.allowUnvalidatedModel}
                  onChange={(e) =>
                    setAiDraft((prev) => ({
                      ...prev,
                      huggingface: { ...prev.huggingface, allowUnvalidatedModel: e.target.checked },
                    }))
                  }
                />
                <span>Allow unvalidated models</span>
              </label>
            </div>
          </div>
        </div>

        {/* Routing & Consensus Rules Row */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 pt-2 border-t border-white/8 text-xs">
          <label className="space-y-1">
            <span className="text-[11px] text-neutral-400">Primary AI</span>
            <select
              value={aiDraft.primaryProvider}
              onChange={(e) =>
                setAiDraft((prev) => ({ ...prev, primaryProvider: e.target.value as AiProviderId }))
              }
              className="w-full rounded border border-white/15 bg-[#090B0F] px-2 py-1.5 text-neutral-100"
            >
              <option value="groq">Groq</option>
              <option value="huggingface">Hugging Face</option>
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-[11px] text-neutral-400">Secondary AI</span>
            <select
              value={aiDraft.secondaryProvider}
              onChange={(e) =>
                setAiDraft((prev) => ({ ...prev, secondaryProvider: e.target.value as AiProviderId }))
              }
              className="w-full rounded border border-white/15 bg-[#090B0F] px-2 py-1.5 text-neutral-100"
            >
              <option value="huggingface">Hugging Face</option>
              <option value="groq">Groq</option>
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-[11px] text-neutral-400">Eval Interval (s)</span>
            <input
              type="number"
              min={10}
              max={600}
              value={Math.round(aiDraft.analysisIntervalMs / 1000)}
              onChange={(e) =>
                setAiDraft((prev) => ({
                  ...prev,
                  analysisIntervalMs: Math.max(10_000, Number(e.target.value) * 1000),
                }))
              }
              className="w-full rounded border border-white/15 bg-[#090B0F] px-2 py-1.5 font-tabular text-neutral-100"
            />
          </label>
          <label className="space-y-1">
            <span className="text-[11px] text-neutral-400">Deep Eval Min Score</span>
            <input
              type="number"
              step="0.5"
              min={0}
              max={10}
              value={aiDraft.minScoreForDeepAnalysis}
              onChange={(e) =>
                setAiDraft((prev) => ({ ...prev, minScoreForDeepAnalysis: Number(e.target.value) }))
              }
              className="w-full rounded border border-white/15 bg-[#090B0F] px-2 py-1.5 font-tabular text-neutral-100"
            />
          </label>
          <label className="flex items-center gap-2 pt-5 text-xs text-neutral-200 cursor-pointer">
            <input
              type="checkbox"
              checked={aiDraft.enableProviderFallback}
              onChange={(e) =>
                setAiDraft((prev) => ({ ...prev, enableProviderFallback: e.target.checked }))
              }
            />
            <span>Auto Fallback</span>
          </label>
          <label className="flex items-center gap-2 pt-5 text-xs text-neutral-200 cursor-pointer">
            <input
              type="checkbox"
              checked={aiDraft.requireAgreementForTrade}
              onChange={(e) =>
                setAiDraft((prev) => ({ ...prev, requireAgreementForTrade: e.target.checked }))
              }
            />
            <span>Strict Agreement</span>
          </label>
        </div>

        {/* Disagreement Log */}
        {(snapshot?.disagreementHistory.length ?? 0) > 0 && (
          <div className="pt-2 border-t border-white/8">
            <div className="text-xs font-semibold text-neutral-300 mb-2">
              Recent Disagreements Held as WAIT / NO TRADE
            </div>
            <div className="max-h-40 overflow-y-auto divide-y divide-white/6 border border-white/8 rounded bg-[#090B0F]">
              {snapshot!.disagreementHistory.slice(0, 8).map((d) => (
                <div key={d.id} className="px-3 py-2 text-[11px] flex flex-wrap justify-between gap-2">
                  <span className="text-neutral-200">{d.reason}</span>
                  <span className="font-tabular text-neutral-500">
                    {formatClockTime(d.timestamp, timeMode)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* SECTION 2B: ADMIN RBAC & AES-256-GCM ENCRYPTED API CREDENTIAL VAULT */}
      <section className="rounded-xl border gold-hairline bg-[#0D0F14] p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/8 pb-3">
          <div className="flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-[#E8C968]" aria-hidden="true" />
            <div>
              <h3 className="font-display text-sm font-bold text-neutral-100">
                Admin-Only API Credential Vault &amp; Per-User Quota Controls
              </h3>
              <p className="text-xs text-neutral-400">
                Save, rotate, test, or revoke Groq &amp; Hugging Face credentials on the encrypted backend vault. Zero secrets are stored in browser storage, APK, or client state.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {adminAuthStatus.authenticated ? (
              <button
                type="button"
                onClick={() => void onLogoutAdmin()}
                className="px-3 py-1.5 min-h-[36px] rounded border border-[#10B981]/50 bg-[#10B981]/15 text-xs font-bold text-[#6EE7B7] hover:bg-[#10B981]/25 flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Unlock className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Admin Unlocked · Lock Vault</span>
              </button>
            ) : (
              <span className="text-xs font-semibold text-[#F59E0B] flex items-center gap-1.5">
                <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Admin Passcode Required</span>
              </span>
            )}
          </div>
        </div>

        {!adminAuthStatus.authenticated ? (
          <form
            onSubmit={(e) => void handleAdminAuthSubmit(e)}
            className="rounded-lg border border-white/10 bg-[#090B0F] p-3.5 flex flex-wrap items-end gap-3"
          >
            <label className="flex-1 min-w-[220px] space-y-1 text-xs">
              <span className="text-[11px] text-neutral-300 font-medium">
                {adminAuthStatus.needsFirstRunClaim
                  ? 'Initial Setup: Create Administrator Passcode (min 8 chars)'
                  : adminAuthStatus.passcodeConfiguredViaEnv
                    ? 'Enter Backend ADMIN_PASSCODE to Unlock Credential Vault'
                    : 'Enter Administrator Passcode to Manage API Credentials'}
              </span>
              <input
                type="password"
                autoComplete="off"
                minLength={adminAuthStatus.needsFirstRunClaim ? 8 : 4}
                value={adminPasscodeInput}
                onChange={(e) => setAdminPasscodeInput(e.target.value)}
                placeholder={
                  adminAuthStatus.needsFirstRunClaim
                    ? 'Choose strong admin passcode...'
                    : 'Enter admin passcode...'
                }
                className="w-full rounded border border-white/15 bg-[#0D0F14] px-3 py-2 text-xs text-neutral-100"
              />
            </label>
            <button
              type="submit"
              disabled={authBusy}
              className="px-4 py-2 min-h-[38px] rounded border border-[#D4AF37]/55 bg-[#D4AF37]/15 text-xs font-bold text-[#F5E096] hover:bg-[#D4AF37]/25 cursor-pointer whitespace-nowrap disabled:opacity-50"
            >
              {authBusy
                ? 'Verifying...'
                : adminAuthStatus.needsFirstRunClaim
                  ? 'Set Admin Passcode & Unlock'
                  : 'Unlock Credential Vault'}
            </button>
            <p className="w-full text-[11px] text-neutral-500">
              RBAC Guard: Non-admin requests to <code>/api/admin/credentials/*</code> are rejected with HTTP 401. Tokens stay strictly in React memory for this session.
            </p>
          </form>
        ) : (
          <div className="space-y-4">
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
              {/* Groq Credential Card */}
              <div className="rounded-lg border border-white/10 bg-[#090B0F] p-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-bold text-neutral-100">GROQ_API_KEY</div>
                    <div className="font-tabular text-[11px] text-neutral-400">
                      Source:{' '}
                      <span className="text-neutral-200 font-semibold">
                        {credentialStatuses?.groq.source === 'env'
                          ? 'ENV SECRET'
                          : credentialStatuses?.groq.source === 'vault'
                            ? 'AES-256-GCM VAULT'
                            : 'NOT CONFIGURED'}
                      </span>{' '}
                      · Preview:{' '}
                      <span className="text-[#F5E096]">
                        {credentialStatuses?.groq.maskedKey ?? 'None'}
                      </span>{' '}
                      · Rotations: {credentialStatuses?.groq.rotatedCount ?? 0}
                    </div>
                  </div>
                  <span
                    className={`font-tabular text-[11px] font-bold ${statusTextColor(
                      credentialStatuses?.groq.status ?? 'offline'
                    )}`}
                  >
                    {formatProviderStatusLabel(credentialStatuses?.groq.status ?? 'offline')}
                  </span>
                </div>

                <input
                  type="password"
                  autoComplete="off"
                  value={groqKeyInput}
                  onChange={(e) => setGroqKeyInput(e.target.value)}
                  placeholder="Enter Groq API key once (stored encrypted on backend only)..."
                  className="w-full rounded border border-white/15 bg-[#0D0F14] px-3 py-2 font-tabular text-xs text-neutral-100"
                />

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={credBusy === 'groq'}
                    onClick={() =>
                      void handleSaveVaultCredential('groq', Boolean(credentialStatuses?.groq.configured))
                    }
                    className="px-3 py-1.5 min-h-[34px] rounded border border-[#10B981]/50 bg-[#10B981]/15 text-xs font-bold text-[#6EE7B7] hover:bg-[#10B981]/25 cursor-pointer whitespace-nowrap disabled:opacity-50"
                  >
                    {credentialStatuses?.groq.configured ? 'Rotate Groq Key' : 'Save Groq Key'}
                  </button>
                  <button
                    type="button"
                    disabled={credBusy === 'groq'}
                    onClick={() => void handleTestVaultCredential('groq')}
                    className="px-3 py-1.5 min-h-[34px] rounded border border-white/15 bg-white/[0.04] text-xs font-semibold text-neutral-200 hover:border-[#D4AF37]/45 cursor-pointer whitespace-nowrap disabled:opacity-50"
                  >
                    {credBusy === 'groq' ? 'Testing...' : 'Test Connection'}
                  </button>
                  <button
                    type="button"
                    disabled={credBusy === 'groq' || credentialStatuses?.groq.source !== 'vault'}
                    onClick={() => void handleRevokeVaultCredential('groq')}
                    className="px-3 py-1.5 min-h-[34px] rounded border border-[#EF4444]/40 bg-[#EF4444]/10 text-xs font-semibold text-[#FCA5A5] hover:bg-[#EF4444]/20 cursor-pointer whitespace-nowrap disabled:opacity-40"
                  >
                    Revoke Vault Key
                  </button>
                </div>

                {credentialStatuses?.groq.validationNote && (
                  <div className="text-[11px] text-neutral-400">
                    {credentialStatuses.groq.validationNote}
                  </div>
                )}
              </div>

              {/* Hugging Face Credential Card */}
              <div className="rounded-lg border border-white/10 bg-[#090B0F] p-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-bold text-neutral-100">HF_TOKEN (Hugging Face)</div>
                    <div className="font-tabular text-[11px] text-neutral-400">
                      Source:{' '}
                      <span className="text-neutral-200 font-semibold">
                        {credentialStatuses?.huggingface.source === 'env'
                          ? 'ENV SECRET'
                          : credentialStatuses?.huggingface.source === 'vault'
                            ? 'AES-256-GCM VAULT'
                            : 'NOT CONFIGURED'}
                      </span>{' '}
                      · Preview:{' '}
                      <span className="text-[#F5E096]">
                        {credentialStatuses?.huggingface.maskedKey ?? 'None'}
                      </span>{' '}
                      · Rotations: {credentialStatuses?.huggingface.rotatedCount ?? 0}
                    </div>
                  </div>
                  <span
                    className={`font-tabular text-[11px] font-bold ${statusTextColor(
                      credentialStatuses?.huggingface.status ?? 'offline'
                    )}`}
                  >
                    {formatProviderStatusLabel(credentialStatuses?.huggingface.status ?? 'offline')}
                  </span>
                </div>

                <input
                  type="password"
                  autoComplete="off"
                  value={hfTokenInput}
                  onChange={(e) => setHfTokenInput(e.target.value)}
                  placeholder="Enter Hugging Face token once (stored encrypted on backend only)..."
                  className="w-full rounded border border-white/15 bg-[#0D0F14] px-3 py-2 font-tabular text-xs text-neutral-100"
                />

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={credBusy === 'huggingface'}
                    onClick={() =>
                      void handleSaveVaultCredential(
                        'huggingface',
                        Boolean(credentialStatuses?.huggingface.configured)
                      )
                    }
                    className="px-3 py-1.5 min-h-[34px] rounded border border-[#10B981]/50 bg-[#10B981]/15 text-xs font-bold text-[#6EE7B7] hover:bg-[#10B981]/25 cursor-pointer whitespace-nowrap disabled:opacity-50"
                  >
                    {credentialStatuses?.huggingface.configured ? 'Rotate HF Token' : 'Save HF Token'}
                  </button>
                  <button
                    type="button"
                    disabled={credBusy === 'huggingface'}
                    onClick={() => void handleTestVaultCredential('huggingface')}
                    className="px-3 py-1.5 min-h-[34px] rounded border border-white/15 bg-white/[0.04] text-xs font-semibold text-neutral-200 hover:border-[#D4AF37]/45 cursor-pointer whitespace-nowrap disabled:opacity-50"
                  >
                    {credBusy === 'huggingface' ? 'Testing...' : 'Test Connection'}
                  </button>
                  <button
                    type="button"
                    disabled={
                      credBusy === 'huggingface' ||
                      credentialStatuses?.huggingface.source !== 'vault'
                    }
                    onClick={() => void handleRevokeVaultCredential('huggingface')}
                    className="px-3 py-1.5 min-h-[34px] rounded border border-[#EF4444]/40 bg-[#EF4444]/10 text-xs font-semibold text-[#FCA5A5] hover:bg-[#EF4444]/20 cursor-pointer whitespace-nowrap disabled:opacity-40"
                  >
                    Revoke Vault Token
                  </button>
                </div>

                {credentialStatuses?.huggingface.validationNote && (
                  <div className="text-[11px] text-neutral-400">
                    {credentialStatuses.huggingface.validationNote}
                  </div>
                )}
              </div>
            </div>

            {/* Per-User AI Rate Limit & Daily Quota Row */}
            <div className="rounded-lg border border-white/10 bg-[#090B0F] p-3.5 flex flex-wrap items-end justify-between gap-3 text-xs">
              <div className="flex flex-wrap items-end gap-3">
                <label className="space-y-1">
                  <span className="text-[11px] text-neutral-400">Rate Limit (Req/Min/User)</span>
                  <input
                    type="number"
                    min={1}
                    max={120}
                    value={rpmLimitInput}
                    onChange={(e) => setRpmLimitInput(Number(e.target.value))}
                    className="w-36 rounded border border-white/15 bg-[#0D0F14] px-2.5 py-1.5 font-tabular text-neutral-100"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] text-neutral-400">Daily Quota (Calls/Day/User)</span>
                  <input
                    type="number"
                    min={5}
                    max={10000}
                    value={dailyQuotaInput}
                    onChange={(e) => setDailyQuotaInput(Number(e.target.value))}
                    className="w-40 rounded border border-white/15 bg-[#0D0F14] px-2.5 py-1.5 font-tabular text-neutral-100"
                  />
                </label>
                <button
                  type="button"
                  disabled={savingQuota}
                  onClick={() => void handleSaveQuotas()}
                  className="px-3 py-1.5 min-h-[34px] rounded border border-[#D4AF37]/50 bg-[#D4AF37]/15 text-xs font-semibold text-[#F5E096] hover:bg-[#D4AF37]/25 cursor-pointer whitespace-nowrap"
                >
                  {savingQuota ? 'Saving...' : 'Save Usage Quotas'}
                </button>
              </div>
              <div className="font-tabular text-[11px] text-neutral-400">
                Tracked Operators: {quotaPolicy?.activeUsersTracked ?? 0} · Calls Today:{' '}
                {quotaPolicy?.totalCallsToday ?? 0}
              </div>
            </div>

            <details className="rounded-lg border border-white/10 bg-[#090B0F] p-3 text-xs text-neutral-300">
              <summary className="cursor-pointer font-semibold text-[#F5E096]">
                Backup &amp; Production Secret Migration Guide (Important for Cloud Deployment)
              </summary>
              <div className="mt-2 space-y-1.5 text-[11px] text-neutral-400 leading-relaxed">
                <p>
                  1. <strong className="text-neutral-200">Ephemeral Container Storage Notice:</strong>{' '}
                  The local encrypted vault file (<code>data/credentials.vault.json</code>) persists across server restarts on the same container disk, but stateless cloud redeployments may reset container disks.
                </p>
                <p>
                  2. <strong className="text-neutral-200">Recommended Production Secret Manager:</strong>{' '}
                  Configure <code>GROQ_API_KEY</code>, <code>HF_TOKEN</code>, <code>GEMINI_API_KEY</code>, <code>ADMIN_PASSCODE</code>, and <code>CREDENTIAL_VAULT_KEY</code> in your hosting platform&apos;s Secret Manager (e.g., AI Studio Secrets or Cloud Run Secrets). Backend <code>process.env</code> secrets always take priority and never touch disk.
                </p>
                <p>
                  3. <strong className="text-neutral-200">Key Rotation &amp; Backup:</strong>{' '}
                  Store backup master keys in an enterprise password manager (never commit <code>data/</code> or <code>.env</code> to git). Use Rotate above to replace compromised keys immediately.
                </p>
              </div>
            </details>
          </div>
        )}
      </section>

      {/* SECTION 3: VOICE SIGNAL ENGINE & SETTINGS PANEL */}
      <section className="rounded-xl border gold-hairline bg-[#0D0F14] p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/8 pb-3">
          <div className="flex items-center gap-2">
            {voiceDraft.enabled ? (
              <Volume2 className="h-4 w-4 text-[#10B981]" aria-hidden="true" />
            ) : (
              <VolumeX className="h-4 w-4 text-neutral-500" aria-hidden="true" />
            )}
            <div>
              <h3 className="font-display text-sm font-bold text-neutral-100">
                Real-Time Voice Signal Engine &amp; Urgent Alert Audio
              </h3>
              <p className="text-xs text-neutral-400">
                Plays distinct BUY / SELL urgent beep patterns and speaks Entry, SL, TP, Pips &amp; Quality Score.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleSaveVoice({ enabled: !voiceDraft.enabled })}
              className={`px-3 py-1.5 min-h-[36px] rounded border text-xs font-bold cursor-pointer whitespace-nowrap ${
                voiceDraft.enabled
                  ? 'border-[#10B981]/50 bg-[#10B981]/15 text-[#6EE7B7]'
                  : 'border-white/15 bg-white/[0.03] text-neutral-400'
              }`}
            >
              Voice {voiceDraft.enabled ? 'ENABLED' : 'MUTED'}
            </button>

            <button
              type="button"
              onClick={() => void handleSaveVoice()}
              disabled={savingVoice}
              className="px-3.5 py-1.5 min-h-[36px] rounded border border-[#D4AF37]/55 bg-[#D4AF37]/15 text-xs font-bold text-[#F5E096] hover:bg-[#D4AF37]/25 cursor-pointer whitespace-nowrap"
            >
              {savingVoice ? 'Saving...' : 'Save Voice Settings'}
            </button>
          </div>
        </div>

        {/* Voice Controls Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <label className="space-y-1">
            <span className="text-[11px] text-neutral-400">Announcement Language</span>
            <select
              value={voiceDraft.language}
              onChange={(e) =>
                setVoiceDraft((prev) => ({
                  ...prev,
                  language: e.target.value as VoiceSettingsConfig['language'],
                }))
              }
              className="w-full rounded border border-white/15 bg-[#090B0F] px-2.5 py-2 text-neutral-100"
            >
              <option value="en">English (en-US)</option>
              <option value="sw">Kiswahili (sw-KE)</option>
            </select>
          </label>

          <label className="space-y-1">
            <span className="text-[11px] text-neutral-400">Voice Persona</span>
            <select
              value={voiceDraft.voiceGender}
              onChange={(e) =>
                setVoiceDraft((prev) => ({
                  ...prev,
                  voiceGender: e.target.value as VoiceSettingsConfig['voiceGender'],
                }))
              }
              className="w-full rounded border border-white/15 bg-[#090B0F] px-2.5 py-2 text-neutral-100"
            >
              <option value="any">System Default</option>
              <option value="female">Female Voice</option>
              <option value="male">Male Voice</option>
            </select>
          </label>

          <label className="space-y-1">
            <span className="text-[11px] text-neutral-400">
              Repetitions ({voiceDraft.repetitions}x)
            </span>
            <input
              type="range"
              min={1}
              max={5}
              step={1}
              value={voiceDraft.repetitions}
              onChange={(e) =>
                setVoiceDraft((prev) => ({ ...prev, repetitions: Number(e.target.value) }))
              }
              className="w-full accent-[#D4AF37]"
            />
          </label>

          <label className="space-y-1">
            <span className="text-[11px] text-neutral-400">
              Beep Frequency ({voiceDraft.beepFrequencyHz} Hz)
            </span>
            <input
              type="range"
              min={400}
              max={2000}
              step={40}
              value={voiceDraft.beepFrequencyHz}
              onChange={(e) =>
                setVoiceDraft((prev) => ({ ...prev, beepFrequencyHz: Number(e.target.value) }))
              }
              className="w-full accent-[#D4AF37]"
            />
          </label>

          <label className="space-y-1">
            <span className="text-[11px] text-neutral-400">
              Speech Speed ({Number(voiceDraft.speed ?? 1.0).toFixed(2)}x)
            </span>
            <input
              type="range"
              min={0.7}
              max={1.6}
              step={0.05}
              value={voiceDraft.speed ?? 1.0}
              onChange={(e) =>
                setVoiceDraft((prev) => ({ ...prev, speed: Number(e.target.value) }))
              }
              className="w-full accent-[#D4AF37]"
            />
          </label>

          <label className="space-y-1">
            <span className="text-[11px] text-neutral-400">
              Volume ({Math.round(Number(voiceDraft.volume ?? 1.0) * 100)}%)
            </span>
            <input
              type="range"
              min={0.1}
              max={1.0}
              step={0.05}
              value={voiceDraft.volume ?? 1.0}
              onChange={(e) =>
                setVoiceDraft((prev) => ({ ...prev, volume: Number(e.target.value) }))
              }
              className="w-full accent-[#D4AF37]"
            />
          </label>

          <label className="space-y-1">
            <span className="text-[11px] text-neutral-400">Voice Detail Mode</span>
            <select
              value={voiceDraft.detailLevel ?? 'QUICK'}
              onChange={(e) =>
                setVoiceDraft((prev) => ({
                  ...prev,
                  detailLevel: e.target.value as VoiceSettingsConfig['detailLevel'],
                }))
              }
              className="w-full rounded border border-white/15 bg-[#090B0F] px-2.5 py-2 text-neutral-100"
            >
              <option value="QUICK">Quick (BUY NOW / SELL NOW only)</option>
              <option value="DETAILED">Detailed (Entry, SL, TP, Pips &amp; Score)</option>
            </select>
          </label>

          <label className="space-y-1">
            <span className="text-[11px] text-neutral-400">Sound &amp; Vibration Alerts</span>
            <div className="flex items-center gap-3 rounded border border-white/15 bg-[#090B0F] px-2.5 py-2">
              <label className="flex items-center gap-1.5 text-neutral-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={voiceDraft.soundAlertsEnabled ?? true}
                  onChange={(e) =>
                    setVoiceDraft((prev) => ({ ...prev, soundAlertsEnabled: e.target.checked }))
                  }
                />
                <span>Sound Beeps</span>
              </label>
              <label className="flex items-center gap-1.5 text-neutral-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={voiceDraft.vibrationEnabled ?? true}
                  onChange={(e) =>
                    setVoiceDraft((prev) => ({ ...prev, vibrationEnabled: e.target.checked }))
                  }
                />
                <span>Vibration</span>
              </label>
            </div>
          </label>

          <label className="space-y-1">
            <span className="text-[11px] text-neutral-400">Quiet Hours Start</span>
            <input
              type="time"
              value={voiceDraft.quietHoursStart}
              onChange={(e) =>
                setVoiceDraft((prev) => ({ ...prev, quietHoursStart: e.target.value }))
              }
              className="w-full rounded border border-white/15 bg-[#090B0F] px-2.5 py-1.5 font-tabular text-neutral-100"
            />
          </label>

          <label className="space-y-1">
            <span className="text-[11px] text-neutral-400">Quiet Hours End</span>
            <div className="flex items-center gap-2">
              <input
                type="time"
                value={voiceDraft.quietHoursEnd}
                onChange={(e) =>
                  setVoiceDraft((prev) => ({ ...prev, quietHoursEnd: e.target.value }))
                }
                className="flex-1 rounded border border-white/15 bg-[#090B0F] px-2.5 py-1.5 font-tabular text-neutral-100"
              />
              <label className="flex items-center gap-1 text-[11px] text-neutral-300 cursor-pointer shrink-0">
                <input
                  type="checkbox"
                  checked={voiceDraft.quietHoursEnabled}
                  onChange={(e) =>
                    setVoiceDraft((prev) => ({ ...prev, quietHoursEnabled: e.target.checked }))
                  }
                />
                <span>Active</span>
              </label>
            </div>
          </label>
        </div>

        {/* Granular Voice Event Toggles */}
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2 pt-2 border-t border-white/6 text-[11px]">
          {(
            [
              ['announceConfirmedSignals', 'Confirmed BUY/SELL'],
              ['announceTradeExecuted', 'MT5 Executed Only'],
              ['announceTradeRejected', 'Order Rejected'],
              ['announceInvalidated', 'Signal Invalidated'],
              ['announceExpired', 'Signal Expired'],
              ['announceSlTpHits', 'SL / TP Hit'],
              ['announceConnectionLost', 'Feed Lost'],
            ] as const
          ).map(([key, label]) => (
            <label
              key={key}
              className="flex items-center gap-1.5 rounded border border-white/10 bg-[#090B0F] px-2.5 py-2 text-neutral-200 cursor-pointer"
            >
              <input
                type="checkbox"
                checked={voiceDraft[key]}
                onChange={(e) => setVoiceDraft((prev) => ({ ...prev, [key]: e.target.checked }))}
              />
              <span>{label}</span>
            </label>
          ))}
        </div>

        {/* Immediate Test & Stop Controls */}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button
            type="button"
            onClick={() => void voiceSignalEngine.testVoice(voiceDraft)}
            className="px-3 py-1.5 min-h-[36px] rounded border border-white/15 bg-white/[0.04] text-xs font-semibold text-neutral-200 hover:border-[#D4AF37]/45 flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <Play className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Test Voice</span>
          </button>

          <button
            type="button"
            onClick={() => void voiceSignalEngine.testBuyAlert(voiceDraft)}
            className="px-3 py-1.5 min-h-[36px] rounded border border-[#10B981]/50 bg-[#10B981]/15 text-xs font-bold text-[#6EE7B7] hover:bg-[#10B981]/25 flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <Play className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Test BUY Alert</span>
          </button>

          <button
            type="button"
            onClick={() => void voiceSignalEngine.testSellAlert(voiceDraft)}
            className="px-3 py-1.5 min-h-[36px] rounded border border-[#EF4444]/50 bg-[#EF4444]/15 text-xs font-bold text-[#FCA5A5] hover:bg-[#EF4444]/25 flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <Play className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Test SELL Alert</span>
          </button>

          <button
            type="button"
            onClick={() => voiceSignalEngine.stopAnnouncement()}
            className="px-3 py-1.5 min-h-[36px] rounded border border-white/15 bg-black/50 text-xs font-semibold text-neutral-300 hover:text-white flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <Square className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Stop Announcement</span>
          </button>
        </div>

        {/* Browser vs Native Android Disclosure */}
        <div className="rounded-lg border border-white/10 bg-[#090B0F] p-3 text-[11px] text-neutral-400 flex items-start gap-2">
          <ShieldAlert className="h-4 w-4 text-[#E8C968] shrink-0 mt-0.5" aria-hidden="true" />
          <div>
            <span className="font-semibold text-neutral-200">Background Voice Capability Notice:</span>{' '}
            Standard mobile/desktop web browsers suspend JavaScript &amp; SpeechSynthesis when a tab is closed
            or backgrounded. When this browser dashboard is open, Voice Signal Engine announces live events immediately;
            for true background voice alerts with the app minimized or another app open, run the included native Android
            app foreground service (`/android/`), which connects to `/api/overlay/stream` and speaks via native Android
            TextToSpeech + AudioFocusRequest.
          </div>
        </div>

        {/* Recent Voice Events Audit */}
        {(snapshot?.recentVoiceEvents.length ?? 0) > 0 && (
          <div className="border border-white/8 rounded bg-[#090B0F] divide-y divide-white/6 max-h-44 overflow-y-auto">
            {snapshot!.recentVoiceEvents.slice(0, 10).map((ev) => (
              <div key={ev.id} className="px-3 py-2 text-[11px] flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-bold text-[#F5E096] mr-2">{ev.type}</span>
                  <span className="text-neutral-300">{ev.reason}</span>
                </div>
                <span className="font-tabular text-neutral-500">
                  {formatClockTime(ev.timestamp, timeMode)}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* SECTION 4: ANDROID BACKGROUND SERVICE & DUAL FLOATING OVERLAY SETTINGS */}
      <section className="rounded-xl border gold-hairline bg-[#0D0F14] p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/8 pb-3">
          <div className="flex items-center gap-2">
            <Smartphone className="h-4 w-4 text-[#E8C968]" aria-hidden="true" />
            <div>
              <h3 className="font-display text-sm font-bold text-neutral-100">
                Android Background Service &amp; Dual Floating BUY/SELL Overlays
              </h3>
              <p className="text-xs text-neutral-400">
                Configures native Android always-on BUY &amp; SELL glass panels (`SYSTEM_ALERT_WINDOW`) synced over authenticated WebSocket `/ws/signals`.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void handleSaveOverlay()}
            disabled={savingOverlay}
            className="px-3.5 py-1.5 min-h-[36px] rounded border border-[#D4AF37]/55 bg-[#D4AF37]/15 text-xs font-bold text-[#F5E096] hover:bg-[#D4AF37]/25 cursor-pointer whitespace-nowrap"
          >
            {savingOverlay ? 'Syncing...' : 'Sync Overlay Settings'}
          </button>
        </div>

        {/* Live Telemetry Status Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2 font-tabular text-[11px]">
          <div className="rounded border border-white/10 bg-[#090B0F] p-2.5">
            <div className="text-neutral-500">Backend Feed</div>
            <div className={`font-bold mt-0.5 ${health?.status === 'LIVE' ? 'text-[#10B981]' : 'text-[#F59E0B]'}`}>
              {health?.status ?? 'OFFLINE'}
            </div>
          </div>
          <div className="rounded border border-white/10 bg-[#090B0F] p-2.5">
            <div className="text-neutral-500">Market Freshness</div>
            <div className="font-bold text-neutral-100 mt-0.5">
              {health?.quoteAgeMs !== null && health?.quoteAgeMs !== undefined
                ? `${(health.quoteAgeMs / 1000).toFixed(1)}s`
                : '—'}
            </div>
          </div>
          <div className="rounded border border-white/10 bg-[#090B0F] p-2.5">
            <div className="text-neutral-500">Last Signal ID</div>
            <div className="font-semibold text-neutral-200 truncate mt-0.5" title={mobileAgentStatus?.lastSignalIdReceived ?? signalSnapshot?.alertId ?? ''}>
              {mobileAgentStatus?.lastSignalIdReceived ?? signalSnapshot?.alertId ?? '—'}
            </div>
          </div>
          <div className="rounded border border-white/10 bg-[#090B0F] p-2.5">
            <div className="text-neutral-500">Android Service</div>
            <div className={`font-bold mt-0.5 ${mobileAgentStatus?.overlayRunning ? 'text-[#10B981]' : 'text-neutral-400'}`}>
              {mobileAgentStatus?.overlayRunning ? 'RUNNING' : 'IDLE'}
            </div>
          </div>
          <div className="rounded border border-white/10 bg-[#090B0F] p-2.5">
            <div className="text-neutral-500">Overlay Perm</div>
            <div className={`font-bold mt-0.5 ${mobileAgentStatus?.overlayPermissionGranted ? 'text-[#10B981]' : 'text-[#F59E0B]'}`}>
              {mobileAgentStatus?.overlayPermissionGranted ? 'GRANTED' : 'REQUIRED'}
            </div>
          </div>
          <div className="rounded border border-white/10 bg-[#090B0F] p-2.5">
            <div className="text-neutral-500">Notification Perm</div>
            <div className={`font-bold mt-0.5 ${mobileAgentStatus?.notificationPermissionGranted ? 'text-[#10B981]' : 'text-neutral-400'}`}>
              {mobileAgentStatus?.notificationPermissionGranted ? 'GRANTED' : 'UNKNOWN'}
            </div>
          </div>
          <div className="rounded border border-white/10 bg-[#090B0F] p-2.5">
            <div className="text-neutral-500">Battery Exempt</div>
            <div className={`font-bold mt-0.5 ${mobileAgentStatus?.batteryOptimizationExempt ? 'text-[#10B981]' : 'text-[#F59E0B]'}`}>
              {mobileAgentStatus?.batteryOptimizationExempt ? 'EXEMPT' : 'RESTRICTED'}
            </div>
          </div>
          <div className="rounded border border-white/10 bg-[#090B0F] p-2.5">
            <div className="text-neutral-500">Device / OS</div>
            <div className="font-semibold text-neutral-200 truncate mt-0.5">
              {mobileAgentStatus?.androidVersion ? `Android ${mobileAgentStatus.androidVersion}` : 'Unpaired'}
            </div>
          </div>
        </div>

        {/* Overlay Controls Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
          <div className="rounded-lg border border-white/10 bg-[#090B0F] p-3 flex items-center justify-between gap-2">
            <div>
              <div className="font-semibold text-neutral-100">Floating Mode (BUY &amp; SELL)</div>
              <div className="text-[11px] text-neutral-400">Show dual overlays over MetaTrader 5</div>
            </div>
            <button
              type="button"
              onClick={() =>
                void handleSaveOverlay({ floatingModeEnabled: !overlayDraft.floatingModeEnabled })
              }
              className={`px-3 py-1.5 rounded border text-xs font-bold cursor-pointer whitespace-nowrap ${
                overlayDraft.floatingModeEnabled
                  ? 'border-[#10B981]/50 bg-[#10B981]/15 text-[#6EE7B7]'
                  : 'border-white/15 text-neutral-400'
              }`}
            >
              {overlayDraft.floatingModeEnabled ? 'ON' : 'OFF'}
            </button>
          </div>

          <div className="rounded-lg border border-white/10 bg-[#090B0F] p-3 flex items-center justify-between gap-2">
            <div>
              <div className="font-semibold text-neutral-100">Background Monitoring</div>
              <div className="text-[11px] text-neutral-400">Foreground service + WS reconnect</div>
            </div>
            <button
              type="button"
              onClick={() =>
                void handleSaveOverlay({
                  backgroundMonitoringEnabled: !overlayDraft.backgroundMonitoringEnabled,
                })
              }
              className={`px-3 py-1.5 rounded border text-xs font-bold cursor-pointer whitespace-nowrap ${
                overlayDraft.backgroundMonitoringEnabled
                  ? 'border-[#10B981]/50 bg-[#10B981]/15 text-[#6EE7B7]'
                  : 'border-white/15 text-neutral-400'
              }`}
            >
              {overlayDraft.backgroundMonitoringEnabled ? 'ON' : 'OFF'}
            </button>
          </div>

          <div className="rounded-lg border border-white/10 bg-[#090B0F] p-3 flex items-center justify-between gap-2">
            <div>
              <div className="font-semibold text-neutral-100">Auto-Reconnect WebSocket</div>
              <div className="text-[11px] text-neutral-400">15s heartbeat + exponential backoff</div>
            </div>
            <button
              type="button"
              onClick={() =>
                void handleSaveOverlay({ autoReconnectEnabled: !overlayDraft.autoReconnectEnabled })
              }
              className={`px-3 py-1.5 rounded border text-xs font-bold cursor-pointer whitespace-nowrap ${
                overlayDraft.autoReconnectEnabled
                  ? 'border-[#10B981]/50 bg-[#10B981]/15 text-[#6EE7B7]'
                  : 'border-white/15 text-neutral-400'
              }`}
            >
              {overlayDraft.autoReconnectEnabled ? 'ON' : 'OFF'}
            </button>
          </div>

          <label className="rounded-lg border border-white/10 bg-[#090B0F] p-3 space-y-1.5">
            <span className="text-[11px] text-neutral-400 font-medium flex items-center gap-1.5">
              <ShieldCheck className="h-3.5 w-3.5 text-[#E8C968]" aria-hidden="true" />
              <span>Operation Mode</span>
            </span>
            <select
              value={overlayDraft.overlayOperationMode}
              onChange={(e) =>
                setOverlayDraft((prev) => ({
                  ...prev,
                  overlayOperationMode: e.target.value as OverlayOperationMode,
                }))
              }
              className="w-full rounded border border-white/15 bg-[#0D0F14] px-2.5 py-2 text-xs text-neutral-100"
            >
              <option value="SIGNAL_MODE">Signal Mode (Display &amp; Alerts Only)</option>
              <option value="TRADING_MODE">Trading Mode (2-Step Order Initiation)</option>
            </select>
          </label>

          <label className="rounded-lg border border-white/10 bg-[#090B0F] p-3 space-y-1.5">
            <span className="text-[11px] text-neutral-400 font-medium flex items-center gap-1.5">
              <Layers className="h-3.5 w-3.5 text-[#E8C968]" aria-hidden="true" />
              <span>Floating Panel Size</span>
            </span>
            <select
              value={overlayDraft.panelSize}
              onChange={(e) =>
                setOverlayDraft((prev) => ({
                  ...prev,
                  panelSize: e.target.value as FloatingPanelSize,
                }))
              }
              className="w-full rounded border border-white/15 bg-[#0D0F14] px-2.5 py-2 text-xs text-neutral-100"
            >
              <option value="COMPACT">Compact (Minimal Pip/Strength)</option>
              <option value="STANDARD">Standard (Score + Target + Controls)</option>
              <option value="LARGE">Large (High-Visibility + Trade Confirm)</option>
            </select>
          </label>

          <label className="rounded-lg border border-white/10 bg-[#090B0F] p-3 space-y-1.5">
            <span className="text-[11px] text-neutral-400 font-medium">
              Panel Transparency ({Math.round(Number(overlayDraft.panelTransparency ?? 0.9) * 100)}%)
            </span>
            <input
              type="range"
              min={0.45}
              max={1.0}
              step={0.05}
              value={overlayDraft.panelTransparency ?? 0.9}
              onChange={(e) =>
                setOverlayDraft((prev) => ({
                  ...prev,
                  panelTransparency: Number(e.target.value),
                }))
              }
              className="w-full accent-[#D4AF37]"
            />
          </label>
        </div>

        <div className="rounded-lg border border-white/10 bg-[#090B0F] p-3 text-[11px] text-neutral-400">
          <span className="font-semibold text-neutral-200">Android Lifecycle Limitation Notice:</span>{' '}
          If the user Force Stops the app in Android Settings, reboots before unlock, or revokes{' '}
          <code>SYSTEM_ALERT_WINDOW</code> / Battery Exemption, Android stops floating overlays until reopened or permission is re-granted. In Trading Mode, manual orders still require 2-step confirmation + server freshness/expiry validation + MT5 acceptance before being marked filled.
        </div>
      </section>
    </div>
  );
}
