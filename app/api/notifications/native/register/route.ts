import { recordPresence } from '@/lib/server/usageMetrics';
import { authenticate, adminDb, handle, HttpError } from '@/lib/server/firebaseAdmin';
export const dynamic = 'force-dynamic';
export async function POST(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request, 'user');
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || !Number.isSafeInteger(body.epoch) || Math.abs(Date.now() - Number(body.epoch)) > 300000) throw new HttpError(400, "Invalid device session.");
    if (typeof body.installationId !== 'string' || !/^[A-Za-z0-9_-]{20,100}$/.test(body.installationId)) throw new HttpError(400, 'Invalid device registration.');
    const ref = adminDb().collection('nativePushDevices').doc(body.installationId);
    if (body.enabled === false) {
      await adminDb().runTransaction(async tx => { const snap = await tx.get(ref); if (snap.data()?.uid === caller.uid && Number(snap.data()?.epoch || 0) <= Number(body.epoch)) tx.set(ref, { ...snap.data(), enabled: false, epoch: body.epoch }); });
      return Response.json({ success: true });
    }
    const provider = body.provider === 'fcm' ? 'fcm' : 'expo';
    const validToken = typeof body.token === 'string' && (provider === 'fcm'
      ? body.platform === 'android' && /^[A-Za-z0-9:_-]{64,4096}$/.test(body.token)
      : /^(ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]{10,200}\]$/.test(body.token));
    if (!validToken || (body.platform !== 'android' && body.platform !== 'ios')) throw new HttpError(400, 'Invalid push token.');
    await adminDb().runTransaction(async tx => {
      const old = await tx.get(ref);
      if (Number(old.data()?.epoch || 0) > Number(body.epoch)) return;
      const sameDevice = old.data()?.uid === caller.uid && old.data()?.token === body.token;
      tx.set(ref, { uid: caller.uid, token: body.token, provider, platform: body.platform, enabled: true,
        soundVersion: body.soundVersion === 3 ? 3 : body.soundVersion === 2 ? 2 : 1, epoch: body.epoch, updatedAt: new Date().toISOString(),
        ...(sameDevice && old.data()?.lastDelivery ? { lastDelivery: old.data()!.lastDelivery } : {}) });
    });
    await recordPresence(adminDb(), { key: `u_${caller.uid}`, uid: caller.uid, client: "app" }).catch(() => false);
    return Response.json({ success: true });
  });
}


