const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

function fixture() {
  const data = new Map(), writes = [];
  let authTime = Math.floor(Date.now() / 1000), verifiedUid = 'me', providers = [], revoked = 0, revokeError;
  let tail = Promise.resolve();
  class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
  function reference(path) { return { path, get: async () => ({ data: () => data.get(path), exists: data.has(path) }) }; }
  const db = { collection: name => ({ doc: id => reference(`${name}/${id}`) }), runTransaction: fn => {
    const run = tail.then(async () => { const pending = []; const result = await fn({ get: async ref => ref.get(), set(ref, value, opts) { pending.push(() => { data.set(ref.path, opts?.merge ? { ...data.get(ref.path), ...value } : value); writes.push(ref.path); }); }, update(ref, value) { pending.push(() => { data.set(ref.path, { ...data.get(ref.path), ...value }); writes.push(ref.path); }); } }); pending.forEach(fn => fn()); return result; });
    tail = run.catch(() => {}); return run;
  } };
  const mocks = {
    'firebase-admin/auth': { getAuth: () => ({ verifyIdToken: async (_, checkRevoked) => { assert.equal(checkRevoked, true); return { uid: verifiedUid, auth_time: authTime }; }, getUser: async () => ({ displayName: 'Reader', email: 'me@example.invalid', providerData: providers }) }) },
    '@/lib/server/firebaseAdmin': { HttpError, adminDb: () => db, authenticate: async request => { if (!request.headers.get('authorization')) throw new HttpError(401, 'Sign in'); return { uid: 'me' }; }, handle: async fn => { try { return await fn(); } catch (e) { return Response.json({ message: e.message }, { status: e.status || 500 }); } } },
    '@/lib/server/appleRevocation': { revokeAppleGrant: async () => { revoked++; if (revokeError) throw revokeError; } },
  };
  const module = { exports: {} }, source = ts.transpileModule(fs.readFileSync('app/api/account/deletion/route.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInNewContext(source, { module, exports: module.exports, require: name => { if (!mocks[name]) throw Error(name); return mocks[name]; }, Date, Response, Request });
  const request = body => new Request('https://ileotaku.com/api/account/deletion', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer proof' }, body: JSON.stringify(body) });
  return { api: module.exports, data, writes, request, setAuthTime: value => { authTime = value; }, setVerifiedUid: value => { verifiedUid = value; }, apple: error => { providers = [{ providerId: 'apple.com' }]; revokeError = error; }, get revoked() { return revoked; } };
}
test('Deletion requests use the verified caller, ignore injected target IDs, and create one real staff task', async () => {
  const f = fixture(), responses = await Promise.all([f.api.POST(f.request({ confirmation: 'DELETE', targetUid: 'someone-else', source: 'native' })), f.api.POST(f.request({ confirmation: 'DELETE', source: 'native' }))]);
  assert.ok(responses.every(response => response.status === 200));
  assert.equal(f.data.size, 2); assert.equal(f.data.has('accountDeletionRequests/someone-else'), false);
  assert.equal(f.writes.filter(path => path.startsWith('contactMessages/')).length, 1);
  const status = f.data.get('accountDeletionRequests/me'); assert.equal(status.status, 'requested'); assert.equal(status.uid, 'me');
  assert.equal(Date.parse(status.dueAt) - Date.parse(status.requestedAt), 30 * 86400000);
});
test('Deletion requires explicit confirmation and a recent, unrevoked identity', async () => {
  const f = fixture(); assert.equal((await f.api.POST(f.request({ confirmation: 'yes' }))).status, 400);
  f.setAuthTime(Math.floor(Date.now() / 1000) - 301); assert.equal((await f.api.POST(f.request({ confirmation: 'DELETE' }))).status, 401);
  f.setAuthTime(Math.floor(Date.now() / 1000)); f.setVerifiedUid('other'); assert.equal((await f.api.POST(f.request({ confirmation: 'DELETE' }))).status, 401);
  assert.equal(f.data.size, 0);
});
test('Status is private and no-store, and a cancellation cannot race past processing', async () => {
  const f = fixture(); const read = () => f.api.GET(new Request('https://ileotaku.com/api/account/deletion', { headers: { Authorization: 'Bearer proof' } }));
  assert.equal((await read()).headers.get('cache-control'), 'no-store');
  assert.equal((await f.api.GET(new Request('https://ileotaku.com/api/account/deletion'))).status, 401);
  await f.api.POST(f.request({ confirmation: 'DELETE' }));
  assert.equal((await f.api.POST(f.request({ confirmation: 'CANCEL' }))).status, 200); assert.equal(f.data.get('accountDeletionRequests/me').status, 'cancelled');
  await f.api.POST(f.request({ confirmation: 'DELETE' })); f.data.set('accountDeletionRequests/me', { ...f.data.get('accountDeletionRequests/me'), status: 'processing' });
  assert.equal((await f.api.POST(f.request({ confirmation: 'CANCEL' }))).status, 409); assert.equal(f.data.get('accountDeletionRequests/me').status, 'processing');
});
test('Apple token revocation must succeed before any deletion request or staff task is queued', async () => {
  const f = fixture(); f.apple(Error('Apple unavailable'));
  assert.equal((await f.api.POST(f.request({ confirmation: 'DELETE', appleAuthorizationCode: 'once-only' }))).status, 500); assert.equal(f.data.size, 0);
  f.apple(); assert.equal((await f.api.POST(f.request({ confirmation: 'DELETE', appleAuthorizationCode: 'once-only' }))).status, 200); assert.equal(f.revoked, 2);
  const record = f.data.get('accountDeletionRequests/me'); assert.ok(record.appleGrantRevokedAt); assert.equal(record.appleAuthorizationCode, undefined);
});
