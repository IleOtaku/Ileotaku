const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
function load(file, mocks = {}) {
  const module = { exports: {} };
  const output = ts.transpileModule(fs.readFileSync(path.resolve(file), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInNewContext(output, { module, exports: module.exports, URL, Error, Date, Set, Math, AbortController, setTimeout, clearTimeout, console, require(name) { if (Object.hasOwn(mocks, name)) return mocks[name]; throw Error('Unexpected dependency: ' + name); } }, { filename: file });
  return module.exports;
}
function messageHarness() {
  const rows = new Map(), auth = { currentUser: { uid: 'alice' } }, notifications = [], db = {}, transactions = [];
  let serial = Promise.resolve(), before = null, fail = false, auto = 0;
  const key = (...args) => args.filter(value => value !== db).map(value => typeof value === 'string' ? value : value.path).join('/');
  const snapshot = path => ({ id: path.split('/').at(-1), ref: path, exists: () => rows.has(path), data: () => structuredClone(rows.get(path)) });
  const firestore = {
    doc: (...args) => args.length === 1 ? `${key(...args)}/auto${++auto}` : key(...args), collection: (...args) => key(...args),
    query: (path, ...clauses) => typeof path === 'object' ? { path: path.path, clauses: [...path.clauses, ...clauses] } : ({ path, clauses }), orderBy: (field, direction = 'asc') => ({ order: field, direction }), where: (field, operator, value) => ({ where: field, operator, value }), limit: take => ({ take }), startAfter: cursor => ({ cursor }),
    getDoc: async ref => snapshot(ref), getDocs: async ({ path, clauses }) => {
      let paths = [...rows.keys()].filter(item => item.startsWith(path + '/') && item.split('/').length === path.split('/').length + 1);
      for (const clause of [...clauses].sort((a,b) => (a.where ? 0 : a.order ? 1 : a.cursor ? 2 : 3) - (b.where ? 0 : b.order ? 1 : b.cursor ? 2 : 3))) {
        if (clause.where) paths = paths.filter(item => rows.get(item)[clause.where] === clause.value);
        if (clause.order) paths.sort((a, b) => String(rows.get(a)[clause.order]).localeCompare(String(rows.get(b)[clause.order])) * (clause.direction === 'desc' ? -1 : 1));
        if (clause.cursor) paths = paths.slice(paths.indexOf(clause.cursor.ref) + 1);
        if (clause.take) paths = paths.slice(0, clause.take);
      }
      return { empty: !paths.length, size: paths.length, docs: paths.map(snapshot) };
    },
    arrayUnion: (...values) => ({ _union: values }),
    increment: value => ({ _increment: value }),
    writeBatch: () => { const writes = []; return { update: (ref, data) => writes.push([ref, data]), commit: async () => { for (const [ref, data] of writes) { const previous = rows.get(ref) || {}; const next = { ...previous }; for (const [field, value] of Object.entries(data)) next[field] = value?._union ? [...new Set([...(previous[field] || []), ...value._union])] : value; rows.set(ref, next); } } }; },
    runTransaction: async (_, action) => {
      const current = serial.then(async () => { if (before) { const callback = before; before = null; callback(); }
        const writes = []; const result = await action({ get: async ref => snapshot(ref), set: (ref, data) => writes.push([ref, data, false]), update: (ref, data) => writes.push([ref, data, true]), delete: ref => writes.push([ref, null]) }); if (fail) throw Error('Simulated offline commit'); for (const [ref, data, merge] of writes) data === null ? rows.delete(ref) : rows.set(ref, merge ? { ...rows.get(ref), ...structuredClone(data) } : structuredClone(data)); transactions.push(writes); return result; }); serial = current.catch(() => {}); return current;
    },
  };
  const mocks = { 'firebase/firestore': firestore, 'expo-crypto': { randomUUID: () => 'random-id' }, './firebase': { db, auth }, './errorLogger': { logError: async () => {} }, './firestore': { getUserProfile: async uid => ({ uid, displayName: uid, photoURL: '' }), updateLastActive: async () => {}, assertCanMessage: async uid => { if (auth.currentUser?.uid !== uid) throw Error('Wrong session'); } }, './notifications': { createNotification: async (...args) => notifications.push(args), notifySeriesSubscribers: async () => {}, sendPushToUser: async (...args) => notifications.push(args) }, '@/types': load('types/index.ts') };
  const messages = load('lib/dms.ts', mocks);
  const conversation = { participants: ['alice', 'bob'], participantNames: { alice: 'Alice', bob: 'Bob' }, participantPhotos: {}, unreadCounts: { alice: 0, bob: 0 }, lastMessage: '', lastMessageAt: '2026-01-01', lastSenderId: '', createdAt: '2026-01-01' };
  rows.set('conversations/alice_bob', structuredClone(conversation));
  return { messages, rows, auth, conversation, transactions, mocks, beforeTransaction: callback => { before = callback; }, fail: value => { fail = value; } };
}
test('A committed DM succeeds even when presence updating fails, and still notifies its recipient', async () => {
  const h = messageHarness(), notifications = [];
  h.mocks['./firestore'].updateLastActive = async () => { throw Error('Presence offline'); };
  h.mocks['./notifications'].sendPushToUser = async (...args) => notifications.push(args);
  await h.messages.sendDM('alice_bob', 'alice', 'delivered', undefined, 'presence-draft');
  assert.equal(h.rows.get('conversations/alice_bob/messages/presence-draft').text, 'delivered');
  assert.equal(h.rows.get('conversations/alice_bob').unreadCounts.bob, 1);
  assert.equal(notifications.length, 1);
});
test('Sending a DM commits message and unread preview together, and a lost-response retry never duplicates it', async () => {
  const h = messageHarness();
  await h.messages.sendDM('alice_bob', 'alice', 'hello', undefined, 'draft-1');
  assert.equal(h.rows.get('conversations/alice_bob/messages/draft-1').text, 'hello');
  assert.equal(h.rows.get('conversations/alice_bob').unreadCounts.bob, 1);
  assert.equal(h.transactions[0].length, 2);
  await h.messages.sendDM('alice_bob', 'alice', 'hello', undefined, 'draft-1');
  assert.equal(h.transactions.length, 1); assert.equal(h.rows.get('conversations/alice_bob').unreadCounts.bob, 1);
});
test('A failed DM commit leaves both message and preview unchanged and the same draft can retry', async () => {
  const h = messageHarness(); h.fail(true);
  await assert.rejects(h.messages.sendDM('alice_bob', 'alice', 'hello', undefined, 'draft-1'));
  assert.equal(h.rows.has('conversations/alice_bob/messages/draft-1'), false);
  assert.equal(h.rows.get('conversations/alice_bob').lastMessage, '');
  h.fail(false); await h.messages.sendDM('alice_bob', 'alice', 'hello', undefined, 'draft-1');
  assert.equal(h.rows.get('conversations/alice_bob').unreadCounts.bob, 1);
});
test('Unsolicited messages wait for a first reply and stale-account sends never create messages', async () => {
  const h = messageHarness(); await h.messages.sendDM('alice_bob', 'alice', 'hello', undefined, 'draft-1');
  await assert.rejects(h.messages.sendDM('alice_bob', 'alice', 'again', undefined, 'draft-2'), /Wait for them/);
  h.auth.currentUser = { uid: 'bob' };
  await assert.rejects(h.messages.sendDM('alice_bob', 'alice', 'wrong account', undefined, 'draft-3'), /Sign in again/);
  assert.equal([...h.rows.keys()].filter(key => key.includes('/messages/')).length, 1);
});
test('Simultaneous reactions retain both people and removing one reaction leaves the other intact', async () => {
  const h = messageHarness(); const path = 'conversations/alice_bob/messages/m'; h.rows.set(path, { text: 'Hi', senderId: 'bob', reactions: [] });
  await Promise.all([h.messages.addReaction('alice_bob', 'm', 'alice', '❤️'), h.messages.addReaction('alice_bob', 'm', 'alice', '🔥')]);
  assert.equal(h.rows.get(path).reactions.length, 2);
  await h.messages.removeReaction('alice_bob', 'm', 'alice', '❤️');
  assert.equal(h.rows.get(path).reactions[0].emoji, '🔥');
});
test('Starting an already-active direct conversation never resets unread counters or history', async () => {
  const h = messageHarness(); h.rows.set('conversations/alice_bob', { ...h.conversation, lastMessage: 'keep this', unreadCounts: { alice: 7, bob: 2 } });
  assert.equal(await h.messages.startConversation('alice', 'bob'), 'alice_bob');
  assert.equal(h.rows.get('conversations/alice_bob').unreadCounts.alice, 7);
  assert.equal(h.rows.get('conversations/alice_bob').lastMessage, 'keep this');
});

test('Two simultaneous unsolicited openers cannot bypass the first-reply limit', async () => {
  const h = messageHarness();
  const results = await Promise.allSettled([h.messages.sendDM('alice_bob', 'alice', 'one', undefined, 'draft-a'), h.messages.sendDM('alice_bob', 'alice', 'two', undefined, 'draft-b')]);
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
  assert.equal(h.rows.get('conversations/alice_bob').unreadCounts.bob, 1);
});

test('Group sends use the members and disappearing timer from the committed conversation snapshot', async () => {
  const h = messageHarness();
  h.rows.set('conversations/alice_bob', { ...h.conversation, type: 'group', name: 'Readers', participants: ['alice','bob','carol'], unreadCounts: { alice:0,bob:0,carol:0 } });
  h.beforeTransaction(() => { const current = h.rows.get('conversations/alice_bob'); h.rows.set('conversations/alice_bob', { ...current, participants: ['alice','carol'], disappearingMessages: { enabled:true,duration:3600000 } }); });
  const now = Date.now(); await h.messages.sendDM('alice_bob','alice','our next chapter',undefined,'group-draft');
  assert.equal(h.rows.get('conversations/alice_bob').unreadCounts.bob,0);
  assert.equal(h.rows.get('conversations/alice_bob').unreadCounts.carol,1);
  assert.ok(Date.parse(h.rows.get('conversations/alice_bob/messages/group-draft').expiresAt) >= now+3600000);
});
test('Clearing personal history pages past 500 messages without deleting anyone else’s copies', async () => {
  const h = messageHarness();
  for(let i=0;i<601;i++)h.rows.set(`conversations/alice_bob/messages/m${i}`,{text:'hello',senderId:'bob',createdAt:new Date(1700000000000+i*1000).toISOString()});
  await h.messages.clearConversationForUser('alice_bob','alice');
  for(const [key,message] of h.rows)if(key.includes('/messages/')){assert.deepEqual(message.deletedFor,['alice']);assert.equal(message.text,'hello');}
});

