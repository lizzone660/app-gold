import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AdminAuthStatus, UsageQuotaPolicy } from '../src/shared/multiAiTypes.ts';

interface PersistedAdminAuth {
  salt: string;
  hash: string;
  claimedAt: string;
}

interface AdminTokenPayload {
  jti: string;
  role: 'admin';
  iat: number;
  exp: number;
}

interface UserQuotaRecord {
  minuteWindowStartMs: number;
  minuteCount: number;
  dayKey: string;
  dailyCount: number;
}

const EPHEMERAL_ADMIN_SIGNING_KEY = crypto.randomBytes(32).toString('hex');

function getAdminSigningKey(): string {
  const configured =
    process.env.CREDENTIAL_VAULT_KEY?.trim() ||
    process.env.OVERLAY_SESSION_SECRET?.trim() ||
    process.env.ADMIN_PASSCODE?.trim();
  return configured && configured.length >= 16 ? configured : EPHEMERAL_ADMIN_SIGNING_KEY;
}

function toBase64Url(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function fromBase64Url(input: string): string {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((input.length + 3) % 4);
  return Buffer.from(padded, 'base64').toString('utf8');
}

function hashPasscodeWithSalt(passcode: string, saltHex: string): string {
  return crypto.scryptSync(passcode, Buffer.from(saltHex, 'hex'), 64).toString('hex');
}

export class AdminAuthService {
  private readonly filePath: string;
  private claimedRecord: PersistedAdminAuth | null = null;
  private revokedJtis = new Set<string>();
  private userQuotas = new Map<string, UserQuotaRecord>();
  private quotaPolicy: { maxRequestsPerMinutePerUser: number; maxDailyAiCallsPerUser: number } = {
    maxRequestsPerMinutePerUser: 20,
    maxDailyAiCallsPerUser: 250,
  };

  constructor(dataDir = path.resolve(process.cwd(), 'data')) {
    this.filePath = path.join(dataDir, 'admin-auth.json');
    this.load();
  }

  private load(): void {
    try {
      if (!fs.existsSync(this.filePath)) return;
      const raw = fs.readFileSync(this.filePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<PersistedAdminAuth>;
      if (typeof parsed.salt === 'string' && typeof parsed.hash === 'string') {
        this.claimedRecord = {
          salt: parsed.salt,
          hash: parsed.hash,
          claimedAt: parsed.claimedAt ?? new Date().toISOString(),
        };
      }
    } catch {
      this.claimedRecord = null;
    }
  }

  private save(): void {
    if (!this.claimedRecord) return;
    try {
      const dir = path.dirname(this.filePath);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(this.filePath, JSON.stringify(this.claimedRecord, null, 2), {
        encoding: 'utf8',
        mode: 0o600,
      });
    } catch {
      // Non-fatal
    }
  }

  private getEnvPasscode(): string | null {
    const raw = (process.env.ADMIN_PASSCODE ?? '').trim();
    return raw.length > 0 ? raw : null;
  }

  getAuthStatus(authHeader?: string): AdminAuthStatus {
    const envSet = this.getEnvPasscode() !== null;
    const needsFirstRunClaim = !envSet && !this.claimedRecord;
    const check = this.verifyAdminBearer(authHeader);
    return {
      passcodeConfiguredViaEnv: envSet,
      needsFirstRunClaim,
      authenticated: check.valid,
      expiresAt: check.valid && check.payload ? new Date(check.payload.exp * 1000).toISOString() : null,
    };
  }

  claimFirstRunAdmin(passcode: string): { ok: boolean; token?: string; expiresAt?: string; error?: string } {
    const clean = passcode.trim();
    if (clean.length < 8) {
      return { ok: false, error: 'Administrator passcode must be at least 8 characters.' };
    }
    if (this.getEnvPasscode() !== null || this.claimedRecord !== null) {
      return {
        ok: false,
        error: 'Administrator passcode is already configured. Sign in with your existing passcode.',
      };
    }

    const salt = crypto.randomBytes(16).toString('hex');
    const hash = hashPasscodeWithSalt(clean, salt);
    this.claimedRecord = {
      salt,
      hash,
      claimedAt: new Date().toISOString(),
    };
    this.save();

    const issued = this.issueAdminToken();
    return { ok: true, token: issued.token, expiresAt: issued.expiresAt };
  }

  login(passcode: string): { ok: boolean; token?: string; expiresAt?: string; error?: string } {
    const clean = passcode.trim();
    if (!clean) {
      return { ok: false, error: 'Passcode is required.' };
    }

    const envPass = this.getEnvPasscode();
    if (envPass !== null) {
      // Constant-time digest comparison avoids leaking length differences
      const a = crypto.createHash('sha256').update(clean).digest();
      const b = crypto.createHash('sha256').update(envPass).digest();
      if (!crypto.timingSafeEqual(a, b)) {
        return { ok: false, error: 'Invalid administrator passcode.' };
      }
      const issued = this.issueAdminToken();
      return { ok: true, token: issued.token, expiresAt: issued.expiresAt };
    }

    if (!this.claimedRecord) {
      return { ok: false, error: 'Admin passcode not yet claimed. Complete initial admin setup first.' };
    }

    const computed = Buffer.from(hashPasscodeWithSalt(clean, this.claimedRecord.salt), 'hex');
    const stored = Buffer.from(this.claimedRecord.hash, 'hex');
    if (computed.length !== stored.length || !crypto.timingSafeEqual(computed, stored)) {
      return { ok: false, error: 'Invalid administrator passcode.' };
    }

    const issued = this.issueAdminToken();
    return { ok: true, token: issued.token, expiresAt: issued.expiresAt };
  }

  issueAdminToken(ttlSeconds = 8 * 60 * 60): { token: string; expiresAt: string } {
    const nowSec = Math.floor(Date.now() / 1000);
    const payload: AdminTokenPayload = {
      jti: crypto.randomBytes(12).toString('hex'),
      role: 'admin',
      iat: nowSec,
      exp: nowSec + ttlSeconds,
    };
    const headerB64 = toBase64Url(JSON.stringify({ alg: 'HS256', typ: 'GIP-ADM' }));
    const payloadB64 = toBase64Url(JSON.stringify(payload));
    const data = `${headerB64}.${payloadB64}`;
    const sigB64 = toBase64Url(
      crypto.createHmac('sha256', getAdminSigningKey()).update(data).digest()
    );
    return {
      token: `${data}.${sigB64}`,
      expiresAt: new Date(payload.exp * 1000).toISOString(),
    };
  }

  verifyAdminBearer(authHeader: string | undefined): {
    valid: boolean;
    payload?: AdminTokenPayload;
    reason?: string;
  } {
    const raw = (authHeader ?? '').trim();
    if (!raw.toLowerCase().startsWith('bearer ')) {
      return { valid: false, reason: 'Administrator Bearer token required' };
    }
    const token = raw.slice(7).trim();
    const parts = token.split('.');
    if (parts.length !== 3) {
      return { valid: false, reason: 'Malformed administrator token' };
    }
    const [headerB64, payloadB64, sigB64] = parts;
    const data = `${headerB64}.${payloadB64}`;
    const expectedSig = toBase64Url(
      crypto.createHmac('sha256', getAdminSigningKey()).update(data).digest()
    );

    const a = Buffer.from(sigB64, 'utf8');
    const b = Buffer.from(expectedSig, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return { valid: false, reason: 'Invalid administrator session signature' };
    }

    try {
      const parsed = JSON.parse(fromBase64Url(payloadB64)) as AdminTokenPayload;
      if (parsed.role !== 'admin') {
        return { valid: false, reason: 'Insufficient privileges (admin role required)' };
      }
      if (this.revokedJtis.has(parsed.jti)) {
        return { valid: false, reason: 'Administrator session was signed out' };
      }
      const nowSec = Math.floor(Date.now() / 1000);
      if (typeof parsed.exp !== 'number' || parsed.exp <= nowSec) {
        return { valid: false, reason: 'Administrator session expired' };
      }
      return { valid: true, payload: parsed };
    } catch {
      return { valid: false, reason: 'Invalid administrator token payload' };
    }
  }

  revokeAdminToken(authHeader: string | undefined): boolean {
    const check = this.verifyAdminBearer(authHeader);
    if (!check.valid || !check.payload) return false;
    this.revokedJtis.add(check.payload.jti);
    if (this.revokedJtis.size > 500) {
      const oldest = this.revokedJtis.values().next().value;
      if (oldest) this.revokedJtis.delete(oldest);
    }
    return true;
  }

  checkAndConsumeUserQuota(userIdentity: string): {
    allowed: boolean;
    reason?: string;
    remainingDaily: number;
  } {
    const cleanId = crypto
      .createHash('sha256')
      .update(userIdentity || 'anonymous')
      .digest('hex')
      .slice(0, 16);
    const now = Date.now();
    const dayKey = new Date(now).toISOString().slice(0, 10);
    const existing = this.userQuotas.get(cleanId);

    const rec: UserQuotaRecord = existing
      ? {
          minuteWindowStartMs:
            now - existing.minuteWindowStartMs >= 60_000 ? now : existing.minuteWindowStartMs,
          minuteCount: now - existing.minuteWindowStartMs >= 60_000 ? 0 : existing.minuteCount,
          dayKey: existing.dayKey === dayKey ? dayKey : dayKey,
          dailyCount: existing.dayKey === dayKey ? existing.dailyCount : 0,
        }
      : {
          minuteWindowStartMs: now,
          minuteCount: 0,
          dayKey,
          dailyCount: 0,
        };

    if (rec.minuteCount >= this.quotaPolicy.maxRequestsPerMinutePerUser) {
      this.userQuotas.set(cleanId, rec);
      return {
        allowed: false,
        reason: `Per-user rate limit reached (${this.quotaPolicy.maxRequestsPerMinutePerUser} requests/min).`,
        remainingDaily: Math.max(0, this.quotaPolicy.maxDailyAiCallsPerUser - rec.dailyCount),
      };
    }

    if (rec.dailyCount >= this.quotaPolicy.maxDailyAiCallsPerUser) {
      this.userQuotas.set(cleanId, rec);
      return {
        allowed: false,
        reason: `Daily user AI quota reached (${this.quotaPolicy.maxDailyAiCallsPerUser} calls/day).`,
        remainingDaily: 0,
      };
    }

    rec.minuteCount += 1;
    rec.dailyCount += 1;
    this.userQuotas.set(cleanId, rec);
    return {
      allowed: true,
      remainingDaily: Math.max(0, this.quotaPolicy.maxDailyAiCallsPerUser - rec.dailyCount),
    };
  }

  updateQuotaPolicy(partial: {
    maxRequestsPerMinutePerUser?: number;
    maxDailyAiCallsPerUser?: number;
  }): UsageQuotaPolicy {
    if (typeof partial.maxRequestsPerMinutePerUser === 'number') {
      this.quotaPolicy.maxRequestsPerMinutePerUser = partial.maxRequestsPerMinutePerUser;
    }
    if (typeof partial.maxDailyAiCallsPerUser === 'number') {
      this.quotaPolicy.maxDailyAiCallsPerUser = partial.maxDailyAiCallsPerUser;
    }
    return this.getQuotaPolicy();
  }

  getQuotaPolicy(): UsageQuotaPolicy {
    const today = new Date().toISOString().slice(0, 10);
    let totalCallsToday = 0;
    for (const rec of this.userQuotas.values()) {
      if (rec.dayKey === today) totalCallsToday += rec.dailyCount;
    }
    return {
      maxRequestsPerMinutePerUser: this.quotaPolicy.maxRequestsPerMinutePerUser,
      maxDailyAiCallsPerUser: this.quotaPolicy.maxDailyAiCallsPerUser,
      activeUsersTracked: this.userQuotas.size,
      totalCallsToday,
    };
  }
}
