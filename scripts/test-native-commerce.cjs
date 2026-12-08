const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./test-support.cjs');
const commerce = load('lib/nativeCommerce.ts');
const catalog = load('lib/catalog.ts');
const plain = value => JSON.parse(JSON.stringify(value));
function routeFixture() {
  const calls = []; let profile = {}, email = 'qa@example.com';
  class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
  const route = load('app/api/payments/native/route.ts', {
    'node:crypto': { randomUUID: () => 'checkout-uuid' },
    'firebase-admin/auth': { getAuth: () => ({ getUser: async uid => { assert.equal(uid, 'verified-uid'); return { email }; } }) },
    '@/lib/server/firebaseAdmin': {
      HttpError,
      authenticate: async request => { if (request.headers.get('Authorization') !== 'Bearer valid') throw new HttpError(401, 'Sign in'); return { uid: 'verified-uid', profile }; },
      handle: async fn => { try { return await fn(); } catch (e) { return Response.json({ message: e.message }, { status: e.status || 500 }); } },
    },
    '@/lib/server/paystackServer': { toKobo: value => Math.round(value * 100), paystack: async (path, init) => { const body = JSON.parse(init.body); calls.push({ path, body }); return { data: { reference: body.reference, authorization_url: 'https://checkout.paystack.com/session' } }; } },
    '@/lib/nativeCommerce': commerce,
    '@/lib/oba': load('lib/oba.ts'),
    '@/lib/antiCheat': load('lib/antiCheat.ts'),
  }, { Response, Request, AbortSignal });
  const post = body => route.POST(new Request('https://www.ileotaku.com/api/payments/native', { method: 'POST', headers: { Authorization: 'Bearer valid', 'Content-Type': 'application/json' }, body: JSON.stringify(body) }));
  return { route, calls, post, profile: next => { profile = next; }, email: next => { email = next; } };
}
test('Native catalog quotes the same current plans, coin packs and white badge prices as web settlement', () => {
  const data = commerce.nativeCatalog();
  assert.deepEqual(plain(data.plans.map(x => x.tier)), ['monthly', 'annual']);
  assert.equal(data.plans[0].priceNGN, catalog.PLATINUM_PLANS.find(p => p.tier === 'monthly').priceNGN);
  assert.equal(data.plans[1].coins, catalog.PLATINUM_COIN_PRICES.annual);
  assert.deepEqual(plain(data.packs), plain(catalog.COIN_PACKS));
  assert.equal(data.verification.priceNGN, catalog.WHITE_VERIFICATION_PRICE_NGN);
  assert.deepEqual(plain(data.obaPlans.map(x => x.tier)), ['oba_monthly', 'oba_annual']);
  assert.equal(data.obaPlans[0].coins, catalog.OBA_COIN_PRICES.oba_monthly);
});
test('Native checkout sells Oba at the catalogue price, and never Platinum on top of an active Oba', async () => {
  const f = routeFixture();
  let response = await f.post({ item: 'platinum', tier: 'oba_monthly' });
  assert.equal(response.status, 200);
  assert.equal(f.calls[0].body.amount, catalog.PLATINUM_PLANS.find(p => p.tier === 'oba_monthly').priceNGN * 100);
  assert.equal(f.calls[0].body.metadata.tier, 'oba_monthly');
  f.profile({ obaUntil: '9999-12-31T23:59:59.999Z' });
  response = await f.post({ item: 'platinum', tier: 'monthly' });
  assert.equal(response.status, 400);
  assert.match((await response.json()).message, /already includes/);
  f.profile({ antiCheatHold: { caseId: 'c1' } });
  response = await f.post({ item: 'coins', packId: catalog.COIN_PACKS[0].id });
  assert.equal(response.status, 423, 'held accounts cannot start a checkout');
});
test('Native checkout ignores forged amount, UID and email, and charges the server catalog in kobo', async () => {
  const f = routeFixture(); const response = await f.post({ item: 'platinum', tier: 'monthly', amount: 1, uid: 'victim', email: 'victim@example.com' });
  assert.equal(response.status, 200); const charge = f.calls[0].body;
  assert.equal(charge.amount, 200000); assert.equal(charge.metadata.uid, 'verified-uid'); assert.equal(charge.email, 'qa@example.com');
  assert.equal(charge.metadata.type, 'platinum_subscription'); assert.equal(charge.currency, 'NGN');
  assert.equal(charge.callback_url, 'https://www.ileotaku.com/payment/native');
  assert.equal((await response.json()).authorizationUrl, 'https://checkout.paystack.com/session');
});
test('Retired tiers, unknown packs and signed-out requests never initialize a payment', async () => {
  const f = routeFixture();
  for (const body of [null, { item: 'platinum', tier: 'student' }, { item: 'platinum', tier: 'family' }, { item: 'coins', packId: 'fake' }]) assert.equal((await f.post(body)).status, 400);
  assert.equal((await f.route.POST(new Request('https://www.ileotaku.com/api/payments/native', { method: 'POST' }))).status, 401);
  assert.equal(f.calls.length, 0);
});
test('Restricted accounts and permanent creator badges cannot be sold an invalid purchase', async () => {
  const f = routeFixture(); f.profile({ isBanned: true }); assert.equal((await f.post({ item: 'coins', packId: 'pack-50' })).status, 403);
  f.profile({ verifiedType: 'creator' }); assert.equal((await f.post({ item: 'verification' })).status, 400);
  f.profile({}); f.email(''); assert.equal((await f.post({ item: 'platinum', tier: 'annual' })).status, 400); assert.equal(f.calls.length, 0);
});
