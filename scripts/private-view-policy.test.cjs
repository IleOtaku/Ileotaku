const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), vm = require('node:vm'), path = require('node:path'), crypto = require('node:crypto');
const ts = require('typescript');
function load(file, mocks = {}, globals = {}) {
  const module = { exports: {} };
  const code = ts.transpileModule(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInNewContext(code, { module, exports: module.exports, Date, Math, JSON, URLSearchParams, Response, Buffer, ...globals, require(name) { if (Object.hasOwn(mocks, name)) return mocks[name]; throw Error('Unexpected dependency ' + name); } });
  return module.exports;
}
const policy = load('lib/privateViewPolicy.ts');
function fixture(mode, extra = {}) {
  const owner = 'owner', publicId = `secure-dms/chat/${crypto.createHash('sha256').update(owner).digest('hex').slice(0, 32)}/${'a'.repeat(32)}`;
  const asset = { publicId, resourceType: 'image', format: 'jpg' };
  const message = { senderId: owner, privateMedia: [asset], viewSettings: { mode, viewCount: 0, ...extra } };
  const state = { message, participants: ['owner', 'viewer', 'viewer2', ...Array.from({ length: 8 }, (_, i) => `viewer${i}`)], receipts: new Map(), missingUpload: false, duringFetch() {} };
  const snapshot = (value, ref) => ({ exists: !!value, data: () => value && structuredClone(value), ref });
  const messageRef = { kind: 'message', get: async () => snapshot(state.message, messageRef), collection: () => ({ doc: uid => ({ kind: 'receipt', uid }) }) };
  const conversationRef = { kind: 'conversation', get: async () => snapshot({ participants: state.participants }, conversationRef), collection: () => ({ doc: () => messageRef }) };
  let queue = Promise.resolve();
  const db = { collection: () => ({ doc: () => conversationRef }), runTransaction(operation) {
    const job = queue.catch(() => {}).then(() => operation({
      get: async ref => ref.kind === 'message' ? snapshot(state.message, messageRef) : ref.kind === 'receipt' ? snapshot(state.receipts.get(ref.uid), ref) : snapshot({ participants: state.participants }, conversationRef),
      create: (ref, data) => {
        if (state.receipts.has(ref.uid)) throw new Error('ALREADY_EXISTS');
        state.receipts.set(ref.uid, data);
      },
      update: (ref, patch) => {
        if (ref.kind === 'receipt') {
          state.receipts.set(ref.uid, { ...(state.receipts.get(ref.uid) || {}), ...patch });
          return;
        }
        for (const [key, value] of Object.entries(patch)) { const field = key.split('.')[1]; const old = state.message.viewSettings[field]; state.message.viewSettings[field] = value?.increment ? (old || 0) + value.increment : value?.union ? [...(old || []), value.union] : value; }
      },
    })); queue = job; return job;
  } };
  class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
  const { POST } = load('app/api/dms/private-media/open/route.ts', {
    'server-only': {}, 'node:crypto': crypto, '@/lib/privateViewPolicy': policy,
    '@/lib/server/usageMetrics': { detectClient: (ua, header) => header === 'app' || /^[a-z.]*otaku[a-z.]*\//i.test(ua || '') ? 'app' : 'web' },
    'firebase-admin/firestore': { FieldValue: { increment: increment => ({ increment }), arrayUnion: union => ({ union }) } },
    '@/lib/server/firebaseAdmin': { adminDb: () => db, authenticate: async req => ({ uid: req.uid }), HttpError, handle: async fn => { try { return await fn(); } catch (error) { return Response.json({ error: error.message }, { status: error.status || 500 }); } } },
  }, { process: { env: { NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME: 'example', CLOUDINARY_API_KEY: 'test', CLOUDINARY_API_SECRET: 'test-secret' } }, fetch: async () => { state.duringFetch(); return { ok: !state.missingUpload, json: async () => ({ public_id: publicId, resource_type: 'image', type: 'authenticated', format: 'jpg' }) }; } });
  const request = (uid, client) => ({ uid, headers: new Headers(client === 'web' ? { 'user-agent': 'Mozilla/5.0' } : { 'user-agent': 'lOtaku/0.14.1' }), json: async () => ({ conversationId: 'chat', messageId: 'message' }) });
  return { state, open: (uid, client = 'app') => POST(request(uid, client)) };
}
test('Concurrent limited-view opens cannot overspend the global view budget', async () => {
  const f = fixture('multi_view', { maxViews: 2 });
  const responses = await Promise.all(Array.from({ length: 8 }, (_, i) => f.open(`viewer${i}`)));
  assert.equal(responses.filter(r => r.status === 200).length, 2); assert.equal(f.state.message.viewSettings.viewCount, 2);
  assert.equal(responses.filter(r => r.status === 410).length, 6);
});
test('View once is per recipient, sender previews spend no views, and orphaned uploads spend none', async () => {
  const f = fixture('view_once');
  assert.equal((await f.open('owner')).status, 200); assert.equal(f.state.message.viewSettings.viewCount, 0);
  assert.equal((await f.open('viewer')).status, 200); assert.equal((await f.open('viewer')).status, 410);
  assert.equal((await f.open('viewer2')).status, 200);
  const missing = fixture('view_once'); missing.state.missingUpload = true;
  assert.equal((await missing.open('viewer')).status, 404); assert.equal(missing.state.message.viewSettings.viewCount, 0);
});
test('View-once media opens only in the app for recipients, without spending the view on the website', async () => {
  const f = fixture('view_once');
  const web = await f.open('viewer', 'web');
  assert.equal(web.status, 403); assert.match((await web.json()).error, /only in the IleOtaku app/);
  assert.equal(f.state.message.viewSettings.viewCount, 0);
  assert.equal((await f.open('owner', 'web')).status, 200, 'the sender can still check their own upload on the website');
  assert.equal((await f.open('viewer')).status, 200, 'the same person can still open it in the app');
  const timed = fixture('timed', { deleteAfterMinutes: 5 });
  assert.equal((await timed.open('viewer', 'web')).status, 200, 'other private modes still open on the website');
});
test('Timed links respect first-open expiry and daily views respect the latest server receipt', async () => {
  const f = fixture('timed', { deleteAfterMinutes: 1 });
  const first = await f.open('viewer'); assert.equal(first.status, 200);
  const opened = await first.json(); assert.ok(opened.expiresInSeconds <= 60); assert.ok(opened.expiresInSeconds > 0);
  f.state.message.viewSettings.firstOpenedAt = new Date(Date.now() - 120000).toISOString();
  assert.equal((await f.open('viewer2')).status, 410);
  const daily = fixture('daily'); daily.state.receipts.set('viewer', { viewedAt: new Date(Date.now() - 86400000).toISOString() });
  assert.equal((await daily.open('viewer')).status, 200); assert.equal((await daily.open('viewer')).status, 410); assert.equal((await daily.open('viewer2')).status, 200);
});
test('Membership changes during Cloudinary validation prevent delivery and consumption', async () => {
  const f = fixture('view_once'); f.state.duringFetch = () => { f.state.participants = ['owner']; };
  assert.equal((await f.open('viewer')).status, 403); assert.equal(f.state.message.viewSettings.viewCount, 0);
});
