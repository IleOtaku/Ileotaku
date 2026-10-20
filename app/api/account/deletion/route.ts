import { getAuth } from 'firebase-admin/auth';
import { adminDb, authenticate, handle, HttpError } from '@/lib/server/firebaseAdmin';
import { revokeAppleGrant } from '@/lib/server/appleRevocation';

export const dynamic = 'force-dynamic';
type RecordStatus = { status?: string; requestedAt?: string; dueAt?: string };
function publicStatus(value: RecordStatus | undefined) {
  return { status: value?.status || 'none', ...(value?.requestedAt ? { requestedAt: value.requestedAt } : {}), ...(value?.dueAt ? { dueAt: value.dueAt } : {}) };
}
const json = (value: unknown) => Response.json(value, { headers: { 'Cache-Control': 'no-store' } });
export async function GET(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request);
    const row = await adminDb().collection('accountDeletionRequests').doc(caller.uid).get();
    return json(publicStatus(row.data()));
  });
}
export async function POST(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request), db = adminDb();
    const body = await request.json().catch(() => ({})) as { confirmation?: unknown; source?: unknown; appleAuthorizationCode?: unknown; appleAccessToken?: unknown };
    const ref = db.collection('accountDeletionRequests').doc(caller.uid);
    const contact = db.collection('contactMessages').doc(`account-deletion-${caller.uid}`);
    if (body.confirmation === 'CANCEL') {
      const result = await db.runTransaction(async tx => {
        const row = await tx.get(ref), value = row.data();
        if (value?.status !== 'requested') throw new HttpError(409, 'This request can no longer be cancelled here. Contact support.');
        tx.update(ref, { status: 'cancelled', cancelledAt: new Date().toISOString() });
        tx.set(contact, { message: 'The account owner cancelled this deletion request. Do not process it.', status: 'read', cancelledAt: new Date().toISOString() }, { merge: true });
        return { ...publicStatus(value), status: 'cancelled' };
      });
      return json(result);
    }
    if (body.confirmation !== 'DELETE') throw new HttpError(400, 'Type DELETE to confirm your request.');
    // A stolen long-lived session cannot request erasure without fresh provider verification.
    const bearer = (request.headers.get('authorization') || '').slice(7);
    const verified = await getAuth().verifyIdToken(bearer, true).catch(() => { throw new HttpError(401, 'Sign in again to confirm account deletion.'); });
    if (verified.uid !== caller.uid || !verified.auth_time || Date.now() / 1000 - verified.auth_time > 300 || verified.auth_time > Date.now() / 1000 + 60) throw new HttpError(401, 'Verify your identity again before requesting deletion.');
    const previous = await ref.get();
    if (['requested', 'processing', 'completed'].includes(previous.data()?.status)) return json(publicStatus(previous.data()));
    const user = await getAuth().getUser(caller.uid);
    const appleIdentity = user.providerData.find(provider => provider.providerId === 'apple.com');
    if (appleIdentity) await revokeAppleGrant({ code: body.appleAuthorizationCode, accessToken: body.appleAccessToken, appleUserId: appleIdentity.uid });
    const now = Date.now(), requestedAt = new Date(now).toISOString(), dueAt = new Date(now + 30 * 86400000).toISOString();
    const result = await db.runTransaction(async tx => {
      const row = await tx.get(ref);
      if (['requested', 'processing', 'completed'].includes(row.data()?.status)) return publicStatus(row.data());
      tx.set(ref, { uid: caller.uid, status: 'requested', requestedAt, dueAt, source: body.source === 'native' ? 'native' : 'web', ...(user.providerData.some(provider => provider.providerId === 'apple.com') ? { appleGrantRevokedAt: requestedAt } : {}) });
      // Existing Admin > Contact inbox is the actual staff work queue; no new client rules.
      tx.set(contact, { name: user.displayName || 'IleOtaku reader', email: user.email || '', subject: 'ACCOUNT DELETION REQUEST', message: `Verified account owner ${caller.uid} requests permanent erasure. Deadline: ${dueAt}. Follow docs/ACCOUNT_DELETION.md. Claim the request before processing; erase associated content and media, then confirm completion by email. Do not mark resolved until erasure is complete.`, status: 'unread', createdAt: requestedAt });
      return { status: 'requested', requestedAt, dueAt };
    });
    return json(result);
  });
}
