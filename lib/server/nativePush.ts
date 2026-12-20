import { createHash } from 'node:crypto';
import { getMessaging } from 'firebase-admin/messaging';
import { adminDb } from './firebaseAdmin';
import { signReplyToken } from './replyTokens';

type Ticket = { id?: string; status?: string; details?: { error?: string } };
type PushInput = { targetUid: string; type: string; title: string; message: string; url: string; dispatchId: string; deviceId?: string; conversationId?: string; checkReceipts?: boolean };
/** Brand gold behind the white status-bar icon. */
const ACCENT = '#D4A843';
/** Android channels are immutable once created, so each sound/icon generation gets new ids. */
export function nativeChannel(soundVersion: unknown, type: string, dm: boolean): string {
  const call = type === 'INCOMING_CALL';
  if (Number(soundVersion) >= 3) return call ? 'calls-v3' : dm ? 'messages-v3' : 'activity-v3';
  if (soundVersion === 2) return call ? 'calls-v2' : 'messages-v2';
  return call ? 'calls' : 'messages';
}
function headers() { return { 'Content-Type': 'application/json', ...(process.env.EXPO_ACCESS_TOKEN ? { Authorization: `Bearer ${process.env.EXPO_ACCESS_TOKEN}` } : {}) }; }
function errorCode(error: unknown) { return String((error as { code?: string })?.code || 'delivery-failed').slice(0, 100); }
async function recordDelivery(deviceId: string, uid: string, token: string, delivery: Record<string, unknown>, invalid = false) {
  const db = adminDb(), ref = db.collection('nativePushDevices').doc(deviceId);
  await db.runTransaction(async tx => {
    const latest = await tx.get(ref), current = latest.data();
    // A delayed result must never disable or expose the next account's registration.
    if (!current || current.uid !== uid || current.token !== token) return;
    tx.set(ref, { ...current, ...(invalid ? { enabled: false } : {}), lastDelivery: { ...delivery, at: new Date().toISOString() } });
  });
}
/** Expo acceptance is not delivery. Preserve provider errors instead of silently discarding receipts. */
export async function checkNativePushReceipts() {
  const db = adminDb(), pending = await db.collection('nativePushReceipts').orderBy('createdAt', 'asc').limit(100).get();
  const rows = pending.docs.filter(row => Date.now() - Date.parse(row.data().createdAt) >= 15 * 60000);
  if (!rows.length) return;
  const response = await fetch('https://exp.host/--/api/v2/push/getReceipts', { method: 'POST', headers: headers(), body: JSON.stringify({ ids: rows.map(row => row.id) }), signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw Error('Push receipt service unavailable.');
  const result = await response.json() as { data?: Record<string, Ticket> };
  for (const row of rows) {
    const receipt = result.data?.[row.id], data = row.data();
    if (!receipt && Date.now() - Date.parse(data.createdAt) < 23 * 3600000) continue;
    const device = await db.collection('nativePushDevices').doc(data.deviceId).get();
    if (device.data()?.token === data.token) {
      const code = receipt?.details?.error || (!receipt ? 'receipt-timeout' : undefined);
      if (!device.data()?.lastDelivery || device.data()?.lastDelivery?.dispatchId === data.dispatchId) await recordDelivery(data.deviceId, device.data()!.uid, data.token, {
        status: receipt?.status === 'ok' ? 'accepted' : 'error', provider: 'expo', ...(code ? { code } : {}),
      }, code === 'DeviceNotRegistered');
      if (code) console.error('[native push receipt]', code);
    }
    await row.ref.delete();
  }
}
export async function sendNativePush(input: PushInput) {
  const db = adminDb(), devices = await db.collection('nativePushDevices').where('uid', '==', input.targetUid).get();
  const unique = [...new Map(devices.docs
    .filter(row => row.data().enabled !== false && (!input.deviceId || row.id === input.deviceId))
    .map(row => [row.data().token as string, row])).values()];
  let sent = 0, failures = 0, duplicates = 0;
  await Promise.all(unique.map(async device => {
    const current = device.data(), token = current.token as string, provider = current.provider === 'fcm' ? 'fcm' : 'expo';
    const id = createHash('sha256').update(input.dispatchId).update('\0native\0').update(token).digest('hex');
    const marker = db.collection('pushDispatches').doc(id);
    try { await marker.create({ targetUid: input.targetUid, kind: input.type, createdAt: new Date().toISOString() }); }
    catch (error) { if ((error as { code?: number }).code === 6) { duplicates++; return; } throw error; }
    try {
      const latest = (await device.ref.get()).data();
      if (latest?.uid !== input.targetUid || latest.token !== token || latest.enabled === false) { await marker.delete(); return; }
      const call = input.type === 'INCOMING_CALL', version = Number(current.soundVersion) || 1, custom = version >= 2;
      const dm = input.type === 'NEW_MESSAGE' && !!input.conversationId, channelId = nativeChannel(current.soundVersion, input.type, dm);
      const replyToken = dm ? (() => { try { return signReplyToken(input.targetUid, input.conversationId!); } catch { return undefined; } })() : undefined;
      const data = { url: input.url, type: input.type, targetUid: input.targetUid, eventId: input.dispatchId, ...(dm ? { conversationId: input.conversationId! } : {}), ...(replyToken ? { replyToken } : {}), ...(input.type === 'PUSH_TEST' ? { kind: 'notification-test' } : {}) };
      if (provider === 'fcm') {
        // body retains Expo's native tap/foreground data serialization contract.
        const tag = input.conversationId ? 'dm-' + input.conversationId : id, ttl = call ? 60000 : 24 * 3600000;
        if (dm && version >= 3) {
          // Data-only, so the app draws it with Reply and Mark as read. Expo presents it natively
          // while the app is closed and hands it to the JS handler while the app is open.
          await getMessaging().send({
            token,
            data: { ...data, body: JSON.stringify(data), title: input.title, message: input.message, tag, channelId,
              categoryId: 'dm', color: ACCENT, sound: 'notification.mp3', vibrate: 'true' },
            android: { priority: 'high', ttl },
          });
        } else {
          // Android displays this notification even when the JavaScript process is closed.
          await getMessaging().send({
            token, notification: { title: input.title, body: input.message },
            data: { ...data, body: JSON.stringify(data), message: input.message, tag },
            android: { priority: 'high', ttl,
              notification: { channelId, tag, sound: custom ? (call ? 'ringtone' : 'notification') : 'default', visibility: 'private', defaultVibrateTimings: true,
                ...(version >= 3 ? { icon: 'notification_icon', color: ACCENT } : {}) } },
          });
        }
      } else {
        const response = await fetch('https://exp.host/--/api/v2/push/send', {
          method: 'POST', headers: headers(), signal: AbortSignal.timeout(10000),
          body: JSON.stringify({ to: token, title: input.title, body: input.message,
            sound: custom ? (call ? 'ringtone.mp3' : 'notification.mp3') : 'default',
            priority: 'high', channelId, ttl: call ? 60 : 86400, data }),
        });
        if (!response.ok) throw Object.assign(Error('Push service unavailable.'), { code: 'expo/http-' + response.status });
        const result = await response.json() as { data?: Ticket | Ticket[] }, ticket = Array.isArray(result.data) ? result.data[0] : result.data;
        if (ticket?.status !== 'ok' || !ticket.id) throw Object.assign(Error('Push rejected.'), { code: ticket?.details?.error || 'expo/rejected' });
        await db.collection('nativePushReceipts').doc(ticket.id).set({ token, deviceId: device.id, dispatchId: input.dispatchId, createdAt: new Date().toISOString() });
      }
      sent++;
      await recordDelivery(device.id, input.targetUid, token, { status: 'accepted', provider, dispatchId: input.dispatchId }).catch(() => {});
    } catch (error) {
      const code = errorCode(error);
      await marker.delete().catch(() => {});
      await recordDelivery(device.id, input.targetUid, token, { status: 'error', provider, code, dispatchId: input.dispatchId },
        code === 'DeviceNotRegistered' || code === 'messaging/registration-token-not-registered' || code === 'messaging/invalid-registration-token').catch(() => {});
      console.error('[native push dispatch]', provider, code);
      failures++;
    }
  }));
  // Current pushes have already been handed off. Legacy Expo installations still need receipt checks.
  if (input.checkReceipts !== false) await checkNativePushReceipts().catch(error => console.error('[native push receipts]', errorCode(error)));
  return Response.json({ success: failures === 0, registeredDevices: unique.length, accepted: sent, duplicates, failures }, { status: failures && !sent ? 502 : 200 });
}


