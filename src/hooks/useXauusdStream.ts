import { useCallback, useEffect, useRef, useState } from 'react';
import {
  TIMEFRAME_MAP,
  type BiQuoteSymbolMeta,
  type ConnectionHealth,
  type FreshnessPolicyUpdateInput,
  type MarketSnapshotPayload,
  type NormalizedCandle,
  type NormalizedTick,
  type TimeframeKey,
} from '../shared/marketTypes';
import {
  DEFAULT_NEWS_BLACKOUT_CONFIG,
  DEFAULT_RISK_CONFIG,
  type ExecutionEngineMode,
  type MobileAgentStatus,
  type Mt5BridgeStatus,
  type Mt5ExecutionMode,
  type Mt5ExecutionReceipt,
  type NewsBlackoutConfig,
  type RiskManagementConfig,
  type SignalAuditRecord,
  type SignalDecisionSnapshot,
} from '../shared/signalTypes';
import {
  DEFAULT_ANDROID_OVERLAY_SETTINGS,
  type AdminAuthStatus,
  type AiProviderId,
  type AndroidOverlaySettings,
  type CredentialStatusEntry,
  type MultiAiConfig,
  type MultiAiOrchestratorSnapshot,
  type UsageQuotaPolicy,
  type VoiceAnnouncementEvent,
  type VoiceSettingsConfig,
} from '../shared/multiAiTypes';
import { mergeTickIntoCandlesClient } from '../utils/marketFormat';

interface TickEventPayload {
  tick: NormalizedTick;
  latestBarM1: NormalizedCandle | null;
  health: ConnectionHealth;
}

interface OhlcEventPayload {
  timeframe: TimeframeKey;
  candles: NormalizedCandle[];
  gapsDetected: number;
}

export interface SignalStreamPayload {
  snapshot: SignalDecisionSnapshot;
  auditHistory: SignalAuditRecord[];
  riskConfig: RiskManagementConfig;
  blackoutConfig: NewsBlackoutConfig;
}

export function useXauusdStream() {
  const [tick, setTick] = useState<NormalizedTick | null>(null);
  const [recentTicks, setRecentTicks] = useState<NormalizedTick[]>([]);
  const [candles, setCandles] = useState<NormalizedCandle[]>([]);
  const [timeframe, setTimeframeState] = useState<TimeframeKey>('M1');
  const [isLoadingTimeframe, setIsLoadingTimeframe] = useState(true);
  const [timeframeError, setTimeframeError] = useState<string | null>(null);
  const [candleGapsDetected, setCandleGapsDetected] = useState(0);
  const [symbolMeta, setSymbolMeta] = useState<BiQuoteSymbolMeta | null>(null);
  const [health, setHealth] = useState<ConnectionHealth | null>(null);
  const [sseConnected, setSseConnected] = useState(false);

  const [signalSnapshot, setSignalSnapshot] = useState<SignalDecisionSnapshot | null>(null);
  const [signalAuditHistory, setSignalAuditHistory] = useState<SignalAuditRecord[]>([]);
  const [riskConfig, setRiskConfig] = useState<RiskManagementConfig>(DEFAULT_RISK_CONFIG);
  const [blackoutConfig, setBlackoutConfig] = useState<NewsBlackoutConfig>(DEFAULT_NEWS_BLACKOUT_CONFIG);
  const [signalLoading, setSignalLoading] = useState(false);
  const [signalError, setSignalError] = useState<string | null>(null);
  const [mt5Status, setMt5Status] = useState<Mt5BridgeStatus | null>(null);
  const [mobileAgentStatus, setMobileAgentStatus] = useState<MobileAgentStatus | null>(null);
  const [multiAiSnapshot, setMultiAiSnapshot] = useState<MultiAiOrchestratorSnapshot | null>(null);
  const [latestVoiceEvent, setLatestVoiceEvent] = useState<VoiceAnnouncementEvent | null>(null);
  const [androidOverlaySettings, setAndroidOverlaySettings] = useState<AndroidOverlaySettings>(
    DEFAULT_ANDROID_OVERLAY_SETTINGS
  );

  // Admin session Bearer kept strictly in React memory (never persisted to localStorage/sessionStorage)
  const [adminToken, setAdminToken] = useState<string | null>(null);
  const [adminAuthStatus, setAdminAuthStatus] = useState<AdminAuthStatus>({
    passcodeConfiguredViaEnv: false,
    needsFirstRunClaim: false,
    authenticated: false,
    expiresAt: null,
  });
  const [credentialStatuses, setCredentialStatuses] = useState<{
    groq: CredentialStatusEntry;
    huggingface: CredentialStatusEntry;
  } | null>(null);
  const [quotaPolicy, setQuotaPolicy] = useState<UsageQuotaPolicy | null>(null);

  const timeframeRef = useRef<TimeframeKey>('M1');
  const adminTokenRef = useRef<string | null>(null);
  adminTokenRef.current = adminToken;

  const fetchTimeframeCandles = useCallback(async (tf: TimeframeKey) => {
    setIsLoadingTimeframe(true);
    setTimeframeError(null);
    try {
      const res = await fetch(`/api/xauusd/ohlc?timeframe=${tf}&limit=300`);
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const data = (await res.json()) as {
        candles: NormalizedCandle[];
        gapsDetected?: number;
      };
      if (timeframeRef.current === tf) {
        setCandles(data.candles);
        setCandleGapsDetected(data.gapsDetected ?? 0);
      }
    } catch (err) {
      if (timeframeRef.current === tf) {
        setTimeframeError(err instanceof Error ? err.message : 'Failed to load candles');
      }
    } finally {
      if (timeframeRef.current === tf) {
        setIsLoadingTimeframe(false);
      }
    }
  }, []);

  const refreshSignal = useCallback(async (tf?: TimeframeKey) => {
    const targetTf = tf ?? timeframeRef.current;
    setSignalLoading(true);
    setSignalError(null);
    try {
      const res = await fetch(`/api/xauusd/signal?timeframe=${targetTf}`);
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const payload = (await res.json()) as SignalStreamPayload;
      if (timeframeRef.current === targetTf) {
        setSignalSnapshot(payload.snapshot);
        setSignalAuditHistory(payload.auditHistory);
        setRiskConfig(payload.riskConfig);
        setBlackoutConfig(payload.blackoutConfig);
      }
    } catch (err) {
      if (timeframeRef.current === targetTf) {
        setSignalError(err instanceof Error ? err.message : 'Failed to evaluate signal');
      }
    } finally {
      if (timeframeRef.current === targetTf) {
        setSignalLoading(false);
      }
    }
  }, []);

  const refreshAdminStatus = useCallback(async (overrideToken?: string | null) => {
    const tok = overrideToken !== undefined ? overrideToken : adminTokenRef.current;
    try {
      const statusRes = await fetch('/api/admin/auth/status', {
        headers: tok ? { Authorization: `Bearer ${tok}` } : undefined,
      });
      if (statusRes.ok) {
        const st = (await statusRes.json()) as AdminAuthStatus;
        setAdminAuthStatus(st);
        if (st.authenticated && tok) {
          const credRes = await fetch('/api/admin/credentials/status', {
            headers: { Authorization: `Bearer ${tok}` },
          });
          if (credRes.ok) {
            const payload = (await credRes.json()) as {
              credentials: { groq: CredentialStatusEntry; huggingface: CredentialStatusEntry };
              quotaPolicy: UsageQuotaPolicy;
            };
            setCredentialStatuses(payload.credentials);
            setQuotaPolicy(payload.quotaPolicy);
          }
        } else {
          setCredentialStatuses(null);
        }
      }
    } catch {
      // Non-fatal
    }
  }, []);

  const refreshMt5Status = useCallback(async () => {
    try {
      const [mt5Res, mobileRes, multiAiRes, overlayCfgRes] = await Promise.all([
        fetch('/api/mt5/status'),
        fetch('/api/mobile-agent/status'),
        fetch('/api/multi-ai/status'),
        fetch('/api/overlay/settings'),
      ]);
      if (mt5Res.ok) {
        const data = (await mt5Res.json()) as Mt5BridgeStatus;
        setMt5Status(data);
      }
      if (mobileRes.ok) {
        const mobileData = (await mobileRes.json()) as MobileAgentStatus;
        setMobileAgentStatus(mobileData);
      }
      if (multiAiRes.ok) {
        const aiData = (await multiAiRes.json()) as MultiAiOrchestratorSnapshot;
        setMultiAiSnapshot(aiData);
      }
      if (overlayCfgRes.ok) {
        const cfgData = (await overlayCfgRes.json()) as AndroidOverlaySettings;
        setAndroidOverlaySettings(cfgData);
      }
    } catch {
      // Non-fatal; SSE pushes updates as well
    }
  }, []);

  const setTimeframe = useCallback(
    (nextTf: TimeframeKey) => {
      timeframeRef.current = nextTf;
      setTimeframeState(nextTf);
      void fetchTimeframeCandles(nextTf);
      void refreshSignal(nextTf);
    },
    [fetchTimeframeCandles, refreshSignal]
  );

  useEffect(() => {
    void refreshSignal('M1');
    void refreshMt5Status();
    void refreshAdminStatus(null);
    const pollId = setInterval(() => {
      if (timeframeRef.current !== 'M1') {
        void refreshSignal(timeframeRef.current);
      }
    }, 15_000);
    return () => clearInterval(pollId);
  }, [refreshSignal, refreshMt5Status, refreshAdminStatus]);

  useEffect(() => {
    const es = new EventSource('/api/xauusd/stream');

    es.onopen = () => {
      setSseConnected(true);
    };

    es.addEventListener('snapshot', (ev) => {
      const payload = JSON.parse((ev as MessageEvent).data) as MarketSnapshotPayload;
      setSseConnected(true);
      setTick(payload.tick);
      setRecentTicks(payload.recentTicks);
      setSymbolMeta(payload.symbolMeta);
      setHealth(payload.health);
      if (timeframeRef.current === 'M1') {
        setCandles(payload.candlesM1);
        setCandleGapsDetected(payload.candleGapsDetected);
        setIsLoadingTimeframe(false);
      }
    });

    es.addEventListener('mt5', (ev) => {
      const payload = JSON.parse((ev as MessageEvent).data) as Mt5BridgeStatus;
      setMt5Status(payload);
    });

    es.addEventListener('mobileAgent', (ev) => {
      const payload = JSON.parse((ev as MessageEvent).data) as MobileAgentStatus;
      setMobileAgentStatus(payload);
    });

    es.addEventListener('multiAi', (ev) => {
      const payload = JSON.parse((ev as MessageEvent).data) as MultiAiOrchestratorSnapshot;
      setMultiAiSnapshot(payload);
    });

    es.addEventListener('overlaySettings', (ev) => {
      const payload = JSON.parse((ev as MessageEvent).data) as AndroidOverlaySettings;
      setAndroidOverlaySettings(payload);
    });

    es.addEventListener('voiceAlert', (ev) => {
      const payload = JSON.parse((ev as MessageEvent).data) as VoiceAnnouncementEvent;
      setLatestVoiceEvent(payload);
    });

    es.addEventListener('tick', (ev) => {
      const payload = JSON.parse((ev as MessageEvent).data) as TickEventPayload;
      setTick(payload.tick);
      setHealth(payload.health);
      setRecentTicks((prev) => {
        if (prev[0]?.id === payload.tick.id) return prev;
        return [payload.tick, ...prev.filter((item) => item.id !== payload.tick.id)].slice(0, 60);
      });

      const activeTf = timeframeRef.current;
      const intervalSec = TIMEFRAME_MAP[activeTf].seconds;
      setCandles((prev) => mergeTickIntoCandlesClient(prev, payload.tick, intervalSec));
    });

    es.addEventListener('health', (ev) => {
      const nextHealth = JSON.parse((ev as MessageEvent).data) as ConnectionHealth;
      setHealth(nextHealth);
    });

    es.addEventListener('ohlc', (ev) => {
      const payload = JSON.parse((ev as MessageEvent).data) as OhlcEventPayload;
      if (timeframeRef.current === payload.timeframe) {
        setCandles(payload.candles);
        setCandleGapsDetected(payload.gapsDetected);
        setIsLoadingTimeframe(false);
      }
    });

    es.addEventListener('signal', (ev) => {
      const payload = JSON.parse((ev as MessageEvent).data) as SignalStreamPayload;
      if (timeframeRef.current === payload.snapshot.timeframe) {
        setSignalSnapshot(payload.snapshot);
        setSignalAuditHistory(payload.auditHistory);
        setRiskConfig(payload.riskConfig);
        setBlackoutConfig(payload.blackoutConfig);
        setSignalError(null);
      }
    });

    es.onerror = () => {
      setSseConnected(false);
      setHealth((prev) =>
        prev
          ? {
              ...prev,
              status: 'DISCONNECTED',
              transport: 'offline',
              signalGate: 'BLOCKED_DISCONNECTED',
              lastError: 'Client stream disconnected from local Node runtime',
            }
          : null
      );
    };

    return () => {
      es.close();
    };
  }, []);

  const updatePolicy = useCallback(async (input: FreshnessPolicyUpdateInput) => {
    const res = await fetch('/api/xauusd/policy', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
    if (!res.ok) {
      throw new Error(`Policy update failed (HTTP ${res.status})`);
    }
    const data = (await res.json()) as { health: ConnectionHealth };
    setHealth(data.health);
    return data.health;
  }, []);

  const updateRiskConfig = useCallback(
    async (partial: Partial<RiskManagementConfig>) => {
      const res = await fetch('/api/xauusd/risk-config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(partial),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? `Risk config update failed (HTTP ${res.status})`);
      }
      const updated = (await res.json()) as RiskManagementConfig;
      setRiskConfig(updated);
      await refreshSignal(timeframeRef.current);
      return updated;
    },
    [refreshSignal]
  );

  const updateBlackoutConfig = useCallback(
    async (partial: Partial<NewsBlackoutConfig>) => {
      const res = await fetch('/api/xauusd/blackout-config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(partial),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? `Blackout config update failed (HTTP ${res.status})`);
      }
      const updated = (await res.json()) as NewsBlackoutConfig;
      setBlackoutConfig(updated);
      await refreshSignal(timeframeRef.current);
      return updated;
    },
    [refreshSignal]
  );

  const updateMt5Controls = useCallback(
    async (input: {
      signalAlertsEnabled?: boolean;
      autoExecutionEnabled?: boolean;
      executionMode?: Mt5ExecutionMode;
      confirmLiveAuthorization?: string;
      emergencyStop?: boolean;
    }) => {
      const res = await fetch('/api/mt5/controls', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      });
      const body = (await res.json().catch(() => ({}))) as Mt5BridgeStatus & {
        error?: string;
        status?: Mt5BridgeStatus;
      };
      if (!res.ok) {
        if (body.status) setMt5Status(body.status);
        throw new Error(body.error ?? `MT5 controls update failed (HTTP ${res.status})`);
      }
      setMt5Status(body);
      return body as Mt5BridgeStatus;
    },
    []
  );

  const executeMt5Trade = useCallback(
    async (requestedSide: 'BUY' | 'SELL', requestedLots?: number) => {
      const res = await fetch('/api/mt5/execute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          timeframe: timeframeRef.current,
          requestedSide,
          requestedLots,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        receipt?: Mt5ExecutionReceipt;
        status?: Mt5BridgeStatus;
        error?: string;
      };
      if (body.status) {
        setMt5Status(body.status);
      }
      if (!body.receipt) {
        throw new Error(body.error ?? `Order validation failed (HTTP ${res.status})`);
      }
      return { receipt: body.receipt, status: body.status };
    },
    []
  );

  const closeMt5Position = useCallback(async (ticketId: string) => {
    const res = await fetch('/api/mt5/close', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ticketId }),
    });
    const body = (await res.json().catch(() => ({}))) as Mt5BridgeStatus & {
      error?: string;
      status?: Mt5BridgeStatus;
    };
    if (!res.ok) {
      if (body.status) setMt5Status(body.status);
      throw new Error(body.error ?? `Close position failed (HTTP ${res.status})`);
    }
    setMt5Status(body);
    return body as Mt5BridgeStatus;
  }, []);

  const triggerEmergencyStop = useCallback(async () => {
    const res = await fetch('/api/mt5/emergency-stop', { method: 'POST' });
    if (!res.ok) {
      throw new Error(`Emergency stop failed (HTTP ${res.status})`);
    }
    const status = (await res.json()) as Mt5BridgeStatus;
    setMt5Status(status);
    return status;
  }, []);

  const resetDemoAccount = useCallback(async (balanceUsd = 10_000) => {
    const res = await fetch('/api/mt5/reset-demo', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ balanceUsd }),
    });
    if (!res.ok) {
      throw new Error(`Demo reset failed (HTTP ${res.status})`);
    }
    const status = (await res.json()) as Mt5BridgeStatus;
    setMt5Status(status);
    return status;
  }, []);

  const startTradingOnPhone = useCallback(
    async (input: {
      autoExecutePhoneOrders?: boolean;
      safetyMode?: 'DEMO' | 'LIVE_AUTHORIZED';
      confirmLivePhrase?: string;
    } = {}) => {
      const res = await fetch('/api/mobile-agent/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      });
      const body = (await res.json().catch(() => ({}))) as MobileAgentStatus & {
        error?: string;
        status?: MobileAgentStatus;
      };
      if (!res.ok) {
        if (body.status) setMobileAgentStatus(body.status);
        throw new Error(body.error ?? `Failed to arm phone agent (HTTP ${res.status})`);
      }
      setMobileAgentStatus(body);
      return body as MobileAgentStatus;
    },
    []
  );

  const stopPhoneAgent = useCallback(async (reason?: string) => {
    const res = await fetch('/api/mobile-agent/stop', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason }),
    });
    if (!res.ok) throw new Error(`Failed to stop phone agent (HTTP ${res.status})`);
    const data = (await res.json()) as MobileAgentStatus;
    setMobileAgentStatus(data);
    return data;
  }, []);

  const setExecutionEngineMode = useCallback(async (preferredExecutionMode: ExecutionEngineMode) => {
    const res = await fetch('/api/mobile-agent/mode', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ preferredExecutionMode }),
    });
    if (!res.ok) throw new Error(`Failed to switch mode (HTTP ${res.status})`);
    const data = (await res.json()) as MobileAgentStatus;
    setMobileAgentStatus(data);
    return data;
  }, []);

  const clearMobileEmergencyStop = useCallback(async () => {
    const res = await fetch('/api/mobile-agent/clear-emergency-stop', { method: 'POST' });
    if (!res.ok) throw new Error(`Failed to clear emergency stop (HTTP ${res.status})`);
    const data = (await res.json()) as MobileAgentStatus;
    setMobileAgentStatus(data);
    return data;
  }, []);

  const resetMobileDemoChecklist = useCallback(async () => {
    const res = await fetch('/api/mobile-agent/reset-checklist', { method: 'POST' });
    if (!res.ok) throw new Error(`Failed to reset checklist (HTTP ${res.status})`);
    const data = (await res.json()) as MobileAgentStatus;
    setMobileAgentStatus(data);
    return data;
  }, []);

  const reconcileUncertainOrder = useCallback(
    async (input: {
      uncertainId: string;
      resolution: 'CONFIRMED_FILLED' | 'CONFIRMED_NOT_PLACED';
      ticketId?: string | null;
    }) => {
      const res = await fetch('/api/mobile-agent/reconcile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      });
      const body = (await res.json().catch(() => ({}))) as MobileAgentStatus & {
        error?: string;
        status?: MobileAgentStatus;
      };
      if (!res.ok) {
        if (body.status) setMobileAgentStatus(body.status);
        throw new Error(body.error ?? `Reconciliation failed (HTTP ${res.status})`);
      }
      setMobileAgentStatus(body);
      return body as MobileAgentStatus;
    },
    []
  );

  const updateMultiAiConfig = useCallback(async (partial: Partial<MultiAiConfig>) => {
    const res = await fetch('/api/multi-ai/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(partial),
    });
    const body = (await res.json().catch(() => ({}))) as (MultiAiOrchestratorSnapshot | MultiAiConfig) & {
      error?: string;
    };
    if (!res.ok) throw new Error(body.error ?? `Failed to save Multi-AI config (HTTP ${res.status})`);
    if ('config' in body && body.config) {
      setMultiAiSnapshot(body as MultiAiOrchestratorSnapshot);
      return body.config;
    }
    const cfg = body as MultiAiConfig;
    setMultiAiSnapshot((prev) => (prev ? { ...prev, config: cfg } : prev));
    return cfg;
  }, []);

  const updateVoiceSettings = useCallback(async (partial: Partial<VoiceSettingsConfig>) => {
    const res = await fetch('/api/multi-ai/voice-settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(partial),
    });
    const body = (await res.json().catch(() => ({}))) as (
      | MultiAiOrchestratorSnapshot
      | VoiceSettingsConfig
    ) & { error?: string };
    if (!res.ok) throw new Error(body.error ?? `Failed to save voice settings (HTTP ${res.status})`);
    if ('voiceSettings' in body && body.voiceSettings) {
      setMultiAiSnapshot(body as MultiAiOrchestratorSnapshot);
      return body.voiceSettings;
    }
    const vs = body as VoiceSettingsConfig;
    setMultiAiSnapshot((prev) => (prev ? { ...prev, voiceSettings: vs } : prev));
    return vs;
  }, []);

  const evaluateMultiAiNow = useCallback(async (tf?: TimeframeKey, force = true) => {
    const res = await fetch('/api/multi-ai/evaluate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ timeframe: tf ?? timeframeRef.current, force }),
    });
    const body = (await res.json().catch(() => ({}))) as MultiAiOrchestratorSnapshot & {
      error?: string;
    };
    if (!res.ok) throw new Error(body.error ?? `Multi-AI evaluation failed (HTTP ${res.status})`);
    setMultiAiSnapshot(body);
    return body;
  }, []);

  const testAiProvider = useCallback(
    async (provider: AiProviderId, evaluateHistorical = true) => {
      const res = await fetch('/api/multi-ai/test-provider', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider, evaluateHistorical }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        testResult?: { ok?: boolean; error?: string; modelsCount?: number };
        snapshot?: MultiAiOrchestratorSnapshot;
        error?: string;
      };
      if (body.snapshot) {
        setMultiAiSnapshot(body.snapshot);
      }
      if (!res.ok) throw new Error(body.error ?? `Provider test failed (HTTP ${res.status})`);
      return body;
    },
    []
  );

  const refreshAiCatalogs = useCallback(async () => {
    const res = await fetch('/api/multi-ai/refresh-models', { method: 'POST' });
    const body = (await res.json().catch(() => ({}))) as MultiAiOrchestratorSnapshot & {
      error?: string;
    };
    if (!res.ok) throw new Error(body.error ?? `Catalog refresh failed (HTTP ${res.status})`);
    setMultiAiSnapshot(body);
    return body;
  }, []);

  const updateAndroidOverlaySettings = useCallback(
    async (partial: Partial<AndroidOverlaySettings>) => {
      const res = await fetch('/api/overlay/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(partial),
      });
      const body = (await res.json().catch(() => ({}))) as AndroidOverlaySettings & { error?: string };
      if (!res.ok) throw new Error(body.error ?? `Overlay settings save failed (HTTP ${res.status})`);
      setAndroidOverlaySettings(body);
      return body;
    },
    []
  );

  const claimAdminPasscode = useCallback(
    async (passcode: string) => {
      const res = await fetch('/api/admin/auth/claim', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        token?: string;
        status?: AdminAuthStatus;
        error?: string;
      };
      if (!res.ok || !body.token) {
        throw new Error(body.error ?? `Admin claim failed (HTTP ${res.status})`);
      }
      setAdminToken(body.token);
      if (body.status) setAdminAuthStatus(body.status);
      await refreshAdminStatus(body.token);
    },
    [refreshAdminStatus]
  );

  const loginAdmin = useCallback(
    async (passcode: string) => {
      const res = await fetch('/api/admin/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        token?: string;
        status?: AdminAuthStatus;
        error?: string;
      };
      if (!res.ok || !body.token) {
        throw new Error(body.error ?? `Admin sign-in failed (HTTP ${res.status})`);
      }
      setAdminToken(body.token);
      if (body.status) setAdminAuthStatus(body.status);
      await refreshAdminStatus(body.token);
    },
    [refreshAdminStatus]
  );

  const logoutAdmin = useCallback(async () => {
    const tok = adminTokenRef.current;
    await fetch('/api/admin/auth/logout', {
      method: 'POST',
      headers: tok ? { Authorization: `Bearer ${tok}` } : undefined,
    }).catch(() => undefined);
    setAdminToken(null);
    setCredentialStatuses(null);
    setAdminAuthStatus((prev) => ({ ...prev, authenticated: false, expiresAt: null }));
  }, []);

  const saveApiCredential = useCallback(
    async (provider: AiProviderId, secretKey: string, isRotation = false) => {
      const tok = adminTokenRef.current;
      if (!tok) throw new Error('Sign in as Administrator first.');
      const endpoint = isRotation ? '/api/admin/credentials/rotate' : '/api/admin/credentials/set';
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${tok}`,
        },
        body: JSON.stringify({ provider, secretKey }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        credentials?: { groq: CredentialStatusEntry; huggingface: CredentialStatusEntry };
        snapshot?: MultiAiOrchestratorSnapshot;
        error?: string;
      };
      if (!res.ok) throw new Error(body.error ?? `Credential update failed (HTTP ${res.status})`);
      if (body.credentials) setCredentialStatuses(body.credentials);
      if (body.snapshot) setMultiAiSnapshot(body.snapshot);
    },
    []
  );

  const revokeApiCredential = useCallback(async (provider: AiProviderId) => {
    const tok = adminTokenRef.current;
    if (!tok) throw new Error('Sign in as Administrator first.');
    const res = await fetch('/api/admin/credentials/revoke', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tok}`,
      },
      body: JSON.stringify({ provider }),
    });
    const body = (await res.json().catch(() => ({}))) as {
      credentials?: { groq: CredentialStatusEntry; huggingface: CredentialStatusEntry };
      snapshot?: MultiAiOrchestratorSnapshot;
      error?: string;
    };
    if (!res.ok) throw new Error(body.error ?? `Credential revoke failed (HTTP ${res.status})`);
    if (body.credentials) setCredentialStatuses(body.credentials);
    if (body.snapshot) setMultiAiSnapshot(body.snapshot);
  }, []);

  const testApiCredential = useCallback(async (provider: AiProviderId) => {
    const tok = adminTokenRef.current;
    if (!tok) throw new Error('Sign in as Administrator first.');
    const res = await fetch('/api/admin/credentials/test', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tok}`,
      },
      body: JSON.stringify({ provider }),
    });
    const body = (await res.json().catch(() => ({}))) as {
      testResult?: { ok?: boolean; error?: string; modelsCount?: number };
      credentials?: { groq: CredentialStatusEntry; huggingface: CredentialStatusEntry };
      snapshot?: MultiAiOrchestratorSnapshot;
      error?: string;
    };
    if (body.credentials) setCredentialStatuses(body.credentials);
    if (body.snapshot) setMultiAiSnapshot(body.snapshot);
    if (!res.ok) throw new Error(body.error ?? `Credential test failed (HTTP ${res.status})`);
    return body;
  }, []);

  const updateQuotaPolicy = useCallback(
    async (partial: { maxRequestsPerMinutePerUser?: number; maxDailyAiCallsPerUser?: number }) => {
      const tok = adminTokenRef.current;
      if (!tok) throw new Error('Sign in as Administrator first.');
      const res = await fetch('/api/admin/credentials/quotas', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${tok}`,
        },
        body: JSON.stringify(partial),
      });
      const body = (await res.json().catch(() => ({}))) as {
        quotaPolicy?: UsageQuotaPolicy;
        error?: string;
      };
      if (!res.ok || !body.quotaPolicy) {
        throw new Error(body.error ?? `Quota update failed (HTTP ${res.status})`);
      }
      setQuotaPolicy(body.quotaPolicy);
      return body.quotaPolicy;
    },
    []
  );

  const resync = useCallback(async () => {
    const res = await fetch('/api/xauusd/resync', { method: 'POST' });
    if (!res.ok) {
      throw new Error(`Resync failed (HTTP ${res.status})`);
    }
    const payload = (await res.json()) as MarketSnapshotPayload;
    setTick(payload.tick);
    setRecentTicks(payload.recentTicks);
    setSymbolMeta(payload.symbolMeta);
    setHealth(payload.health);
    if (timeframeRef.current === 'M1') {
      setCandles(payload.candlesM1);
      setCandleGapsDetected(payload.candleGapsDetected);
    } else {
      await fetchTimeframeCandles(timeframeRef.current);
    }
    await refreshSignal(timeframeRef.current);
  }, [fetchTimeframeCandles, refreshSignal]);

  return {
    tick,
    recentTicks,
    candles,
    timeframe,
    setTimeframe,
    isLoadingTimeframe,
    timeframeError,
    candleGapsDetected,
    symbolMeta,
    health,
    sseConnected,
    signalSnapshot,
    signalAuditHistory,
    riskConfig,
    blackoutConfig,
    signalLoading,
    signalError,
    mt5Status,
    mobileAgentStatus,
    multiAiSnapshot,
    latestVoiceEvent,
    androidOverlaySettings,
    adminAuthStatus,
    credentialStatuses,
    quotaPolicy,
    refreshSignal,
    updatePolicy,
    updateRiskConfig,
    updateBlackoutConfig,
    updateMt5Controls,
    executeMt5Trade,
    closeMt5Position,
    triggerEmergencyStop,
    resetDemoAccount,
    startTradingOnPhone,
    stopPhoneAgent,
    setExecutionEngineMode,
    clearMobileEmergencyStop,
    resetMobileDemoChecklist,
    reconcileUncertainOrder,
    updateMultiAiConfig,
    updateVoiceSettings,
    evaluateMultiAiNow,
    testAiProvider,
    refreshAiCatalogs,
    updateAndroidOverlaySettings,
    claimAdminPasscode,
    loginAdmin,
    logoutAdmin,
    saveApiCredential,
    revokeApiCredential,
    testApiCredential,
    updateQuotaPolicy,
    resync,
  };
}
