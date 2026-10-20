import { createPrivateKey, sign } from 'node:crypto';
import { HttpError } from './firebaseAdmin';

/** Exchange a fresh code and revoke Apple's grant before queuing a deletion request. */
export async function revokeAppleGrant(input: { code?: unknown; accessToken?: unknown; appleUserId: string }) {
  const clientId = input.code ? process.env.APPLE_CLIENT_ID : process.env.APPLE_WEB_CLIENT_ID || process.env.APPLE_CLIENT_ID;
  const team = process.env.APPLE_TEAM_ID, keyId = process.env.APPLE_KEY_ID, privateKey = process.env.APPLE_PRIVATE_KEY;
  if (!clientId || !team || !keyId || !privateKey) throw new HttpError(503, 'Apple account deletion is temporarily unavailable. Please contact support.');
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const content = `${encode({ alg: 'ES256', kid: keyId })}.${encode({ iss: team, iat: now, exp: now + 300, aud: 'https://appleid.apple.com', sub: clientId })}`;
  const key = createPrivateKey(privateKey.replace(/\\n/g, '\n'));
  const secret = `${content}.${sign('sha256', Buffer.from(content), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`;
  async function apple(path: string, body: Record<string, string>) {
    return fetch(`https://appleid.apple.com/auth/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: clientId!, client_secret: secret, ...body }), signal: AbortSignal.timeout(10000) });
  }
  let token = typeof input.accessToken === 'string' && input.accessToken.length <= 8192 ? input.accessToken : '';
  if (!token) {
    if (typeof input.code !== 'string' || !input.code || input.code.length > 4096) throw new HttpError(400, 'Verify your Apple account again to request deletion.');
    const response = await apple('token', { grant_type: 'authorization_code', code: input.code });
    const value = await response.json().catch(() => null);
    if (!response.ok || typeof value?.access_token !== 'string') throw new HttpError(400, 'Apple verification expired. Please verify your identity again.');
    // This identity token comes directly from Apple's authenticated TLS exchange, not the client.
    let identity: { sub?: string; aud?: string; iss?: string };
    try { identity = JSON.parse(Buffer.from(value.id_token.split('.')[1], 'base64url').toString('utf8')); }
    catch { throw new HttpError(400, 'Apple could not verify the account identity.'); }
    if (identity.sub !== input.appleUserId || identity.aud !== clientId || identity.iss !== 'https://appleid.apple.com') throw new HttpError(400, 'Verify with the Apple account connected to this profile.');
    token = value.access_token;
  }
  const response = await apple('revoke', { token, token_type_hint: 'access_token' });
  if (!response.ok) throw new HttpError(502, 'Apple could not revoke access yet. Please try again.');
}
