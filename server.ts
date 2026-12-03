import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import {
  TIMEFRAME_MAP,
  type TimeframeKey,
} from './src/shared/marketTypes.ts';
import type { IndicatorParams } from './src/shared/indicatorTypes.ts';
import { BiQuoteService } from './server/biquoteService.ts';
import { issueOverlayToken, verifyOverlayBearerHeader } from './server/overlayAuth.ts';
import { SignalWebSocketHub } from './server/signalWsHub.ts';

const PORT = Number(process.env.PORT ?? 3000);
const isProduction = process.env.NODE_ENV === 'production';

const PolicyUpdateSchema = z.object({
  targetLiveAgeMs: z.number().finite().min(500).max(10_000).optional(),
  warnAfterMs: z.number().finite().min(500).max(15_000).optional(),
  blockSignalsAfterMs: z.number().finite().min(1000).max(30_000).optional(),
});

const IndicatorEvalBodySchema = z.object({
  timeframe: z.enum(['M1', 'M5', 'M15', 'M30', 'H1', 'H4', 'D1']).default('M1'),
  params: z.record(z.string(), z.number().finite().positive()).optional(),
});

const RiskConfigUpdateSchema = z.object({
  accountBalanceUsd: z.number().finite().min(100).max(10_000_000).optional(),
  riskPerTradePct: z.number().finite().min(0.1).max(10).optional(),
  maxDailyLossPct: z.number().finite().min(0.5).max(25).optional(),
  maxOpenPositions: z.number().int().min(1).max(10).optional(),
  maxSpreadUsd: z.number().finite().min(0.05).max(5).optional(),
  maxSpreadAtrRatio: z.number().finite().min(0.05).max(1.5).optional(),
  maxSlippageUsd: z.number().finite().min(0.05).max(3).optional(),
  minRiskReward: z.number().finite().min(1.0).max(10).optional(),
  minTargetPips: z.number().int().min(10).max(200).optional(),
  signalExpirySeconds: z.number().int().min(15).max(600).optional(),
  atrSlMultiplier: z.number().finite().min(0.5).max(5).optional(),
  tp1R: z.number().finite().min(0.5).max(5).optional(),
  tp2R: z.number().finite().min(1.0).max(8).optional(),
  tp3R: z.number().finite().min(1.5).max(12).optional(),
  thresholdProfile: z.enum(['CONSERVATIVE', 'ADAPTIVE', 'SCALP_AGGRESSIVE']).optional(),
  requireCandleClose: z.boolean().optional(),
});

const BlackoutConfigUpdateSchema = z.object({
  enabled: z.boolean().optional(),
  preEventMinutes: z.number().int().min(1).max(180).optional(),
  postEventMinutes: z.number().int().min(1).max(180).optional(),
  minimumImportance: z.enum(['high', 'medium']).optional(),
  currencies: z.array(z.string().min(2).max(5)).optional(),
});

const AiAnalystRequestSchema = z.object({
  question: z.string().max(1000).optional(),
  timeframe: z.enum(['M1', 'M5', 'M15', 'M30', 'H1', 'H4', 'D1']).default('M1'),
});

const MultiAiConfigUpdateSchema = z.object({
  groq: z
    .object({
      enabled: z.boolean().optional(),
      modelId: z.string().max(160).optional(),
      temperature: z.number().finite().min(0).max(1).optional(),
      maxTokens: z.number().int().min(128).max(4096).optional(),
      timeoutMs: z.number().int().min(2000).max(60_000).optional(),
    })
    .optional(),
  huggingface: z
    .object({
      enabled: z.boolean().optional(),
      modelId: z.string().max(200).optional(),
      providerPreference: z.string().max(64).optional(),
      temperature: z.number().finite().min(0).max(1).optional(),
      maxTokens: z.number().int().min(128).max(4096).optional(),
      timeoutMs: z.number().int().min(2000).max(60_000).optional(),
      allowUnvalidatedModel: z.boolean().optional(),
    })
    .optional(),
  primaryProvider: z.enum(['groq', 'huggingface']).optional(),
  secondaryProvider: z.enum(['groq', 'huggingface']).optional(),
  analysisIntervalMs: z.number().int().min(10_000).max(600_000).optional(),
  minScoreForDeepAnalysis: z.number().finite().min(0).max(10).optional(),
  enableProviderFallback: z.boolean().optional(),
  cooldownOnRateLimitMs: z.number().int().min(5000).max(300_000).optional(),
  maxRetries: z.number().int().min(0).max(5).optional(),
  requireAgreementForTrade: z.boolean().optional(),
});

const VoiceSettingsUpdateSchema = z.object({
  enabled: z.boolean().optional(),
  voiceGender: z.enum(['any', 'male', 'female']).optional(),
  language: z.enum(['en', 'sw']).optional(),
  detailLevel: z.enum(['QUICK', 'DETAILED']).optional(),
  speed: z.number().finite().min(0.6).max(2.0).optional(),
  volume: z.number().finite().min(0).max(1).optional(),
  beepFrequencyHz: z.number().int().min(300).max(2400).optional(),
  repetitions: z.number().int().min(1).max(5).optional(),
  soundAlertsEnabled: z.boolean().optional(),
  vibrationEnabled: z.boolean().optional(),
  quietHoursEnabled: z.boolean().optional(),
  quietHoursStart: z.string().regex(/^\d{1,2}:\d{2}$/).optional(),
  quietHoursEnd: z.string().regex(/^\d{1,2}:\d{2}$/).optional(),
  announceConfirmedSignals: z.boolean().optional(),
  announceInvalidated: z.boolean().optional(),
  announceExpired: z.boolean().optional(),
  announceTradeExecuted: z.boolean().optional(),
  announceTradeRejected: z.boolean().optional(),
  announceSlTpHits: z.boolean().optional(),
  announceConnectionLost: z.boolean().optional(),
});

const AdminPasscodeSchema = z.object({
  passcode: z.string().min(4).max(128),
});

const CredentialSetSchema = z.object({
  provider: z.enum(['groq', 'huggingface']),
  secretKey: z.string().min(8).max(512),
});

const CredentialProviderSchema = z.object({
  provider: z.enum(['groq', 'huggingface']),
});

const QuotaPolicyUpdateSchema = z.object({
  maxRequestsPerMinutePerUser: z.number().int().min(1).max(120).optional(),
  maxDailyAiCallsPerUser: z.number().int().min(5).max(10_000).optional(),
});

const AndroidOverlaySettingsSchema = z.object({
  floatingModeEnabled: z.boolean().optional(),
  backgroundMonitoringEnabled: z.boolean().optional(),
  overlayOperationMode: z.enum(['SIGNAL_MODE', 'TRADING_MODE']).optional(),
  panelSize: z.enum(['COMPACT', 'STANDARD', 'LARGE']).optional(),
  panelTransparency: z.number().finite().min(0.35).max(1.0).optional(),
  autoReconnectEnabled: z.boolean().optional(),
});

const OverlayOrderSchema = z.object({
  timeframe: z.enum(['M1', 'M5', 'M15', 'M30', 'H1', 'H4', 'D1']).default('M1'),
  side: z.enum(['BUY', 'SELL']),
  signalId: z.string().min(3).max(160),
  confirmedStep2: z.boolean(),
  requestedLots: z.number().finite().min(0.01).max(50).optional(),
});

const MultiAiEvaluateSchema = z.object({
  timeframe: z.enum(['M1', 'M5', 'M15', 'M30', 'H1', 'H4', 'D1']).default('M1'),
  force: z.boolean().default(true),
});

const MultiAiTestProviderSchema = z.object({
  provider: z.enum(['groq', 'huggingface']),
  evaluateHistorical: z.boolean().default(true),
});

function getUserQuotaKey(req: express.Request): string {
  const clientHeader = typeof req.headers['x-client-id'] === 'string' ? req.headers['x-client-id'].trim() : '';
  return clientHeader || req.ip || 'default-operator';
}

const Mt5ControlsSchema = z.object({
  signalAlertsEnabled: z.boolean().optional(),
  autoExecutionEnabled: z.boolean().optional(),
  executionMode: z.enum(['DEMO', 'LIVE_EA']).optional(),
  confirmLiveAuthorization: z.string().max(64).optional(),
  emergencyStop: z.boolean().optional(),
});

const Mt5ExecuteSchema = z.object({
  timeframe: z.enum(['M1', 'M5', 'M15', 'M30', 'H1', 'H4', 'D1']).default('M1'),
  requestedSide: z.enum(['BUY', 'SELL']).optional(),
  requestedLots: z.number().finite().min(0.01).max(50).optional(),
});

const Mt5CloseSchema = z.object({
  ticketId: z.string().min(3).max(80),
});

const Mt5ResetDemoSchema = z.object({
  balanceUsd: z.number().finite().min(100).max(10_000_000).default(10_000),
});

const EaHeartbeatSchema = z.object({
  login: z.string().min(1).max(64),
  server: z.string().min(1).max(128),
  bid: z.number().finite().positive(),
  ask: z.number().finite().positive(),
  balanceUsd: z.number().finite().nonnegative(),
  equityUsd: z.number().finite().nonnegative(),
  freeMarginUsd: z.number().finite().nonnegative(),
});

const EaConfirmSchema = z.object({
  orderRefId: z.string().min(1).max(80),
  alertId: z.string().min(1).max(120),
  mt5TicketId: z.string().min(1).max(80).nullable(),
  success: z.boolean(),
  executedPrice: z.number().finite().positive().nullable(),
  side: z.enum(['BUY', 'SELL']),
  lots: z.number().finite().positive(),
  stopLoss: z.number().finite().nonnegative(),
  takeProfit: z.number().finite().nonnegative(),
  message: z.string().max(500),
});

const MobileAgentModeSchema = z.object({
  preferredExecutionMode: z.enum(['ANDROID_UI_AUTOMATION', 'MT5_EA_VPS']),
});

const MobileAgentStartSchema = z.object({
  autoExecutePhoneOrders: z.boolean().optional(),
  safetyMode: z.enum(['DEMO', 'LIVE_AUTHORIZED']).optional(),
  confirmLivePhrase: z.string().max(80).optional(),
});

const MobileAgentStopSchema = z.object({
  reason: z.string().max(200).optional(),
});

const MobileAgentReconcileSchema = z.object({
  uncertainId: z.string().min(3).max(80),
  resolution: z.enum(['CONFIRMED_FILLED', 'CONFIRMED_NOT_PLACED']),
  ticketId: z.string().max(64).nullable().optional(),
});

const MobileAgentHeartbeatSchema = z.object({
  deviceModel: z.string().min(1).max(120),
  accessibilityEnabled: z.boolean(),
  mediaProjectionActive: z.boolean(),
  overlayPermissionGranted: z.boolean(),
  overlayRunning: z.boolean(),
  notificationPermissionGranted: z.boolean().optional(),
  batteryOptimizationExempt: z.boolean().optional(),
  androidVersion: z.string().max(40).nullable().optional(),
  lastSignalIdReceived: z.string().max(160).nullable().optional(),
  screenUnlocked: z.boolean(),
  mt5Installed: z.boolean(),
  mt5Foreground: z.boolean(),
});

const MobileAgentUiNodeSchema = z.object({
  text: z.string().max(500),
  resourceId: z.string().max(200).optional(),
  className: z.string().max(200).optional(),
  clickable: z.boolean().optional(),
  editable: z.boolean().optional(),
  bounds: z
    .object({
      left: z.number().finite(),
      top: z.number().finite(),
      right: z.number().finite(),
      bottom: z.number().finite(),
    })
    .optional(),
});

const MobileAgentObserveSchema = z.object({
  detectedAppPackage: z.string().max(160).nullable(),
  uiNodes: z.array(MobileAgentUiNodeSchema).max(150),
  screenshotBase64: z.string().max(6_000_000).optional(),
  screenshotMimeType: z.enum(['image/jpeg', 'image/png']).optional(),
  useGeminiVision: z.boolean().optional(),
  timeframe: z.enum(['M1', 'M5', 'M15', 'M30', 'H1', 'H4', 'D1']).optional(),
});

const MobileAgentDispatchResultSchema = z.object({
  commandId: z.string().min(1).max(120),
  dispatched: z.boolean(),
  uncertainReason: z.string().max(300).optional(),
  alertId: z.string().max(120).optional(),
  side: z.enum(['BUY', 'SELL']).optional(),
  lots: z.number().finite().positive().max(50).optional(),
  requestedPrice: z.number().finite().nonnegative().optional(),
  stopLoss: z.number().finite().nonnegative().optional(),
  takeProfit: z.number().finite().nonnegative().optional(),
});

async function bootstrap() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '8mb' }));

  const biquote = new BiQuoteService();
  await biquote.start();
  let wsHub: SignalWebSocketHub | null = null;

  // Lightweight Cloud Run readiness / health check endpoint
  app.get('/api/health', (_req, res) => {
    const h = biquote.getHealth();
    res.json({
      ok: true,
      service: 'GOLD INTELLIGENCE PRO',
      feedStatus: h.status,
      quoteAgeMs: h.quoteAgeMs,
      wsClients: wsHub?.getConnectedCount() ?? 0,
    });
  });

  // Snapshot endpoint: latest tick, recent ticks, M1 candles, symbol metadata, connection health
  app.get('/api/xauusd/snapshot', (_req, res) => {
    res.json(biquote.getSnapshot());
  });

  // Dedicated health endpoint
  app.get('/api/xauusd/health', (_req, res) => {
    res.json(biquote.getHealth());
  });

  // Historical OHLC endpoint for supported timeframes
  app.get('/api/xauusd/ohlc', async (req, res) => {
    const tfParam = String(req.query.timeframe ?? 'M1').toUpperCase() as TimeframeKey;
    const limitParam = Number(req.query.limit ?? 300);

    if (!(tfParam in TIMEFRAME_MAP)) {
      res.status(400).json({ error: `Unsupported timeframe: ${tfParam}` });
      return;
    }

    if (tfParam === 'M1') {
      const snapshot = biquote.getSnapshot();
      res.json({
        symbol: 'XAUUSD',
        timeframe: 'M1',
        candles: snapshot.candlesM1,
        gapsDetected: snapshot.candleGapsDetected,
      });
      return;
    }

    try {
      const candles = await biquote.fetchOhlc(tfParam, Number.isFinite(limitParam) ? limitParam : 300);
      res.json({
        symbol: 'XAUUSD',
        timeframe: tfParam,
        candles,
        gapsDetected: 0,
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to fetch OHLC data from BiQuote',
      });
    }
  });

  // Indicator engine endpoints (single timeframe & multi-timeframe comparison matrix)
  app.get('/api/xauusd/indicators', async (req, res) => {
    const tfParam = String(req.query.timeframe ?? 'M1').toUpperCase() as TimeframeKey;
    if (!(tfParam in TIMEFRAME_MAP)) {
      res.status(400).json({ error: `Unsupported timeframe: ${tfParam}` });
      return;
    }
    try {
      const evaluation = await biquote.evaluateIndicators(tfParam);
      res.json({
        symbol: 'XAUUSD',
        timeframe: tfParam,
        health: biquote.getHealth(),
        evaluation,
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to evaluate indicators',
      });
    }
  });

  app.post('/api/xauusd/indicators', async (req, res) => {
    const parsed = IndicatorEvalBodySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues.map((i) => i.message).join('; ') });
      return;
    }
    try {
      const evaluation = await biquote.evaluateIndicators(
        parsed.data.timeframe,
        parsed.data.params as Partial<IndicatorParams> | undefined
      );
      res.json({
        symbol: 'XAUUSD',
        timeframe: parsed.data.timeframe,
        health: biquote.getHealth(),
        evaluation,
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to evaluate indicators',
      });
    }
  });

  app.get('/api/xauusd/indicators/mtf', async (_req, res) => {
    try {
      const rows = await biquote.evaluateMultiTimeframe();
      res.json({
        symbol: 'XAUUSD',
        generatedAt: new Date().toISOString(),
        health: biquote.getHealth(),
        rows,
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to compute multi-timeframe matrix',
      });
    }
  });

  // Live macro & cross-market context (XAGUSD, DXY, D1 anchor bars, BiQuote USD calendar)
  app.get('/api/xauusd/macro', async (_req, res) => {
    try {
      const macro = await biquote.fetchMacroCrossMarketContext();
      res.json(macro);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to fetch macro cross-market context',
      });
    }
  });

  // Phase 3: SMC geometry + 200-method evaluation endpoint
  app.get('/api/xauusd/analysis200', async (req, res) => {
    const tfParam = String(req.query.timeframe ?? 'M1').toUpperCase() as TimeframeKey;
    if (!(tfParam in TIMEFRAME_MAP)) {
      res.status(400).json({ error: `Unsupported timeframe: ${tfParam}` });
      return;
    }
    try {
      const result = await biquote.evaluateAnalysis200(tfParam);
      res.json(result);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to evaluate 200-method analysis',
      });
    }
  });

  // Phase 5: Adaptive Market Power, M1 Entry Intelligence & Audit History
  app.get('/api/xauusd/signal', async (req, res) => {
    const tfParam = String(req.query.timeframe ?? 'M1').toUpperCase() as TimeframeKey;
    if (!(tfParam in TIMEFRAME_MAP)) {
      res.status(400).json({ error: `Unsupported timeframe: ${tfParam}` });
      return;
    }
    try {
      const payload = await biquote.evaluateSignalDecision(tfParam);
      res.json(payload);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to evaluate signal engine',
      });
    }
  });

  app.get('/api/xauusd/signals/history', (req, res) => {
    const tfRaw = req.query.timeframe ? String(req.query.timeframe).toUpperCase() : undefined;
    if (tfRaw && !(tfRaw in TIMEFRAME_MAP)) {
      res.status(400).json({ error: `Unsupported timeframe: ${tfRaw}` });
      return;
    }
    const records = biquote.getSignalAuditHistory(tfRaw as TimeframeKey | undefined);
    res.json({ records, count: records.length });
  });

  app.get('/api/xauusd/risk-config', (_req, res) => {
    res.json(biquote.getRiskConfig());
  });

  app.post('/api/xauusd/risk-config', (req, res) => {
    const parsed = RiskConfigUpdateSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues.map((i) => i.message).join('; ') });
      return;
    }
    const updated = biquote.updateRiskConfig(parsed.data);
    res.json(updated);
  });

  app.get('/api/xauusd/blackout-config', (_req, res) => {
    res.json(biquote.getBlackoutConfig());
  });

  app.post('/api/xauusd/blackout-config', (req, res) => {
    const parsed = BlackoutConfigUpdateSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues.map((i) => i.message).join('; ') });
      return;
    }
    const updated = biquote.updateBlackoutConfig(parsed.data);
    res.json(updated);
  });

  // Phase 6: Live Gold News Intelligence & Multi-AI Intelligence Endpoints
  app.get('/api/xauusd/news', async (_req, res) => {
    try {
      const payload = await biquote.getNewsIntelligence();
      res.json(payload);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to fetch live Gold news intelligence',
      });
    }
  });

  app.post('/api/xauusd/ai-analyst', async (req, res) => {
    const quota = biquote.adminAuth.checkAndConsumeUserQuota(getUserQuotaKey(req));
    if (!quota.allowed) {
      res.status(429).json({ error: quota.reason ?? 'AI request quota reached.' });
      return;
    }
    const parsed = AiAnalystRequestSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues.map((i) => i.message).join('; ') });
      return;
    }
    try {
      const briefing = await biquote.askGeminiAnalyst(
        parsed.data.question,
        parsed.data.timeframe
      );
      res.json(briefing);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gemini AI Analyst request failed';
      const status =
        msg.includes('GEMINI_API_KEY') || msg.includes('API_KEY_INVALID') || msg.includes('PERMISSION_DENIED')
          ? 400
          : msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED')
            ? 429
            : 502;
      res.status(status).json({ error: msg });
    }
  });

  // Admin RBAC Authentication & AES-256-GCM Encrypted API Credential Vault Routes
  const requireAdmin: express.RequestHandler = (req, res, next) => {
    const check = biquote.adminAuth.verifyAdminBearer(req.headers.authorization);
    if (!check.valid) {
      res.status(401).json({ error: check.reason ?? 'Administrator authorization required' });
      return;
    }
    next();
  };

  app.get('/api/admin/auth/status', (req, res) => {
    res.json(biquote.adminAuth.getAuthStatus(req.headers.authorization));
  });

  app.post('/api/admin/auth/claim', (req, res) => {
    const parsed = AdminPasscodeSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues.map((i) => i.message).join('; ') });
      return;
    }
    const claimed = biquote.adminAuth.claimFirstRunAdmin(parsed.data.passcode);
    if (!claimed.ok) {
      res.status(409).json({ error: claimed.error ?? 'Admin passcode already configured' });
      return;
    }
    res.json({
      token: claimed.token,
      expiresAt: claimed.expiresAt,
      status: biquote.adminAuth.getAuthStatus(`Bearer ${claimed.token}`),
    });
  });

  app.post('/api/admin/auth/login', (req, res) => {
    const parsed = AdminPasscodeSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues.map((i) => i.message).join('; ') });
      return;
    }
    const loginRes = biquote.adminAuth.login(parsed.data.passcode);
    if (!loginRes.ok) {
      res.status(401).json({ error: loginRes.error ?? 'Invalid passcode' });
      return;
    }
    res.json({
      token: loginRes.token,
      expiresAt: loginRes.expiresAt,
      status: biquote.adminAuth.getAuthStatus(`Bearer ${loginRes.token}`),
    });
  });

  app.post('/api/admin/auth/logout', (req, res) => {
    biquote.adminAuth.revokeAdminToken(req.headers.authorization);
    res.json({ ok: true, status: biquote.adminAuth.getAuthStatus(undefined) });
  });

  app.get('/api/admin/credentials/status', requireAdmin, (_req, res) => {
    const snap = biquote.getMultiAiSnapshot();
    res.json({
      credentials: biquote.vault.getAllStatuses({
        groq: snap.providers.groq.status,
        huggingface: snap.providers.huggingface.status,
      }),
      quotaPolicy: biquote.adminAuth.getQuotaPolicy(),
    });
  });

  app.post('/api/admin/credentials/set', requireAdmin, (req, res) => {
    const parsed = CredentialSetSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues.map((i) => i.message).join('; ') });
      return;
    }
    try {
      const updated = biquote.vault.setCredential(parsed.data.provider, parsed.data.secretKey, false);
      const snap = biquote.getMultiAiSnapshot();
      res.json({
        updated,
        credentials: biquote.vault.getAllStatuses({
          groq: snap.providers.groq.status,
          huggingface: snap.providers.huggingface.status,
        }),
        snapshot: snap,
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to store API credential',
      });
    }
  });

  app.post('/api/admin/credentials/rotate', requireAdmin, (req, res) => {
    const parsed = CredentialSetSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues.map((i) => i.message).join('; ') });
      return;
    }
    try {
      const updated = biquote.vault.setCredential(parsed.data.provider, parsed.data.secretKey, true);
      const snap = biquote.getMultiAiSnapshot();
      res.json({
        updated,
        credentials: biquote.vault.getAllStatuses({
          groq: snap.providers.groq.status,
          huggingface: snap.providers.huggingface.status,
        }),
        snapshot: snap,
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to rotate API credential',
      });
    }
  });

  app.post('/api/admin/credentials/revoke', requireAdmin, (req, res) => {
    const parsed = CredentialProviderSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues.map((i) => i.message).join('; ') });
      return;
    }
    const updated = biquote.vault.revokeCredential(parsed.data.provider);
    const snap = biquote.getMultiAiSnapshot();
    res.json({
      updated,
      credentials: biquote.vault.getAllStatuses({
        groq: snap.providers.groq.status,
        huggingface: snap.providers.huggingface.status,
      }),
      snapshot: snap,
    });
  });

  app.post('/api/admin/credentials/test', requireAdmin, async (req, res) => {
    const parsed = CredentialProviderSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues.map((i) => i.message).join('; ') });
      return;
    }
    try {
      const outcome = await biquote.testAiProvider(parsed.data.provider, false);
      res.json({
        testResult: outcome.testResult,
        snapshot: outcome.snapshot,
        credentials: biquote.vault.getAllStatuses({
          groq: outcome.snapshot.providers.groq.status,
          huggingface: outcome.snapshot.providers.huggingface.status,
        }),
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Credential validation failed',
      });
    }
  });

  app.post('/api/admin/credentials/quotas', requireAdmin, (req, res) => {
    const parsed = QuotaPolicyUpdateSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues.map((i) => i.message).join('; ') });
      return;
    }
    res.json({
      quotaPolicy: biquote.adminAuth.updateQuotaPolicy(parsed.data),
    });
  });

  // Multi-AI Orchestration, Admin Provider Config, & Voice Signal Engine Endpoints
  app.get('/api/multi-ai/status', (_req, res) => {
    res.json(biquote.getMultiAiSnapshot());
  });

  app.post('/api/multi-ai/config', (req, res) => {
    const parsed = MultiAiConfigUpdateSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues.map((i) => i.message).join('; ') });
      return;
    }
    const base = biquote.getMultiAiSnapshot().config;
    const updated = biquote.updateMultiAiConfig({
      ...parsed.data,
      groq: parsed.data.groq ? { ...base.groq, ...parsed.data.groq } : undefined,
      huggingface: parsed.data.huggingface
        ? { ...base.huggingface, ...parsed.data.huggingface }
        : undefined,
    });
    res.json(updated);
  });

  app.post('/api/multi-ai/voice-settings', (req, res) => {
    const parsed = VoiceSettingsUpdateSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues.map((i) => i.message).join('; ') });
      return;
    }
    res.json(biquote.updateVoiceSettings(parsed.data));
  });

  app.post('/api/multi-ai/evaluate', async (req, res) => {
    const quota = biquote.adminAuth.checkAndConsumeUserQuota(getUserQuotaKey(req));
    if (!quota.allowed) {
      res.status(429).json({ error: quota.reason ?? 'Multi-AI evaluation rate limit reached.' });
      return;
    }
    const parsed = MultiAiEvaluateSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues.map((i) => i.message).join('; ') });
      return;
    }
    try {
      const snapshot = await biquote.evaluateMultiAiNow(parsed.data.timeframe, parsed.data.force);
      res.json(snapshot);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Multi-AI evaluation failed',
      });
    }
  });

  app.post('/api/multi-ai/test-provider', async (req, res) => {
    const quota = biquote.adminAuth.checkAndConsumeUserQuota(getUserQuotaKey(req));
    if (!quota.allowed) {
      res.status(429).json({ error: quota.reason ?? 'Provider test rate limit reached.' });
      return;
    }
    const parsed = MultiAiTestProviderSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues.map((i) => i.message).join('; ') });
      return;
    }
    try {
      const outcome = await biquote.testAiProvider(
        parsed.data.provider,
        parsed.data.evaluateHistorical
      );
      res.json(outcome);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Provider test failed',
      });
    }
  });

  app.post('/api/multi-ai/refresh-models', async (req, res) => {
    const quota = biquote.adminAuth.checkAndConsumeUserQuota(getUserQuotaKey(req));
    if (!quota.allowed) {
      res.status(429).json({ error: quota.reason ?? 'Model catalog refresh rate limit reached.' });
      return;
    }
    try {
      const snapshot = await biquote.refreshAiCatalogs();
      res.json(snapshot);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to refresh provider model catalogs',
      });
    }
  });

  app.get('/api/voice/events', (_req, res) => {
    const events = biquote.getRecentVoiceEvents();
    res.json({ events, count: events.length });
  });

  // Update freshness policy thresholds
  app.post('/api/xauusd/policy', (req, res) => {
    const parsed = PolicyUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues.map((i) => i.message).join('; ') });
      return;
    }
    const updated = biquote.updatePolicy(parsed.data);
    res.json({ policy: updated, health: biquote.getHealth() });
  });

  // Force symbol/OHLC resync
  app.post('/api/xauusd/resync', async (_req, res) => {
    await biquote.verifySymbolAndActiveList();
    await biquote.refreshM1Ohlc(300);
    res.json(biquote.getSnapshot());
  });

  // Exness MT5 Bridge & Safe Execution Endpoints (DEMO by default)
  app.get('/api/mt5/status', (_req, res) => {
    res.json(biquote.getMt5Status());
  });

  app.post('/api/mt5/controls', (req, res) => {
    const parsed = Mt5ControlsSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues.map((i) => i.message).join('; ') });
      return;
    }
    const result = biquote.updateMt5Controls(parsed.data);
    if (!result.ok) {
      res.status(403).json({ error: result.error ?? 'Control update rejected', status: result.status });
      return;
    }
    res.json(result.status);
  });

  app.post('/api/mt5/execute', async (req, res) => {
    const parsed = Mt5ExecuteSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues.map((i) => i.message).join('; ') });
      return;
    }
    try {
      const outcome = await biquote.executeSignalOnMt5(parsed.data);
      const code = outcome.receipt.status === 'REJECTED' ? 409 : 200;
      res.status(code).json(outcome);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'MT5 execution validation failed',
      });
    }
  });

  app.post('/api/mt5/close', (req, res) => {
    const parsed = Mt5CloseSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues.map((i) => i.message).join('; ') });
      return;
    }
    const result = biquote.closeDemoPosition(parsed.data.ticketId);
    if (!result.ok) {
      res.status(400).json({ error: result.error, status: result.status });
      return;
    }
    res.json(result.status);
  });

  app.post('/api/mt5/emergency-stop', (_req, res) => {
    res.json(biquote.triggerEmergencyStop());
  });

  app.post('/api/mt5/reset-demo', (req, res) => {
    const parsed = Mt5ResetDemoSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues.map((i) => i.message).join('; ') });
      return;
    }
    res.json(biquote.resetDemoAccount(parsed.data.balanceUsd));
  });

  // Authenticated Exness MT5 Expert Advisor Bridge Routes (requires Bearer MT5_EA_BRIDGE_SECRET)
  app.post('/api/mt5/ea/heartbeat', (req, res) => {
    if (!biquote.verifyEaSecret(req.headers.authorization)) {
      res.status(401).json({ error: 'Unauthorized MT5 EA bridge token' });
      return;
    }
    const parsed = EaHeartbeatSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues.map((i) => i.message).join('; ') });
      return;
    }
    const status = biquote.recordEaHeartbeat(parsed.data);
    res.json({ ok: true, serverTime: new Date().toISOString(), status: status.settings });
  });

  app.get('/api/mt5/ea/pending', (req, res) => {
    if (!biquote.verifyEaSecret(req.headers.authorization)) {
      res.status(401).json({ error: 'Unauthorized MT5 EA bridge token' });
      return;
    }
    const orders = biquote.consumePendingEaOrders();
    res.json({ orders });
  });

  app.post('/api/mt5/ea/confirm', (req, res) => {
    if (!biquote.verifyEaSecret(req.headers.authorization)) {
      res.status(401).json({ error: 'Unauthorized MT5 EA bridge token' });
      return;
    }
    const parsed = EaConfirmSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues.map((i) => i.message).join('; ') });
      return;
    }
    const result = biquote.confirmEaExecution(parsed.data);
    res.json(result);
  });

  // Android Native Floating Overlay Endpoints (scoped overlay:read HMAC Bearer token; zero MT5 secrets)
  app.post('/api/overlay/token', (_req, res) => {
    const issued = issueOverlayToken(24 * 60 * 60);
    res.json(issued);
  });

  app.get('/api/overlay/settings', (_req, res) => {
    res.json(biquote.getAndroidOverlaySettings());
  });

  app.post('/api/overlay/settings', (req, res) => {
    const parsed = AndroidOverlaySettingsSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues.map((i) => i.message).join('; ') });
      return;
    }
    res.json(biquote.updateAndroidOverlaySettings(parsed.data));
  });

  app.post('/api/overlay/order', async (req, res) => {
    const auth = verifyOverlayBearerHeader(req.headers.authorization, ['mobile-agent:control']);
    if (!auth.valid) {
      res.status(401).json({ error: auth.reason ?? 'Unauthorized overlay order initiation' });
      return;
    }
    const parsed = OverlayOrderSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues.map((i) => i.message).join('; ') });
      return;
    }
    try {
      const outcome = await biquote.executeOverlayManualOrder(parsed.data);
      const code = outcome.ok ? 200 : 409;
      res.status(code).json(outcome);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Overlay order execution check failed',
      });
    }
  });

  app.get('/api/overlay/snapshot', (req, res) => {
    const auth = verifyOverlayBearerHeader(req.headers.authorization, ['overlay:read', 'mobile-agent:control']);
    if (!auth.valid) {
      res.status(401).json({ error: auth.reason ?? 'Unauthorized overlay request' });
      return;
    }
    const tfParam = String(req.query.timeframe ?? 'M1').toUpperCase() as TimeframeKey;
    const tf: TimeframeKey = tfParam in TIMEFRAME_MAP ? tfParam : 'M1';
    res.json(biquote.getOverlaySnapshot(tf));
  });

  app.get('/api/overlay/stream', (req, res) => {
    const auth = verifyOverlayBearerHeader(req.headers.authorization, ['overlay:read', 'mobile-agent:control']);
    if (!auth.valid) {
      res.status(401).json({ error: auth.reason ?? 'Unauthorized overlay stream' });
      return;
    }
    const tfParam = String(req.query.timeframe ?? 'M1').toUpperCase() as TimeframeKey;
    const tf: TimeframeKey = tfParam in TIMEFRAME_MAP ? tfParam : 'M1';

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const pushOverlay = () => {
      res.write(`event: overlay\ndata: ${JSON.stringify(biquote.getOverlaySnapshot(tf))}\n\n`);
    };

    pushOverlay();

    const onChange = () => pushOverlay();
    const onVoiceAlert = (payload: unknown) => {
      res.write(`event: voiceAlert\ndata: ${JSON.stringify(payload)}\n\n`);
    };
    biquote.on('tick', onChange);
    biquote.on('signal', onChange);
    biquote.on('health', onChange);
    biquote.on('mt5', onChange);
    biquote.on('mobileAgent', onChange);
    biquote.on('overlaySettings', onChange);
    biquote.on('voiceAlert', onVoiceAlert);

    const keepAlive = setInterval(() => {
      res.write(': keepalive\n\n');
    }, 15_000);

    req.on('close', () => {
      clearInterval(keepAlive);
      biquote.off('tick', onChange);
      biquote.off('signal', onChange);
      biquote.off('health', onChange);
      biquote.off('mt5', onChange);
      biquote.off('mobileAgent', onChange);
      biquote.off('overlaySettings', onChange);
      biquote.off('voiceAlert', onVoiceAlert);
    });
  });

  // Android AI Mobile Control Agent Routes
  app.get('/api/mobile-agent/status', (_req, res) => {
    res.json(biquote.getMobileAgentStatus());
  });

  app.post('/api/mobile-agent/mode', (req, res) => {
    const parsed = MobileAgentModeSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues.map((i) => i.message).join('; ') });
      return;
    }
    res.json(biquote.setExecutionEngineMode(parsed.data.preferredExecutionMode));
  });

  app.post('/api/mobile-agent/start', (req, res) => {
    const parsed = MobileAgentStartSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues.map((i) => i.message).join('; ') });
      return;
    }
    const result = biquote.startTradingOnPhone(parsed.data);
    if (!result.ok) {
      res.status(403).json({ error: result.error ?? 'Unable to start mobile agent', status: result.status });
      return;
    }
    res.json(result.status);
  });

  app.post('/api/mobile-agent/stop', (req, res) => {
    const parsed = MobileAgentStopSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues.map((i) => i.message).join('; ') });
      return;
    }
    res.json(biquote.stopPhoneAgent(parsed.data.reason));
  });

  app.post('/api/mobile-agent/emergency-stop', (_req, res) => {
    biquote.triggerEmergencyStop();
    res.json(biquote.getMobileAgentStatus());
  });

  app.post('/api/mobile-agent/clear-emergency-stop', (_req, res) => {
    res.json(biquote.clearMobileAgentEmergencyStop());
  });

  app.post('/api/mobile-agent/reset-checklist', (_req, res) => {
    res.json(biquote.resetMobileDemoChecklist());
  });

  app.post('/api/mobile-agent/reconcile', (req, res) => {
    const parsed = MobileAgentReconcileSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues.map((i) => i.message).join('; ') });
      return;
    }
    const result = biquote.reconcileUncertainOrder(parsed.data);
    if (!result.ok) {
      res.status(404).json({ error: result.error ?? 'Uncertain order not found', status: result.status });
      return;
    }
    res.json(result.status);
  });

  app.post('/api/mobile-agent/token', (_req, res) => {
    const issued = issueOverlayToken(24 * 60 * 60, 'mobile-agent:control');
    res.json(issued);
  });

  app.post('/api/mobile-agent/heartbeat', (req, res) => {
    const auth = verifyOverlayBearerHeader(req.headers.authorization, ['mobile-agent:control']);
    if (!auth.valid) {
      res.status(401).json({ error: auth.reason ?? 'Unauthorized mobile agent heartbeat' });
      return;
    }
    const parsed = MobileAgentHeartbeatSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues.map((i) => i.message).join('; ') });
      return;
    }
    res.json(biquote.recordMobileHeartbeat(parsed.data));
  });

  app.post('/api/mobile-agent/observe', async (req, res) => {
    const auth = verifyOverlayBearerHeader(req.headers.authorization, ['mobile-agent:control']);
    if (!auth.valid) {
      res.status(401).json({ error: auth.reason ?? 'Unauthorized mobile agent observation' });
      return;
    }
    const parsed = MobileAgentObserveSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues.map((i) => i.message).join('; ') });
      return;
    }
    try {
      const outcome = await biquote.observeMobileScreen(parsed.data);
      res.json(outcome);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Mobile screen observation failed';
      const status =
        msg.includes('GEMINI_API_KEY') || msg.includes('API_KEY_INVALID') || msg.includes('PERMISSION_DENIED')
          ? 400
          : msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED')
            ? 429
            : 502;
      res.status(status).json({ error: msg });
    }
  });

  app.post('/api/mobile-agent/dispatch-result', (req, res) => {
    const auth = verifyOverlayBearerHeader(req.headers.authorization, ['mobile-agent:control']);
    if (!auth.valid) {
      res.status(401).json({ error: auth.reason ?? 'Unauthorized mobile agent dispatch report' });
      return;
    }
    const parsed = MobileAgentDispatchResultSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues.map((i) => i.message).join('; ') });
      return;
    }
    res.json(biquote.reportMobileDispatch(parsed.data));
  });

  // Server-Sent Events (SSE) live stream for ticks, connection health, signals, MT5 bridge, and Mobile Agent status
  app.get('/api/xauusd/stream', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const sendEvent = (event: string, payload: unknown) => {
      res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
    };

    // Immediately send current snapshot, MT5 bridge state, Mobile Agent, and Multi-AI state
    sendEvent('snapshot', biquote.getSnapshot());
    sendEvent('mt5', biquote.getMt5Status());
    sendEvent('mobileAgent', biquote.getMobileAgentStatus());
    sendEvent('multiAi', biquote.getMultiAiSnapshot());
    sendEvent('overlaySettings', biquote.getAndroidOverlaySettings());

    const onTick = (payload: unknown) => sendEvent('tick', payload);
    const onHealth = (payload: unknown) => sendEvent('health', payload);
    const onOhlc = (payload: unknown) => sendEvent('ohlc', payload);
    const onSignal = (payload: unknown) => sendEvent('signal', payload);
    const onMt5 = (payload: unknown) => sendEvent('mt5', payload);
    const onMobileAgent = (payload: unknown) => sendEvent('mobileAgent', payload);
    const onMultiAi = (payload: unknown) => sendEvent('multiAi', payload);
    const onOverlaySettings = (payload: unknown) => sendEvent('overlaySettings', payload);
    const onVoiceAlert = (payload: unknown) => sendEvent('voiceAlert', payload);

    biquote.on('tick', onTick);
    biquote.on('health', onHealth);
    biquote.on('ohlc', onOhlc);
    biquote.on('signal', onSignal);
    biquote.on('mt5', onMt5);
    biquote.on('mobileAgent', onMobileAgent);
    biquote.on('multiAi', onMultiAi);
    biquote.on('overlaySettings', onOverlaySettings);
    biquote.on('voiceAlert', onVoiceAlert);

    const keepAlive = setInterval(() => {
      res.write(': keepalive\n\n');
    }, 15_000);

    req.on('close', () => {
      clearInterval(keepAlive);
      biquote.off('tick', onTick);
      biquote.off('health', onHealth);
      biquote.off('ohlc', onOhlc);
      biquote.off('signal', onSignal);
      biquote.off('mt5', onMt5);
      biquote.off('mobileAgent', onMobileAgent);
      biquote.off('multiAi', onMultiAi);
      biquote.off('overlaySettings', onOverlaySettings);
      biquote.off('voiceAlert', onVoiceAlert);
    });
  });

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build output not found. Run npm run build first.');
      }
    });
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`[GOLD INTELLIGENCE PRO] Server running on http://0.0.0.0:${PORT}`);
  });
  wsHub = new SignalWebSocketHub(biquote, server);

  const shutdown = async () => {
    wsHub?.close();
    await biquote.stop();
    server.close(() => process.exit(0));
  };

  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

bootstrap().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
