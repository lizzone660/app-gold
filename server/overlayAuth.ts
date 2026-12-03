import crypto from 'node:crypto';

const EPHEMERAL_OVERLAY_SECRET = crypto.randomBytes(32).toString('hex');

function getOverlaySigningSecret(): string {
  const configured = (process.env.OVERLAY_SESSION_SECRET ?? '').trim();
  return configured.length >= 16 ? configured : EPHEMERAL_OVERLAY_SECRET;
}

export type OverlayTokenScope = 'overlay:read' | 'mobile-agent:control';

export interface OverlayTokenPayload {
  sub: string;
  scope: OverlayTokenScope;
  iat: number;
  exp: number;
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

export function issueOverlayToken(
  ttlSeconds = 24 * 60 * 60,
  scope: OverlayTokenScope = 'overlay:read'
): {
  token: string;
  expiresAt: string;
  scope: OverlayTokenScope;
} {
  const nowSec = Math.floor(Date.now() / 1000);
  const payload: OverlayTokenPayload = {
    sub: scope === 'mobile-agent:control' ? 'android-mobile-agent' : 'android-floating-overlay',
    scope,
    iat: nowSec,
    exp: nowSec + ttlSeconds,
  };
  const headerB64 = toBase64Url(JSON.stringify({ alg: 'HS256', typ: 'GIP-OVL' }));
  const payloadB64 = toBase64Url(JSON.stringify(payload));
  const data = `${headerB64}.${payloadB64}`;
  const sigB64 = toBase64Url(
    crypto.createHmac('sha256', getOverlaySigningSecret()).update(data).digest()
  );

  return {
    token: `${data}.${sigB64}`,
    expiresAt: new Date(payload.exp * 1000).toISOString(),
    scope,
  };
}

export function verifyOverlayBearerHeader(
  authHeader: string | undefined,
  allowedScopes: OverlayTokenScope[] = ['overlay:read', 'mobile-agent:control']
): { valid: boolean; payload?: OverlayTokenPayload; reason?: string } {
  const raw = (authHeader ?? '').trim();
  if (!raw.toLowerCase().startsWith('bearer ')) {
    return { valid: false, reason: 'Missing Bearer token' };
  }
  const token = raw.slice(7).trim();
  const parts = token.split('.');
  if (parts.length !== 3) {
    return { valid: false, reason: 'Malformed overlay token' };
  }
  const [headerB64, payloadB64, sigB64] = parts;
  const data = `${headerB64}.${payloadB64}`;
  const expectedSig = toBase64Url(
    crypto.createHmac('sha256', getOverlaySigningSecret()).update(data).digest()
  );

  const a = Buffer.from(sigB64, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { valid: false, reason: 'Invalid overlay token signature' };
  }

  try {
    const parsed = JSON.parse(fromBase64Url(payloadB64)) as OverlayTokenPayload;
    if (!allowedScopes.includes(parsed.scope)) {
      return { valid: false, reason: 'Insufficient token scope' };
    }
    const nowSec = Math.floor(Date.now() / 1000);
    if (typeof parsed.exp !== 'number' || parsed.exp <= nowSec) {
      return { valid: false, reason: 'Overlay token expired' };
    }
    return { valid: true, payload: parsed };
  } catch {
    return { valid: false, reason: 'Unreadable overlay token payload' };
  }
}
