import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  AiProviderId,
  CredentialSource,
  CredentialStatusEntry,
  ProviderHealthStatus,
} from '../src/shared/multiAiTypes.ts';

interface EncryptedVaultRecord {
  ivB64: string;
  tagB64: string;
  ciphertextB64: string;
  maskedKey: string;
  updatedAt: string;
  rotatedCount: number;
  lastValidatedAt: string | null;
  validationStatus: ProviderHealthStatus;
  validationNote: string | null;
}

interface PersistedVaultFile {
  version: 1;
  saltHex: string;
  entries: Partial<Record<AiProviderId, EncryptedVaultRecord>>;
}

export function maskSecretValue(secret: string): string {
  const clean = secret.trim();
  if (!clean) return '••••';
  if (clean.length <= 8) return `${clean.slice(0, 2)}••••`;
  return `${clean.slice(0, 4)}••••${clean.slice(-4)}`;
}

export class CredentialVault {
  private readonly filePath: string;
  private saltHex: string;
  private entries: Partial<Record<AiProviderId, EncryptedVaultRecord>> = {};
  private runtimeStatusOverrides = new Map<
    AiProviderId,
    { status: ProviderHealthStatus; note: string | null; checkedAt: string }
  >();

  constructor(dataDir = path.resolve(process.cwd(), 'data')) {
    this.filePath = path.join(dataDir, 'credentials.vault.json');
    this.saltHex = crypto.randomBytes(16).toString('hex');
    this.load();
  }

  private deriveAesKey(saltHex: string): Buffer {
    const masterInput =
      process.env.CREDENTIAL_VAULT_KEY?.trim() ||
      process.env.ADMIN_PASSCODE?.trim() ||
      process.env.OVERLAY_SESSION_SECRET?.trim() ||
      process.env.GEMINI_API_KEY?.trim() ||
      `${os.hostname()}:${process.cwd()}:gold-intelligence-pro-vault-v1`;

    return crypto.scryptSync(masterInput, Buffer.from(saltHex, 'hex'), 32);
  }

  private load(): void {
    try {
      if (!fs.existsSync(this.filePath)) return;
      const raw = fs.readFileSync(this.filePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<PersistedVaultFile>;
      if (typeof parsed.saltHex === 'string' && parsed.saltHex.length >= 16) {
        this.saltHex = parsed.saltHex;
      }
      if (parsed.entries && typeof parsed.entries === 'object') {
        this.entries = parsed.entries;
      }
    } catch {
      this.entries = {};
    }
  }

  private save(): void {
    try {
      const dir = path.dirname(this.filePath);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      const payload: PersistedVaultFile = {
        version: 1,
        saltHex: this.saltHex,
        entries: this.entries,
      };
      fs.writeFileSync(this.filePath, JSON.stringify(payload, null, 2), {
        encoding: 'utf8',
        mode: 0o600,
      });
    } catch {
      // Non-fatal persistence write failure
    }
  }

  private getEnvSecret(provider: AiProviderId): string | null {
    const raw =
      provider === 'groq'
        ? (process.env.GROQ_API_KEY ?? '').trim()
        : (process.env.HF_TOKEN ?? '').trim();
    return raw.length > 0 ? raw : null;
  }

  private decryptVaultRecord(rec: EncryptedVaultRecord): string | null {
    try {
      const key = this.deriveAesKey(this.saltHex);
      const iv = Buffer.from(rec.ivB64, 'base64');
      const tag = Buffer.from(rec.tagB64, 'base64');
      const ciphertext = Buffer.from(rec.ciphertextB64, 'base64');
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAuthTag(tag);
      const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
      return plain.trim() || null;
    } catch {
      return null;
    }
  }

  /**
   * Resolves active credential exclusively for backend outbound API calls.
   * Priority: process.env Secret Manager -> AES-256-GCM Encrypted Admin Vault.
   */
  resolveSecret(provider: AiProviderId): {
    secret: string | null;
    source: CredentialSource;
  } {
    const envSecret = this.getEnvSecret(provider);
    if (envSecret) {
      return { secret: envSecret, source: 'env' };
    }
    const vaultRec = this.entries[provider];
    if (vaultRec) {
      const decrypted = this.decryptVaultRecord(vaultRec);
      if (decrypted) {
        return { secret: decrypted, source: 'vault' };
      }
    }
    return { secret: null, source: 'none' };
  }

  setCredential(provider: AiProviderId, rawSecret: string, isRotation = false): CredentialStatusEntry {
    const clean = rawSecret.trim();
    if (clean.length < 8) {
      throw new Error(`${provider.toUpperCase()} API credential appears too short (minimum 8 characters).`);
    }
    if (clean.length > 512) {
      throw new Error('Credential exceeds maximum accepted length.');
    }

    const key = this.deriveAesKey(this.saltHex);
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const encrypted = Buffer.concat([cipher.update(clean, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();

    const prevCount = this.entries[provider]?.rotatedCount ?? 0;
    const nowIso = new Date().toISOString();

    this.entries[provider] = {
      ivB64: iv.toString('base64'),
      tagB64: tag.toString('base64'),
      ciphertextB64: encrypted.toString('base64'),
      maskedKey: maskSecretValue(clean),
      updatedAt: nowIso,
      rotatedCount: isRotation || Boolean(this.entries[provider]) ? prevCount + 1 : 0,
      lastValidatedAt: null,
      validationStatus: 'degraded',
      validationNote: 'Credential saved securely in AES-256-GCM vault; run Test Connection to verify.',
    };
    this.runtimeStatusOverrides.delete(provider);
    this.save();
    return this.getCredentialStatus(provider);
  }

  revokeCredential(provider: AiProviderId): CredentialStatusEntry {
    delete this.entries[provider];
    this.runtimeStatusOverrides.delete(provider);
    this.save();
    return this.getCredentialStatus(provider);
  }

  recordValidationResult(
    provider: AiProviderId,
    status: ProviderHealthStatus,
    note: string | null
  ): void {
    const nowIso = new Date().toISOString();
    this.runtimeStatusOverrides.set(provider, { status, note, checkedAt: nowIso });
    const rec = this.entries[provider];
    if (rec) {
      rec.lastValidatedAt = nowIso;
      rec.validationStatus = status;
      rec.validationNote = note;
      this.save();
    }
  }

  getCredentialStatus(provider: AiProviderId, runtimeStatus?: ProviderHealthStatus): CredentialStatusEntry {
    const envSecret = this.getEnvSecret(provider);
    const vaultRec = this.entries[provider];
    const override = this.runtimeStatusOverrides.get(provider);

    if (envSecret) {
      return {
        provider,
        configured: true,
        source: 'env',
        maskedKey: maskSecretValue(envSecret),
        status: runtimeStatus ?? override?.status ?? 'degraded',
        updatedAt: null,
        rotatedCount: 0,
        lastValidatedAt: override?.checkedAt ?? null,
        validationNote: override?.note ?? 'Provided by backend environment secrets (process.env).',
      };
    }

    if (vaultRec) {
      const decryptable = this.decryptVaultRecord(vaultRec) !== null;
      return {
        provider,
        configured: decryptable,
        source: decryptable ? 'vault' : 'none',
        maskedKey: vaultRec.maskedKey,
        status: decryptable
          ? (runtimeStatus ?? override?.status ?? vaultRec.validationStatus)
          : 'invalid_key',
        updatedAt: vaultRec.updatedAt,
        rotatedCount: vaultRec.rotatedCount,
        lastValidatedAt: override?.checkedAt ?? vaultRec.lastValidatedAt,
        validationNote: decryptable
          ? (override?.note ?? vaultRec.validationNote)
          : 'Vault ciphertext could not be decrypted with current CREDENTIAL_VAULT_KEY; re-enter credential.',
      };
    }

    return {
      provider,
      configured: false,
      source: 'none',
      maskedKey: null,
      status: 'offline',
      updatedAt: null,
      rotatedCount: 0,
      lastValidatedAt: null,
      validationNote: 'No credential configured in environment secrets or encrypted vault.',
    };
  }

  getAllStatuses(runtimeStatuses?: Partial<Record<AiProviderId, ProviderHealthStatus>>): {
    groq: CredentialStatusEntry;
    huggingface: CredentialStatusEntry;
  } {
    return {
      groq: this.getCredentialStatus('groq', runtimeStatuses?.groq),
      huggingface: this.getCredentialStatus('huggingface', runtimeStatuses?.huggingface),
    };
  }
}
