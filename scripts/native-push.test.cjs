const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { load } = require('./test-support.cjs');
function backend() {
  const rows = new Map(), sent = [];
  function collection(path) { return { doc: id => ref(`${path}/${id}`), where: (field, op, value) => ({ get: async () => ({ docs: [...rows].filter(([key, data]) => key.startsWith(path + '/') && data[field] === value).map(([key]) => refSnap(key)) }) }), orderBy: () => ({ limit: () => ({ get: async () => ({ docs: [] }) }) }) }; }
  const refSnap = path => ({ id: path.split('/').at(-1), ref: ref(path), exists: rows.has(path), data: () => rows.get(path) });
  function ref(path) { return { path, id: path.split('/').at(-1), collection: name => collection(`${path}/${name}`), get: async () => refSnap(path), set: async data => rows.set(path, data), create: async data => { if (rows.has(path)) throw Object.assign(Error('Exists'), { code: 6 }); rows.set(path, data); }, delete: async () => rows.delete(path) }; }
  const db = { collection, runTransaction: async fn => fn({ get: async ref => refSnap(ref.path), delete: ref => rows.delete(ref.path), set: (ref, data) => rows.set(ref.path, data) }) };
  class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
  const server = { HttpError, adminDb: () => db, authenticate: async request => { const uid = request.headers.get('authorization'); if (!uid) throw new HttpError(401, 'Sign in'); return { uid, profile: {}, isSuperAdmin: false }; }, handle: async fn => { try { return await fn(); } catch (error) { return Response.json({ message: error.message }, { status: error.status || 500 }); } } };
  return { rows, sent, db, server };
}
const request = (body, uid = 'alice') => new Request('https://ileotaku.com/api', { method: 'POST', headers: { ...(uid ? { Authorization: uid } : {}), 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
test('Native device registration requires authentication, rejects bad tokens and cannot unregister another account’s device', async () => {
  const f = backend(), route = load('app/api/notifications/native/register/route.ts', { '@/lib/server/firebaseAdmin': f.server }, { Response });
  const body = { epoch: Date.now(), installationId: 'device_12345678901234567890', token: 'ExpoPushToken[valid_token_123456789]', platform: 'android' };
  assert.equal((await route.POST(request(body, ''))).status, 401); assert.equal((await route.POST(request({ ...body, token: 'bad' }))).status, 400);
  assert.equal((await route.POST(request(body))).status, 200); assert.equal(f.rows.get('nativePushDevices/' + body.installationId).uid, 'alice');
  await route.POST(request({ installationId: body.installationId, enabled: false, epoch: Date.now() }, 'bob')); assert.equal(f.rows.get('nativePushDevices/' + body.installationId).uid, 'alice');
  await route.POST(request({ ...body, epoch: body.epoch + 10 }, 'bob'));
  await route.POST(request({ ...body, epoch: body.epoch + 1 }, 'alice'));
  assert.equal(f.rows.get('nativePushDevices/' + body.installationId).uid, 'bob', 'Delayed registration cannot restore the previous account');
  await route.POST(request({ installationId: body.installationId, enabled: false, epoch: body.epoch + 11 }, 'alice'));
  assert.equal(f.rows.get('nativePushDevices/' + body.installationId).enabled, true);
});
test('Native push dispatch needs a fresh persisted proof even when a recipient has no browser FCM token', async () => {
  const f = backend(); f.rows.set('users/bob', { fcmTokens: [] }); f.rows.set('users/bob/notifications/n1', { type: 'NEW_FOLLOWER', title: 'A new follower', body: 'Alice followed you.', actionURL: '/creator/alice', createdAt: new Date().toISOString() });
  const route = load('app/api/notifications/send/route.ts', { 'node:crypto': crypto, 'firebase-admin/messaging': { getMessaging: () => { throw Error('Native pushes must not use a browser FCM token'); } }, '@/lib/server/firebaseAdmin': f.server, '@/lib/server/nativePush': { sendNativePush: async data => { f.sent.push(data); return Response.json({ success: true }); } } }, { Response, process: { env: {} } });
  assert.equal((await route.POST(request({ native: true, targetUid: 'bob' }))).status, 403);
  assert.equal((await route.POST(request({ native: true, targetUid: 'bob', notificationId: 'missing' }))).status, 404);
  assert.equal((await route.POST(request({ native: true, targetUid: 'bob', notificationId: 'n1', title: 'Forged title' }))).status, 200); assert.equal(f.sent.length, 1); assert.equal(f.sent[0].title, 'A new follower');
  f.rows.get('users/bob/notifications/n1').createdAt = '2000-01-01'; assert.equal((await route.POST(request({ native: true, targetUid: 'bob', notificationId: 'n1' }))).status, 403);
});
test('Native pushes respect notification category preferences on the server', async () => {
  const f = backend(); f.rows.set('users/bob', { notificationPreferences: { newFollower: false } }); f.rows.set('users/bob/notifications/n1', { type: 'NEW_FOLLOWER', title: 'Follow', body: 'Hi', createdAt: new Date().toISOString() });
  const route = load('app/api/notifications/send/route.ts', { 'node:crypto': crypto, 'firebase-admin/messaging': {}, '@/lib/server/firebaseAdmin': f.server, '@/lib/server/nativePush': { sendNativePush: async () => { throw Error('Should not dispatch disabled notifications'); } } }, { Response, process: { env: {} } });
  const result = await route.POST(request({ native: true, targetUid: 'bob', notificationId: 'n1' })); assert.equal(result.status, 200); assert.equal((await result.json()).disabled, true);
});
test('Expo push tickets are deduplicated and unsuccessful sends remain retryable', async () => {
  const f = backend(); f.rows.set('nativePushDevices/device', { uid: 'bob', token: 'ExpoPushToken[token_123456789]' }); let attempts = 0, reject = true;
  const module = load('lib/server/nativePush.ts', { 'node:crypto': crypto, './firebaseAdmin': f.server }, { Response, AbortSignal, process: { env: {} }, fetch: async () => { attempts++; return Response.json(reject ? { data: { status: 'error', details: { error: 'MessageTooBig' } } } : { data: { status: 'ok', id: 'ticket1' } }); } });
  const input = { targetUid: 'bob', type: 'NEW_MESSAGE', title: 'Message', message: 'Hi', url: '/messages', dispatchId: 'persisted-message' };
  assert.equal((await module.sendNativePush(input)).status, 502); reject = false; assert.equal((await module.sendNativePush(input)).status, 200); await module.sendNativePush(input); assert.equal(attempts, 2); assert.ok(f.rows.has('nativePushReceipts/ticket1'));
});
