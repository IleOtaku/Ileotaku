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
  const presence = [];
  const usage = { recordPresence: async (_db, input) => { presence.push(input); return true; } };
  return { rows, sent, db, server, usage, presence };
}
const request = (body, uid = 'alice') => new Request('https://ileotaku.com/api', { method: 'POST', headers: { ...(uid ? { Authorization: uid } : {}), 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
test('Native device registration requires authentication, rejects bad tokens and cannot unregister another account’s device', async () => {
  const f = backend(), route = load('app/api/notifications/native/register/route.ts', { '@/lib/server/firebaseAdmin': f.server, '@/lib/server/usageMetrics': f.usage }, { Response });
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
  const route = load('app/api/notifications/send/route.ts', { 'node:crypto': crypto, '@/lib/notificationPreferences': load('lib/notificationPreferences.ts'), 'firebase-admin/messaging': { getMessaging: () => { throw Error('Native pushes must not use a browser FCM token'); } }, '@/lib/server/firebaseAdmin': f.server, '@/lib/server/nativePush': { sendNativePush: async data => { f.sent.push(data); return Response.json({ success: true }); } } }, { Response, process: { env: {} } });
  assert.equal((await route.POST(request({ native: true, targetUid: 'bob' }))).status, 403);
  assert.equal((await route.POST(request({ native: true, targetUid: 'bob', notificationId: 'missing' }))).status, 404);
  assert.equal((await route.POST(request({ native: true, targetUid: 'bob', notificationId: 'n1', title: 'Forged title' }))).status, 200); assert.equal(f.sent.length, 1); assert.equal(f.sent[0].title, 'A new follower');
  f.rows.get('users/bob/notifications/n1').createdAt = '2000-01-01'; assert.equal((await route.POST(request({ native: true, targetUid: 'bob', notificationId: 'n1' }))).status, 403);
});
test('Native pushes respect notification category preferences on the server', async () => {
  const f = backend(); f.rows.set('users/bob', { notificationPreferences: { newFollower: false } }); f.rows.set('users/bob/notifications/n1', { type: 'NEW_FOLLOWER', title: 'Follow', body: 'Hi', createdAt: new Date().toISOString() });
  const route = load('app/api/notifications/send/route.ts', { 'node:crypto': crypto, '@/lib/notificationPreferences': load('lib/notificationPreferences.ts'), 'firebase-admin/messaging': {}, '@/lib/server/firebaseAdmin': f.server, '@/lib/server/nativePush': { sendNativePush: async () => { throw Error('Should not dispatch disabled notifications'); } } }, { Response, process: { env: {} } });
  const result = await route.POST(request({ native: true, targetUid: 'bob', notificationId: 'n1' })); assert.equal(result.status, 200); assert.equal((await result.json()).disabled, true);
});
test('Expo push tickets are deduplicated and unsuccessful sends remain retryable', async () => {
  const f = backend(); f.rows.set('nativePushDevices/device', { uid: 'bob', token: 'ExpoPushToken[token_123456789]' }); let attempts = 0, reject = true;
  const module = load('lib/server/nativePush.ts', { 'node:crypto': crypto, './firebaseAdmin': f.server, 'firebase-admin/messaging': {} }, { Response, AbortSignal, process: { env: {} }, fetch: async () => { attempts++; return Response.json(reject ? { data: { status: 'error', details: { error: 'MessageTooBig' } } } : { data: { status: 'ok', id: 'ticket1' } }); } });
  const input = { targetUid: 'bob', type: 'NEW_MESSAGE', title: 'Message', message: 'Hi', url: '/messages', dispatchId: 'persisted-message' };
  assert.equal((await module.sendNativePush(input)).status, 502); reject = false; assert.equal((await module.sendNativePush(input)).status, 200); await module.sendNativePush(input); assert.equal(attempts, 2); assert.ok(f.rows.has('nativePushReceipts/ticket1'));
});

test('Android registers a native FCM token without requiring Expo delivery credentials', async () => {
  const f = backend(), route = load('app/api/notifications/native/register/route.ts', { '@/lib/server/firebaseAdmin': f.server, '@/lib/server/usageMetrics': f.usage }, { Response });
  const body = { epoch: Date.now(), installationId: 'device_12345678901234567890', token: 'native_fcm_token_' + 'a'.repeat(100), provider: 'fcm', platform: 'android' };
  assert.equal((await route.POST(request(body))).status, 200);
  assert.equal(f.rows.get('nativePushDevices/' + body.installationId).provider, 'fcm');
  assert.equal((await route.POST(request({ ...body, platform: 'ios' }))).status, 400);
});
test('Closed-app Android notifications carry visible high-priority content, correct channels, grouping and native tap data', async () => {
  const f = backend(); f.rows.set('nativePushDevices/device', { uid: 'bob', provider: 'fcm', platform: 'android', token: 'fcm-token', soundVersion: 2 });
  const module = load('lib/server/nativePush.ts', { 'node:crypto': crypto, './firebaseAdmin': f.server, 'firebase-admin/messaging': { getMessaging: () => ({ send: async message => { f.sent.push(message); return 'accepted'; } }) } }, { Response, AbortSignal, process: { env: {} }, fetch: async () => { throw Error('Android should not require Expo credentials'); } });
  const input = { targetUid: 'bob', type: 'NEW_MESSAGE', title: 'Alice', message: 'Hello', url: '/messages?open=chat', dispatchId: 'dm:chat:1', conversationId: 'chat' };
  assert.equal((await module.sendNativePush(input)).status, 200);
  await module.sendNativePush(input);
  assert.equal(f.sent.length, 1);
  assert.equal(f.sent[0].notification.body, 'Hello');
  assert.equal(f.sent[0].android.priority, 'high');
  assert.equal(f.sent[0].android.notification.channelId, 'messages-v2');
  assert.equal(f.sent[0].android.notification.tag, 'dm-chat');
  assert.equal(JSON.parse(f.sent[0].data.body).targetUid, 'bob');
  assert.equal(JSON.parse(f.sent[0].data.body).eventId, input.dispatchId);
  await module.sendNativePush({ ...input, type: 'INCOMING_CALL', dispatchId: 'call:1' });
  assert.equal(f.sent[1].android.ttl, 60000);
  assert.equal(f.sent[1].android.notification.channelId, 'calls-v2');
});
test('FCM failures remain retryable and a stale delivery failure cannot disable the next account', async () => {
  const f = backend(); f.rows.set('nativePushDevices/device', { uid: 'bob', provider: 'fcm', token: 'old' });
  let fail = true, switchAccount = false;
  const module = load('lib/server/nativePush.ts', { 'node:crypto': crypto, './firebaseAdmin': f.server, 'firebase-admin/messaging': { getMessaging: () => ({ send: async () => {
    if (switchAccount) f.rows.set('nativePushDevices/device', { uid: 'alice', provider: 'fcm', token: 'new', enabled: true });
    if (fail) throw Object.assign(Error('Rejected'), { code: switchAccount ? 'messaging/registration-token-not-registered' : 'messaging/authentication-error' });
  } }) } }, { Response, AbortSignal, process: { env: {} } });
  const input = { targetUid: 'bob', type: 'NEW_MESSAGE', title: 'Alice', message: 'Hello', url: '/messages', dispatchId: 'dm:1' };
  assert.equal((await module.sendNativePush(input)).status, 502);
  assert.equal(f.rows.get('nativePushDevices/device').lastDelivery.code, 'messaging/authentication-error');
  fail = false; assert.equal((await module.sendNativePush(input)).status, 200);
  fail = true; switchAccount = true; await module.sendNativePush({ ...input, dispatchId: 'dm:2' });
  assert.equal(f.rows.get('nativePushDevices/device').uid, 'alice');
  assert.equal(f.rows.get('nativePushDevices/device').enabled, true);
  assert.equal(f.rows.get('nativePushDevices/device').lastDelivery, undefined);
});
test('Exact DM proof survives quick replies, respects mute/block/privacy, and cannot push someone else’s message', async () => {
  const f = backend(); f.rows.set('users/bob', {});
  f.rows.set('conversations/chat', { participants: ['alice', 'bob'], participantNames: { alice: 'Alice' }, lastSenderId: 'bob', lastMessageAt: new Date().toISOString(), unreadCounts: { bob: 8 } });
  f.rows.set('conversations/chat/messages/m1', { senderId: 'alice', text: 'Secret picture', createdAt: new Date().toISOString(), viewSettings: { mode: 'view_once' } });
  const route = load('app/api/notifications/send/route.ts', { 'node:crypto': crypto, '@/lib/notificationPreferences': load('lib/notificationPreferences.ts'), 'firebase-admin/messaging': {}, '@/lib/server/firebaseAdmin': f.server, '@/lib/server/nativePush': { sendNativePush: async input => { f.sent.push(input); return Response.json({ success: true }); } } }, { Response });
  const body = { targetUid: 'bob', native: true, type: 'NEW_MESSAGE', conversationId: 'chat', messageId: 'm1' };
  assert.equal((await route.POST(request(body))).status, 200); assert.equal(f.sent.length, 1);
  assert.equal(f.sent[0].message, 'Private message'); assert.equal(f.sent[0].url, '/messages?open=chat');
  f.rows.get('conversations/chat').mutedBy = { bob: { until: 'forever' } };
  await route.POST(request(body)); assert.equal(f.sent.length, 1);
  delete f.rows.get('conversations/chat').mutedBy; f.rows.set('users/bob/blocked/alice', {});
  await route.POST(request(body)); assert.equal(f.sent.length, 1);
  f.rows.delete('users/bob/blocked/alice'); f.rows.get('conversations/chat/messages/m1').senderId = 'bob';
  assert.equal((await route.POST(request(body))).status, 403);
});
test('The delayed background test is self-only, device-scoped, throttled, and runs after the response', async () => {
  const f = backend(), work = [], timers = []; const id = 'device_12345678901234567890';
  f.rows.set('nativePushDevices/' + id, { uid: 'alice', enabled: true, token: 'private-token' });
  const route = load('app/api/notifications/native/test/route.ts', { 'node:crypto': crypto, 'next/server': { after: fn => work.push(fn) }, '@/lib/server/firebaseAdmin': f.server, '@/lib/server/nativePush': { sendNativePush: async input => { f.sent.push(input); return Response.json({ success: true }); } } }, { Response, setTimeout: (fn, ms) => { timers.push(ms); fn(); } });
  assert.equal((await route.POST(request({ installationId: id }, 'bob'))).status, 400);
  assert.equal((await route.POST(request({ installationId: id }))).status, 200);
  assert.equal(f.sent.length, 0); assert.equal(work.length, 1);
  assert.equal((await route.POST(request({ installationId: id }))).status, 429);
  await work[0](); assert.equal(timers[0], 15000); assert.equal(f.sent[0].targetUid, 'alice'); assert.equal(f.sent[0].deviceId, id);
  const response = await route.GET(new Request('https://ileotaku.com/api?installationId=' + id, { headers: { Authorization: 'alice' } }));
  assert.equal((await response.text()).includes('private-token'), false);
  assert.equal((await route.GET(new Request('https://ileotaku.com/api?installationId=' + id, { headers: { Authorization: 'bob' } }))).status, 404);
});

test('New builds get data-only DM pushes with Reply, and branded activity pushes on fresh channels', async () => {
  const f = backend(); f.rows.set('nativePushDevices/device', { uid: 'bob', provider: 'fcm', platform: 'android', token: 'fcm-token', soundVersion: 3 });
  const module = load('lib/server/nativePush.ts', { 'node:crypto': crypto, './firebaseAdmin': f.server, 'firebase-admin/messaging': { getMessaging: () => ({ send: async message => { f.sent.push(message); return 'accepted'; } }) } }, { Response, AbortSignal, process: { env: {} }, fetch: async () => { throw Error('Android should not require Expo credentials'); } });
  await module.sendNativePush({ targetUid: 'bob', type: 'NEW_MESSAGE', title: 'Alice', message: 'Hello', url: '/messages?open=chat', dispatchId: 'dm:chat:2', conversationId: 'chat' });
  const dm = f.sent[0];
  assert.equal(dm.notification, undefined, 'A notification payload would hide the Reply action');
  assert.equal(dm.android.priority, 'high');
  assert.equal(dm.data.categoryId, 'dm');
  assert.equal(dm.data.channelId, 'messages-v3');
  assert.equal(dm.data.title, 'Alice');
  assert.equal(dm.data.message, 'Hello');
  assert.equal(dm.data.tag, 'dm-chat');
  assert.equal(JSON.parse(dm.data.body).conversationId, 'chat');
  assert.ok(Object.values(dm.data).every(v => typeof v === 'string'), 'FCM data values must be strings');
  await module.sendNativePush({ targetUid: 'bob', type: 'NEW_FOLLOWER', title: 'New follower', message: 'Alice followed you', url: '/profile/alice', dispatchId: 'notif:bob:n9' });
  const activity = f.sent[1].android.notification;
  assert.equal(activity.channelId, 'activity-v3');
  assert.equal(activity.icon, 'notification_icon');
  assert.equal(activity.color, '#D4A843');
  assert.equal(activity.sound, 'notification');
  await module.sendNativePush({ targetUid: 'bob', type: 'INCOMING_CALL', title: 'Alice', message: 'Calling', url: '/call', dispatchId: 'call:9', conversationId: 'chat' });
  assert.equal(f.sent[2].android.notification.channelId, 'calls-v3');
  assert.equal(f.sent[2].android.notification.sound, 'ringtone');
  assert.equal(module.nativeChannel(2, 'NEW_FOLLOWER', false), 'messages-v2', 'Older installs keep the channels they created');
});
test('Server-created notifications reach phones once and respect muted categories', async () => {
  const f = backend(); f.rows.set('users/bob', { notificationPreferences: { tipReceived: false } });
  const pushed = [];
  const notices = load('lib/server/noticePush.ts', { './firebaseAdmin': f.server, './nativePush': { sendNativePush: async input => { pushed.push(input); return Response.json({ success: true }); } }, '@/lib/notificationPreferences': load('lib/notificationPreferences.ts') }, { Response });
  assert.equal(await notices.pushNotice('bob', 'n1', { type: 'MODERATION_ACTION', title: 'Monetisation is on', body: 'You can now price chapters.', actionURL: '/creator' }), true);
  assert.deepEqual(JSON.parse(JSON.stringify(pushed[0])), { targetUid: 'bob', type: 'MODERATION_ACTION', title: 'Monetisation is on', message: 'You can now price chapters.', url: '/creator', dispatchId: 'notif:bob:n1' });
  assert.equal(await notices.pushNotice('bob', 'n2', { type: 'COINS_RECEIVED', title: 'You got tipped!', body: 'x' }), false, 'Muted category stays quiet');
  assert.equal(await notices.pushNotice('bob', 'n3', { type: 'ANNOUNCEMENT', title: '' }), false, 'Nothing to show');
  assert.equal(await notices.pushNotices([1, 2, 3].map(i => ({ uid: 'u' + i, id: 'n' + i, notice: { type: 'NEW_SERIES_PART', title: 'New part' } }))), 3);
  assert.ok(pushed.slice(1).every(p => p.checkReceipts === false), 'Bulk pushes skip the receipt sweep');
  const failing = load('lib/server/noticePush.ts', { './firebaseAdmin': f.server, './nativePush': { sendNativePush: async () => { throw Error('down'); } }, '@/lib/notificationPreferences': load('lib/notificationPreferences.ts') }, { Response, console: { error() {} } });
  assert.equal(await failing.pushNotice('bob', 'n4', { title: 'Hi' }), false, 'A push failure never throws');
});
