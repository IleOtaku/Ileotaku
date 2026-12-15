const test = require('node:test');
const assert = require('node:assert/strict');
const { createHmac } = require('node:crypto');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

const secret = 'test-webhook-secret-32-characters-long';
function payload(code = 30) {
  return {
    id: `00000000-0000-4000-a000-${String(code).padStart(12, '0')}`,
    appId: '467bd371-0fc3-410b-a2e1-802740d7a4f7', status: 'finished', platform: 'android',
    artifacts: { buildUrl: `https://expo.dev/artifacts/eas/build-${code}.apk` },
    metadata: { buildProfile: 'release', distribution: 'internal', appIdentifier: 'com.ileotaku.mobile', appVersion: '0.10.0', appBuildVersion: String(code), trackingContext: { dev_client: false } },
    createdAt: new Date(Date.now() - 120_000).toISOString(), completedAt: new Date(Date.now() - 60_000).toISOString(),
  };
}
function fixture() {
  let current, fail = false, writes = 0, tail = Promise.resolve();
  const ref = { get: async () => { if (fail) throw Error('offline'); return { data: () => current }; } };
  const db = { collection: name => { assert.equal(name, 'appReleases'); return { doc: id => { assert.equal(id, 'android'); return ref; } }; }, runTransaction: fn => {
    const result = tail.then(() => fn({ get: r => r.get(), set: (_, value) => { current = { ...value }; writes++; } })); tail = result.catch(() => {}); return result;
  } };
  const environment = { EAS_BUILD_WEBHOOK_SECRET: secret };
  function load(file, mocks) {
    const module = { exports: {} };
    const source = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
    vm.runInNewContext(source, { module, exports: module.exports, require: name => { if (mocks[name]) return mocks[name]; if (name === 'node:crypto') return require(name); throw Error(name); }, Date, URL, Buffer, Response, Request, process: { env: environment }, console: { error() {} } });
    return module.exports;
  }
  const releases = load('lib/server/appReleases.ts', { './firebaseAdmin': { adminDb: () => db } });
  const build = load('app/api/app/build/route.ts', { '@/lib/server/appReleases': releases });
  const download = load('app/api/app/download/route.ts', { '@/lib/server/appReleases': releases });
  const version = load('app/api/app/version/route.ts', { '@/lib/server/appReleases': releases });
  function request(value, signature) {
    const body = typeof value === 'string' ? value : JSON.stringify(value);
    return new Request('https://www.ileotaku.com/api/app/build', { method: 'POST', headers: { 'expo-signature': signature ?? `sha1=${createHmac('sha1', secret).update(body).digest('hex')}` }, body });
  }
  return { releases, build, download, version, request, environment, setFail: v => { fail = v; }, setCurrent: v => { current = v; }, get current() { return current; }, get writes() { return writes; } };
}
test('A signed completed APK publishes the version and the download redirects without caching', async () => {
  const f = fixture(), event = payload();
  const response = await f.build.POST(f.request(event));
  assert.equal(response.status, 200); assert.equal((await response.json()).published, true);
  const redirect = await f.download.GET(new Request('https://www.ileotaku.com/api/app/download'));
  assert.equal(redirect.status, 307); assert.equal(redirect.headers.get('location'), event.artifacts.buildUrl); assert.equal(redirect.headers.get('cache-control'), 'no-store');
  assert.equal(f.current.version, '0.10.0'); assert.equal(f.current.versionCode, 30);
  assert.equal(f.current.metadata, undefined); assert.equal(f.current.appId, undefined);
});
test('The app can ask for the newest build and the oldest one the server still supports', async () => {
  const f = fixture();
  let body = await (await f.version.GET()).json();
  assert.equal(body.android.latest, null, 'nothing published yet');
  await f.build.POST(f.request(payload(30)));
  const response = await f.version.GET();
  assert.equal(response.status, 200); assert.match(response.headers.get('cache-control'), /max-age=300/);
  body = await response.json();
  assert.deepEqual(body.android.latest, { version: '0.10.0', versionCode: 30 });
  assert.ok(body.android.minimumVersionCode >= 1 && body.android.minimumVersionCode <= 30, 'never demands more than the build people can download');
  assert.equal(body.android.downloadUrl, undefined, 'the app builds its own download link');
  f.setFail(true);
  assert.equal((await f.version.GET()).status, 503);
});
test('Missing/tampered signatures and unconfigured publishing cannot write a release', async () => {
  const f = fixture();
  for (const signature of ['', 'sha1=bad', `sha1=${'0'.repeat(40)}`]) assert.equal((await f.build.POST(f.request(payload(), signature))).status, 401);
  const original = JSON.stringify(payload()), signature = `sha1=${createHmac('sha1', secret).update(original).digest('hex')}`;
  assert.equal((await f.build.POST(f.request(original + ' ', signature))).status, 401);
  assert.equal((await f.build.POST(f.request('{'))).status, 400);
  assert.equal((await f.build.POST(f.request(' '.repeat(65537)))).status, 413);
  f.environment.EAS_BUILD_WEBHOOK_SECRET = '';
  assert.equal((await f.build.POST(f.request(payload()))).status, 503); assert.equal(f.writes, 0);
});
test('Failed builds, development builds, stores, other projects and malformed URLs never replace the APK', async () => {
  const f = fixture(); await f.build.POST(f.request(payload(30)));
  const variants = [
    { status: 'errored' }, { status: 'canceled' }, { platform: 'ios' }, { appId: 'someone-else' },
    { metadata: { ...payload().metadata, buildProfile: 'store-preview' } },
    { metadata: { ...payload().metadata, distribution: 'store' } },
    { metadata: { ...payload().metadata, appIdentifier: 'com.another.app' } },
    { metadata: { ...payload().metadata, trackingContext: { dev_client: true } } },
    { metadata: { ...payload().metadata, appBuildVersion: 'Infinity' } },
    { artifacts: { buildUrl: 'https://expo.dev/artifacts/eas/build.aab' } },
    { artifacts: { buildUrl: 'https://expo.dev@evil.example/artifacts/eas/build.apk' } },
    { artifacts: { buildUrl: 'https://expo.dev/redirect.apk?to=https://evil.example' } },
    { artifacts: { buildUrl: 'https://expo.dev.evil.example/artifacts/eas/build.apk' } },
    { artifacts: { buildUrl: 'https://artifacts.eascdn.net/x.apk#anything' } },
  ];
  for (const variant of variants) assert.equal((await (await f.build.POST(f.request({ ...payload(31), ...variant }))).json()).published, false);
  assert.equal(f.writes, 1); assert.equal(f.current.versionCode, 30);
});
test('Retries, concurrent webhooks and out-of-order delivery keep the newest version code', async () => {
  const f = fixture();
  await Promise.all([35, 33, 40, 38, 40, 39].map(code => f.build.POST(f.request(payload(code)))));
  assert.equal(f.current.versionCode, 40); assert.equal(f.writes, 2);
  assert.equal((await (await f.build.POST(f.request(payload(40)))).json()).published, false);
  assert.equal(f.releases.apkUrl('https://artifacts.eascdn.net/example/build.apk'), 'https://artifacts.eascdn.net/example/build.apk');
});
test('A storage outage requests delivery retry and the same event succeeds after recovery', async () => {
  const f = fixture(); await f.build.POST(f.request(payload(30))); f.setFail(true);
  assert.equal((await f.build.POST(f.request(payload(31)))).status, 503); assert.equal(f.current.versionCode, 30);
  f.setFail(false); assert.equal((await (await f.build.POST(f.request(payload(31)))).json()).published, true); assert.equal(f.current.versionCode, 31);
});
test('Missing, expired or corrupt releases cannot redirect visitors to stale or untrusted artifacts', async () => {
  const f = fixture(), request = new Request('https://www.ileotaku.com/api/app/download');
  assert.equal((await f.download.GET(request)).status, 303);
  await f.build.POST(f.request(payload()));
  f.setCurrent({ ...f.current, downloadUrl: 'https://evil.example/app.apk' }); assert.equal((await f.download.GET(request)).status, 303);
  await f.build.POST(f.request(payload(31))); f.setCurrent({ ...f.current, expiresAt: '2020-01-01T00:00:00Z' }); assert.equal((await f.download.GET(request)).status, 303);
  assert.equal(f.releases.releaseFromWebhook({ ...payload(32), expirationDate: 'invalid' }), null);
});
test('Retiring PWA caching clears only IleOtaku caches and retains browser notification delivery', async () => {
  const handlers = {}, deleted = [], shown = [];
  let claimed = false;
  const self = { addEventListener: (name, callback) => { handlers[name] = callback; }, skipWaiting: async () => {}, clients: { claim: async () => { claimed = true; } }, registration: { showNotification: async (...args) => { shown.push(args); } } };
  vm.runInNewContext(fs.readFileSync('public/sw.js', 'utf8'), { self, caches: { keys: async () => ['ileotaku-shell-v1', 'ileotaku-static-v1', 'ileotaku-chapters-v1', 'unrelated-cache'], delete: async name => { deleted.push(name); } } });
  assert.equal(handlers.message, undefined);
  // The only fetch handling is the offline fallback: navigations go to the network, and only a
  // failed navigation gets /offline.html. Nothing else is intercepted or cached.
  let responded = null;
  handlers.fetch({ request: { mode: 'cors', url: 'https://www.ileotaku.com/api/x' }, respondWith: (r) => { responded = r; } });
  assert.equal(responded, null, 'non-navigation requests pass straight through');
  const offlinePage = { offline: true };
  const ctx = { fetch: async () => { throw new TypeError('offline'); } };
  const sw2 = {}; const self2 = { addEventListener: (n, cb) => { sw2[n] = cb; }, skipWaiting: async () => {}, clients: { claim: async () => {} }, registration: {} };
  vm.runInNewContext(fs.readFileSync('public/sw.js', 'utf8'), { self: self2, fetch: ctx.fetch, Response: { error: () => 'error' }, caches: { keys: async () => [], match: async (url) => url === '/offline.html' ? offlinePage : undefined } });
  sw2.fetch({ request: { mode: 'navigate' }, respondWith: (r) => { responded = r; } });
  assert.equal(await responded, offlinePage, 'a failed navigation shows the offline library');
  let job; handlers.activate({ waitUntil: task => { job = task; } }); await job;
  assert.deepEqual(deleted.sort(), ['ileotaku-chapters-v1', 'ileotaku-shell-v1', 'ileotaku-static-v1']); assert.equal(claimed, true);
  handlers.push({ data: { json: () => ({ notification: { title: 'New message', body: 'Hello' }, data: { url: '/messages' } }) }, waitUntil: task => { job = task; } }); await job;
  assert.equal(shown[0][0], 'New message'); assert.equal(shown[0][1].data.url, '/messages');
});
