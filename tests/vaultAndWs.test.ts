import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { WebSocket } from 'ws';
import { AdminAuthService } from '../server/adminAuth.ts';
import { CredentialVault, maskSecretValue } from '../server/credentialVault.ts';
import { GroqService } from '../server/groqService.ts';
import { HuggingFaceService } from '../server/huggingfaceService.ts';
import { issueOverlayToken } from '../server/overlayAuth.ts';
import { SignalWebSocketHub } from '../server/signalWsHub.ts';
import {
  DEFAULT_ANDROID_OVERLAY_SETTINGS,
  DEFAULT_MULTI_AI_CONFIG,
  DEFAULT_VOICE_SETTINGS,
} from '../src/shared/multiAiTypes.ts';
import type { BiQuoteService } from '../server/biquoteService.ts';

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('AdminAuthService supports first-run scrypt claim, login, logout revocation, and per-user quotas', () => {
  const prevEnvPass = process.env.ADMIN_PASSCODE;
  delete process.env.ADMIN_PASSCODE;

  const dir = makeTempDir('gip-admin-');
  try {
    const auth = new AdminAuthService(dir);
    assert.equal(auth.getAuthStatus().needsFirstRunClaim, true);

    const shortAttempt = auth.claimFirstRunAdmin('1234');
    assert.equal(shortAttempt.ok, false);

    const claimed = auth.claimFirstRunAdmin('GoldVault#2026!');
    assert.equal(claimed.ok, true);
    assert.ok(claimed.token);

    // Second claim must be blocked
    const dupClaim = auth.claimFirstRunAdmin('AnotherPass#99');
    assert.equal(dupClaim.ok, false);

    // Persisted reload should verify login cleanly
    const reloaded = new AdminAuthService(dir);
    assert.equal(reloaded.getAuthStatus().needsFirstRunClaim, false);

    const badLogin = reloaded.login('wrong-passcode');
    assert.equal(badLogin.ok, false);

    const goodLogin = reloaded.login('GoldVault#2026!');
    assert.equal(goodLogin.ok, true);
    assert.ok(goodLogin.token);

    const verified = reloaded.verifyAdminBearer(`Bearer ${goodLogin.token}`);
    assert.equal(verified.valid, true);

    // Revoke session token on sign-out
    const revoked = reloaded.revokeAdminToken(`Bearer ${goodLogin.token}`);
    assert.equal(revoked, true);
    assert.equal(reloaded.verifyAdminBearer(`Bearer ${goodLogin.token}`).valid, false);

    // Per-user rate limit & daily quota enforcement
    reloaded.updateQuotaPolicy({ maxRequestsPerMinutePerUser: 2, maxDailyAiCallsPerUser: 5 });
    assert.equal(reloaded.checkAndConsumeUserQuota('user-alpha').allowed, true);
    assert.equal(reloaded.checkAndConsumeUserQuota('user-alpha').allowed, true);
    const limited = reloaded.checkAndConsumeUserQuota('user-alpha');
    assert.equal(limited.allowed, false);
    assert.match(limited.reason ?? '', /rate limit/i);

    // Separate user still has quota
    assert.equal(reloaded.checkAndConsumeUserQuota('user-beta').allowed, true);
  } finally {
    if (prevEnvPass !== undefined) process.env.ADMIN_PASSCODE = prevEnvPass;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('CredentialVault encrypts secrets via AES-256-GCM, masks outputs, tracks rotations, and prioritizes process.env', () => {
  const prevGroq = process.env.GROQ_API_KEY;
  const prevHf = process.env.HF_TOKEN;
  delete process.env.GROQ_API_KEY;
  delete process.env.HF_TOKEN;

  const dir = makeTempDir('gip-vault-');
  try {
    assert.equal(maskSecretValue('gsk_1234567890abcdef'), 'gsk_••••cdef');

    const vault = new CredentialVault(dir);
    const fakeGroqSecret = 'gsk_test_99887766554433221100';
    const initialStatus = vault.setCredential('groq', fakeGroqSecret);
    assert.equal(initialStatus.configured, true);
    assert.equal(initialStatus.source, 'vault');
    assert.equal(initialStatus.maskedKey, 'gsk_••••1100');

    // Disk file must never contain plaintext secret
    const vaultFileRaw = fs.readFileSync(path.join(dir, 'credentials.vault.json'), 'utf8');
    assert.equal(vaultFileRaw.includes(fakeGroqSecret), false);

    // Reloading from disk decrypts identically
    const vault2 = new CredentialVault(dir);
    assert.equal(vault2.resolveSecret('groq').secret, fakeGroqSecret);

    // Rotation increments count from 0 -> 1
    const rotated = vault2.setCredential('groq', 'gsk_rotated_alpha_beta_9999', true);
    assert.equal(rotated.rotatedCount, 1);

    // process.env overrides vault secret
    process.env.GROQ_API_KEY = 'gsk_env_priority_override_value';
    const envResolved = vault2.resolveSecret('groq');
    assert.equal(envResolved.source, 'env');
    assert.equal(envResolved.secret, 'gsk_env_priority_override_value');
    delete process.env.GROQ_API_KEY;

    // Revocation clears vault entry cleanly
    const revokedStatus = vault2.revokeCredential('groq');
    assert.equal(revokedStatus.configured, false);
    assert.equal(revokedStatus.source, 'none');
    assert.equal(vault2.resolveSecret('groq').secret, null);
  } finally {
    if (prevGroq !== undefined) process.env.GROQ_API_KEY = prevGroq;
    if (prevHf !== undefined) process.env.HF_TOKEN = prevHf;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('GroqService and HuggingFaceService detect 401 invalid_key and 429 rate_limited using CredentialVault', async () => {
  const prevGroq = process.env.GROQ_API_KEY;
  const prevHf = process.env.HF_TOKEN;
  const origFetch = globalThis.fetch;
  delete process.env.GROQ_API_KEY;
  delete process.env.HF_TOKEN;

  const dir = makeTempDir('gip-providers-');
  try {
    const vault = new CredentialVault(dir);
    vault.setCredential('groq', 'gsk_invalid_test_secret_1234');
    vault.setCredential('huggingface', 'hf_invalid_test_secret_1234');

    const groq = new GroqService(vault);
    const hf = new HuggingFaceService(vault);

    // Mock 401 invalid key responses
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ error: { message: 'Invalid API key' } }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;

    const groq401 = await groq.testConnection({
      ...DEFAULT_MULTI_AI_CONFIG.groq,
      modelId: 'llama-3.3-70b-versatile',
    });
    assert.equal(groq401.ok, false);
    assert.equal(groq.getMetrics(true).status, 'invalid_key');
    assert.equal(vault.getCredentialStatus('groq').status, 'invalid_key');

    await assert.rejects(() =>
      hf.analyzeMarketContext({
        config: { ...DEFAULT_MULTI_AI_CONFIG.huggingface, modelId: 'Qwen/Qwen2.5-72B-Instruct' },
        maxRetries: 0,
        cooldownOnRateLimitMs: 30_000,
        systemPrompt: 'test',
        userPrompt: 'test',
        dataTimestamp: new Date().toISOString(),
        timeframe: 'M1',
        bypassValidationGate: true,
      })
    );
    assert.equal(hf.getMetrics(true).status, 'invalid_key');

    // Mock 429 rate limit responses
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ error: { message: 'Too many requests' } }), {
        status: 429,
        headers: { 'Content-Type': 'application/json', 'retry-after': '10' },
      })) as typeof fetch;

    await assert.rejects(() =>
      groq.analyzeMarketContext({
        config: { ...DEFAULT_MULTI_AI_CONFIG.groq, modelId: 'llama-3.3-70b-versatile' },
        maxRetries: 0,
        cooldownOnRateLimitMs: 10_000,
        systemPrompt: 'test',
        userPrompt: 'test',
        dataTimestamp: new Date().toISOString(),
        timeframe: 'M1',
      })
    );
    assert.equal(groq.getMetrics(true).status, 'rate_limited');
  } finally {
    globalThis.fetch = origFetch;
    if (prevGroq !== undefined) process.env.GROQ_API_KEY = prevGroq;
    if (prevHf !== undefined) process.env.HF_TOKEN = prevHf;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('SignalWebSocketHub rejects unauthenticated upgrades and streams hello, overlay, pong, and deduplicated voiceAlert frames', async () => {
  class MockBiQuote extends EventEmitter {
    getOverlaySnapshot(timeframe = 'M1') {
      return {
        symbol: 'XAUUSD',
        generatedAt: new Date().toISOString(),
        bid: 3885.4,
        ask: 3885.7,
        mid: 3885.55,
        spreadUsd: 0.3,
        healthStatus: 'LIVE',
        quoteAgeMs: 120,
        marketState: 'open',
        signal: {
          timeframe,
          alertId: 'sig-ws-1',
          decision: 'BUY',
          buttonState: 'CONFIRMED',
          expiresAt: new Date(Date.now() + 90_000).toISOString(),
          buyPowerPct: 76.4,
          sellPowerPct: 23.6,
          confluenceScore: 8.6,
          adaptiveThreshold: 7.5,
          projectedMovePips: 19.5,
          entryPrice: 3885.55,
          stopLoss: 3883.8,
          tp1: 3887.5,
          tp2: 3889.2,
          recommendedLots: 0.05,
        },
        voiceSettings: DEFAULT_VOICE_SETTINGS,
        overlaySettings: DEFAULT_ANDROID_OVERLAY_SETTINGS,
      };
    }
    getHealth() {
      return { status: 'LIVE', quoteAgeMs: 120 };
    }
  }

  const mockBiquote = new MockBiQuote();
  const server = http.createServer((_req, res) => {
    res.writeHead(404);
    res.end();
  });
  const hub = new SignalWebSocketHub(mockBiquote as unknown as BiQuoteService, server);

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });

  try {
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    const wsUrl = `ws://127.0.0.1:${addr.port}/ws/signals?timeframe=M1`;

    // 1. Unauthenticated connection must fail
    await assert.rejects(
      () =>
        new Promise<void>((resolve, reject) => {
          const badWs = new WebSocket(wsUrl);
          badWs.on('open', () => {
            badWs.close();
            resolve();
          });
          badWs.on('error', reject);
          badWs.on('unexpected-response', (_req, resp) => {
            reject(new Error(`Rejected with HTTP ${resp.statusCode}`));
          });
        })
    );

    // 2. Authenticated connection receives hello + overlay, pong, and deduplicated voiceAlert
    const { token } = issueOverlayToken(300, 'overlay:read');
    const received: Array<{ type: string; data?: Record<string, unknown> }> = [];

    const ws = await new Promise<WebSocket>((resolve, reject) => {
      const client = new WebSocket(wsUrl, {
        headers: { Authorization: `Bearer ${token}` },
      });
      client.on('message', (raw) => {
        received.push(JSON.parse(raw.toString('utf8')));
      });
      client.on('open', () => resolve(client));
      client.on('error', reject);
    });

    // Wait briefly for initial hello + overlay frames
    await new Promise((r) => setTimeout(r, 80));
    assert.ok(received.some((m) => m.type === 'hello'));
    const overlayMsg = received.find((m) => m.type === 'overlay');
    assert.ok(overlayMsg);
    assert.equal((overlayMsg?.data?.signal as Record<string, unknown>)?.buyPowerPct, 76.4);

    // Ping -> Pong
    ws.send(JSON.stringify({ type: 'ping' }));
    await new Promise((r) => setTimeout(r, 50));
    assert.ok(received.some((m) => m.type === 'pong'));

    // Duplicate voiceAlert event ID must only be delivered once
    const voicePayload = { id: 'voice-evt-99', type: 'BUY_CONFIRMED', reason: 'Test' };
    mockBiquote.emit('voiceAlert', voicePayload);
    mockBiquote.emit('voiceAlert', voicePayload);
    await new Promise((r) => setTimeout(r, 60));
    const voiceMsgs = received.filter((m) => m.type === 'voiceAlert');
    assert.equal(voiceMsgs.length, 1);

    ws.close();
    await new Promise((r) => setTimeout(r, 40));
  } finally {
    hub.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
