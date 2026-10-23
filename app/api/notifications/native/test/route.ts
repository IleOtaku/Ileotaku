import { randomUUID } from 'node:crypto';
import { after } from 'next/server';
import { authenticate, adminDb, handle, HttpError } from '@/lib/server/firebaseAdmin';
import { sendNativePush } from '@/lib/server/nativePush';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;
const validId = (id: unknown): id is string => typeof id === 'string' && /^[A-Za-z0-9_-]{20,100}$/.test(id);

/** A self-only, device-scoped diagnostic. The delay runs on the server, after the app can close. */
export async function POST(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request), body = await request.json().catch(() => ({}));
    if (!validId(body.installationId)) throw new HttpError(400, 'Invalid device.');
    const db = adminDb(), ref = db.collection('nativePushDevices').doc(body.installationId), testId = 'test:' + randomUUID();
    await db.runTransaction(async tx => {
      const device = await tx.get(ref), data = device.data();
      if (data?.uid !== caller.uid || data.enabled === false) throw new HttpError(400, 'Enable notifications on this phone first.');
      if (Date.now() - Date.parse(data.lastTestAt || '') < 60000) throw new HttpError(429, 'Wait one minute before testing again.');
      tx.set(ref, { ...data, lastTestAt: new Date().toISOString(), lastTestId: testId });
    });
    after(async () => {
      await new Promise(resolve => setTimeout(resolve, 15000));
      await sendNativePush({ targetUid: caller.uid, deviceId: body.installationId, type: 'PUSH_TEST',
        title: 'ÍléOtaku is reaching you', message: 'This notification came from the server while you were away.', url: '/notifications', dispatchId: testId });
    });
    return Response.json({ testId, delaySeconds: 15 }, { headers: { 'Cache-Control': 'no-store' } });
  });
}
export async function GET(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request), id = new URL(request.url).searchParams.get('installationId');
    if (!validId(id)) throw new HttpError(400, 'Invalid device.');
    const device = (await adminDb().collection('nativePushDevices').doc(id).get()).data();
    if (device?.uid !== caller.uid) throw new HttpError(404, 'This phone is not registered.');
    return Response.json({ enabled: device.enabled !== false, lastDelivery: device.lastDelivery || null,
      lastTestId: device.lastTestId || null, lastTestAt: device.lastTestAt || null }, { headers: { 'Cache-Control': 'no-store' } });
  });
}
