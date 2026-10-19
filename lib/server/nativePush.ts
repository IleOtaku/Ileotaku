import { createHash } from 'node:crypto';
import { adminDb } from './firebaseAdmin';
type Ticket = { id?: string; status?: string; details?: { error?: string } };
function headers() { return { 'Content-Type': 'application/json', ...(process.env.EXPO_ACCESS_TOKEN ? { Authorization: `Bearer ${process.env.EXPO_ACCESS_TOKEN}` } : {}) }; }
/** Receipts are checked on subsequent dispatches and by the protected receipt worker. */
export async function checkNativePushReceipts() {
  const db = adminDb(), pending = await db.collection('nativePushReceipts').orderBy('createdAt', 'asc').limit(100).get();
  const rows = pending.docs.filter(row => Date.now() - Date.parse(row.data().createdAt) >= 15 * 60000);
  if (!rows.length) return;
  const response = await fetch('https://exp.host/--/api/v2/push/getReceipts', { method: 'POST', headers: headers(), body: JSON.stringify({ ids: rows.map(row => row.id) }), signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw Error('Push receipt service unavailable.');
  const result = await response.json() as { data?: Record<string, Ticket> };
  for (const row of rows) {
    const receipt = result.data?.[row.id];
    if (!receipt && Date.now() - Date.parse(row.data().createdAt) < 23 * 3600000) continue;
    if (receipt?.details?.error === 'DeviceNotRegistered') { const current = await db.collection('nativePushDevices').doc(row.data().deviceId).get(); if (current.data()?.token === row.data().token) await current.ref.delete(); }
    await row.ref.delete();
  }
}
export async function sendNativePush(input: { targetUid: string; type: string; title: string; message: string; url: string; dispatchId: string }) {
  const db = adminDb(), devices = await db.collection('nativePushDevices').where('uid', '==', input.targetUid).get();
  const unique = [...new Map(devices.docs.filter(row => row.data().enabled !== false).map(row => [row.data().token as string, row])).values()];
  let sent = 0, failures = 0;
  for (const device of unique) {
    const token = device.data().token as string, id = createHash('sha256').update(input.dispatchId).update('\0expo\0').update(token).digest('hex'), marker = db.collection('pushDispatches').doc(id);
    try { await marker.create({ targetUid: input.targetUid, kind: input.type, createdAt: new Date().toISOString() }); } catch (error) { if ((error as { code?: number }).code === 6) continue; throw error; }
    try {
      const call = input.type === 'INCOMING_CALL', custom = device.data().soundVersion === 2;
      const response = await fetch('https://exp.host/--/api/v2/push/send', { method: 'POST', headers: headers(), signal: AbortSignal.timeout(10000), body: JSON.stringify({ to: token, title: input.title, body: input.message, sound: custom ? (call ? 'ringtone.mp3' : 'notification.mp3') : 'default', priority: 'high', channelId: custom ? (call ? 'calls-v2' : 'messages-v2') : (call ? 'calls' : 'messages'), ttl: call ? 60 : 3600, data: { url: input.url, type: input.type, targetUid: input.targetUid } }) });
      if (!response.ok) throw Error('Push service unavailable.');
      const result = await response.json() as { data?: Ticket | Ticket[] }, ticket = Array.isArray(result.data) ? result.data[0] : result.data;
      if (ticket?.status !== 'ok' || !ticket.id) { if (ticket?.details?.error === 'DeviceNotRegistered') await device.ref.delete(); throw Error('Push rejected.'); }
      await db.collection('nativePushReceipts').doc(ticket.id).set({ token, deviceId: device.id, createdAt: new Date().toISOString() });
      sent++;
    } catch { await marker.delete().catch(() => {}); failures++; }
  }
  await checkNativePushReceipts().catch(() => {});
  return Response.json({ success: failures === 0, accepted: sent }, { status: failures && !sent ? 502 : 200 });
}

