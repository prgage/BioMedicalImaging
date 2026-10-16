import test from 'node:test';
import assert from 'node:assert/strict';
import { ACCOUNT_KEY, AccountSync } from '../public/assets/account.js';

const CODE = 'LUMEN-ABCD-EFGH-JKLM-NPQR';

function snapshot(attempts, theme = 'dark') {
  return {
    progress: {
      questions: { 'sig-sampling': { attempts, correct: attempts, lastCorrect: true, lastSeen: '2026-10-15T12:00:00.000Z' } },
      sessions: [], days: ['2026-10-15'],
    },
    settings: { theme, topics: ['signals'], count: 10 },
  };
}

function memoryStorage() {
  const values = new Map();
  return {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: key => values.delete(key),
  };
}

function response(data, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => structuredClone(data) };
}

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function harness(t, replies = [], storage = memoryStorage(), tabStorage) {
  const calls = [], restored = [], statuses = [];
  const fetcher = async (url, options) => {
    const call = { url, ...options, body: options.body ? JSON.parse(options.body) : undefined };
    calls.push(call);
    assert.ok(replies.length, `Unexpected ${options.method} request`);
    const reply = replies.shift();
    return typeof reply === 'function' ? reply(call) : reply;
  };
  const sync = new AccountSync({
    storage, tabStorage, fetcher,
    onChange: state => statuses.push(state.status),
    onRestore: value => restored.push(value),
  });
  t.after(() => clearTimeout(sync.timer));
  return { sync, storage, calls, restored, statuses, replies };
}

function cachedAccount(storage, value = snapshot(1), dirty = false, revision = 1) {
  storage.setItem(ACCOUNT_KEY, JSON.stringify({ code: CODE, revision, snapshot: value, dirty }));
}

function edit(sync, value) {
  sync.save(value);
  // Exercise explicit flushes without relying on a wall-clock debounce.
  clearTimeout(sync.timer);
}

test('creating an anonymous account uploads and restores the existing progress and settings', async t => {
  const original = snapshot(7, 'light');
  const h = harness(t, [response({ code: CODE, revision: 1, snapshot: original })]);
  assert.equal(await h.sync.connect('create', '', original), CODE);
  assert.deepEqual(h.calls[0].body, { action: 'create', snapshot: original });
  assert.equal(h.calls[0].url, '/api/account');
  assert.equal(h.calls[0].headers.Authorization, undefined);
  assert.deepEqual(h.restored, [original]);
  assert.deepEqual(JSON.parse(h.storage.getItem(ACCOUNT_KEY)), {
    code: CODE, revision: 1, snapshot: original, dirty: false,
  });
  assert.equal(h.sync.status, 'saved');
  assert.equal(h.sync.connected, true);
  h.restored[0].settings.theme = 'changed outside the account';
  assert.equal(h.sync.account.snapshot.settings.theme, 'light', 'restoring into the app must not expose the cached snapshot for mutation');
});

test('entering an access code restores that account without uploading this device’s guest progress', async t => {
  const accountProgress = snapshot(12, 'light');
  const guestProgress = snapshot(2);
  const h = harness(t, [response({ code: CODE, revision: 4, snapshot: accountProgress })]);
  assert.equal(await h.sync.connect('login', CODE, guestProgress), CODE);
  assert.deepEqual(h.calls[0].body, { action: 'login', code: CODE });
  assert.deepEqual(h.restored, [accountProgress]);
  assert.deepEqual(h.sync.account.snapshot, accountProgress);
  assert.equal(h.sync.account.revision, 4);
  assert.equal(h.sync.account.dirty, false);
  assert.equal(h.sync.status, 'saved');
});

test('an invalid code leaves guest progress and storage untouched', async t => {
  const h = harness(t, [response({ error: 'Invalid access code.' }, 401)]);
  await assert.rejects(h.sync.connect('login', 'WRONG-CODE', snapshot(3)), /Invalid access code/);
  assert.equal(h.sync.connected, false);
  assert.equal(h.storage.getItem(ACCOUNT_KEY), null);
  assert.deepEqual(h.restored, []);
});

test('edits made during a save are sent after that save with its new revision', async t => {
  const firstSave = deferred();
  const h = harness(t, [() => firstSave.promise, response({ revision: 3 })]);
  cachedAccount(h.storage);
  h.sync.restore();
  const firstEdit = snapshot(2);
  edit(h.sync, firstEdit);
  const saving = h.sync.flush();
  assert.equal(h.calls.length, 1);
  const latestEdit = snapshot(3, 'light');
  edit(h.sync, latestEdit);
  latestEdit.progress.questions['sig-sampling'].attempts = 999;
  firstSave.resolve(response({ revision: 2 }));
  assert.equal(await saving, true);
  assert.equal(h.calls.length, 2);
  assert.deepEqual(h.calls.map(call => ({ method: call.method, body: call.body })), [
    { method: 'PUT', body: { revision: 1, snapshot: firstEdit } },
    { method: 'PUT', body: { revision: 2, snapshot: snapshot(3, 'light') } },
  ]);
  assert.ok(h.calls.every(call => call.headers.Authorization === `Bearer ${CODE}`));
  assert.equal(h.sync.account.revision, 3);
  assert.equal(h.sync.account.dirty, false);
  assert.equal(h.sync.status, 'saved');
  assert.deepEqual(JSON.parse(h.storage.getItem(ACCOUNT_KEY)).snapshot, snapshot(3, 'light'));
});

test('an offline save retains dirty progress and its code for retry after a reload', async t => {
  const storage = memoryStorage();
  const offline = harness(t, [() => Promise.reject(new Error('Network unavailable'))], storage);
  cachedAccount(storage);
  offline.sync.restore();
  const latest = snapshot(8, 'light');
  edit(offline.sync, latest);
  assert.equal(await offline.sync.flush(), false);
  assert.equal(offline.sync.status, 'offline');
  assert.equal(JSON.parse(storage.getItem(ACCOUNT_KEY)).dirty, true);

  const resumed = harness(t, [response({ revision: 2 })], storage);
  assert.deepEqual(resumed.sync.restore(), latest);
  assert.equal(resumed.sync.status, 'offline');
  assert.equal(resumed.sync.code, CODE);
  assert.equal(await resumed.sync.refresh(), true);
  assert.equal(resumed.calls[0].method, 'PUT', 'pending work must upload before fetching another device’s progress');
  assert.deepEqual(resumed.calls[0].body, { revision: 1, snapshot: latest });
  assert.equal(resumed.sync.status, 'saved');
  assert.equal(JSON.parse(storage.getItem(ACCOUNT_KEY)).dirty, false);
});

for (const useRemote of [true, false]) {
  test(`a revision conflict waits for an explicit choice to ${useRemote ? 'use other-device progress' : 'keep this device’s progress'}`, async t => {
    const remote = snapshot(20, 'light');
    const local = snapshot(9);
    const replies = [response({ error: 'Progress changed on another device.', snapshot: remote, revision: 5 }, 409)];
    if (!useRemote) replies.push(response({ revision: 6 }));
    const h = harness(t, replies);
    cachedAccount(h.storage);
    h.sync.restore();
    edit(h.sync, local);
    assert.equal(await h.sync.flush(), false);
    assert.equal(h.sync.status, 'conflict');
    assert.deepEqual(h.sync.account.snapshot, local);
    assert.deepEqual(h.restored, []);
    assert.equal(await h.sync.flush(), false);
    assert.equal(await h.sync.refresh(), false);
    assert.equal(await h.sync.signOut(), false);
    assert.equal(h.calls.length, 1, 'no retries or sign-out may overwrite either snapshot without a choice');
    assert.equal(h.sync.code, CODE);

    assert.equal(await h.sync.resolve(useRemote), true);
    assert.equal(h.sync.conflict, null);
    assert.equal(h.sync.account.dirty, false);
    assert.equal(h.sync.status, 'saved');
    assert.deepEqual(h.sync.account.snapshot, useRemote ? remote : local);
    if (useRemote) {
      assert.equal(h.calls.length, 1);
      assert.deepEqual(h.restored, [remote]);
      assert.equal(h.sync.account.revision, 5);
    } else {
      assert.deepEqual(h.calls[1].body, { revision: 5, snapshot: local });
      assert.deepEqual(h.restored, []);
      assert.equal(h.sync.account.revision, 6);
    }
  });
}

test('signing out after a failed flush preserves the code and progress until a successful retry', async t => {
  const h = harness(t, [() => Promise.reject(new Error('Offline')), response({ revision: 2 })]);
  cachedAccount(h.storage);
  h.sync.restore();
  edit(h.sync, snapshot(4));
  assert.equal(await h.sync.signOut(), false);
  assert.equal(h.sync.connected, true);
  assert.equal(h.sync.code, CODE);
  assert.equal(JSON.parse(h.storage.getItem(ACCOUNT_KEY)).dirty, true);
  assert.equal(await h.sync.signOut(), true);
  assert.equal(h.sync.connected, false);
  assert.equal(h.sync.status, 'guest');
  assert.equal(h.storage.getItem(ACCOUNT_KEY), null);
});

test('refresh restores newer progress from another device and persists it for reload', async t => {
  const latest = snapshot(15, 'light');
  const h = harness(t, [response({ revision: 7, snapshot: latest }), response({ revision: 7, snapshot: latest })]);
  cachedAccount(h.storage);
  h.sync.restore();
  assert.equal(await h.sync.refresh(), true);
  assert.equal(h.calls[0].method, 'GET');
  assert.equal(h.calls[0].headers.Authorization, `Bearer ${CODE}`);
  assert.equal(h.calls[0].body, undefined);
  assert.deepEqual(h.restored, [latest]);
  assert.equal(h.sync.account.revision, 7);
  assert.equal(await h.sync.refresh(), true);
  assert.equal(h.restored.length, 1, 'an unchanged account must not reset the active app state');
  assert.deepEqual(JSON.parse(h.storage.getItem(ACCOUNT_KEY)).snapshot, latest);
});

test('a refresh that discovers remote edits during local edits asks which progress to keep', async t => {
  const refreshing = deferred();
  const h = harness(t, [() => refreshing.promise]);
  cachedAccount(h.storage);
  h.sync.restore();
  const request = h.sync.refresh();
  edit(h.sync, snapshot(6));
  const remote = snapshot(11, 'light');
  refreshing.resolve(response({ revision: 2, snapshot: remote }));
  assert.equal(await request, false);
  assert.equal(h.sync.status, 'conflict');
  assert.deepEqual(h.sync.account.snapshot, snapshot(6));
  assert.deepEqual(h.sync.conflict, { revision: 2, snapshot: remote });
  assert.deepEqual(h.restored, []);
  assert.equal(await h.sync.flush(), false);
  assert.equal(h.calls.length, 1);
});

test('a late failed refresh does not change the status after the account signs out', async t => {
  const refreshing = deferred();
  const h = harness(t, [() => refreshing.promise]);
  cachedAccount(h.storage);
  h.sync.restore();
  const request = h.sync.refresh();
  assert.equal(await h.sync.signOut(), true);
  refreshing.reject(new Error('Network unavailable'));
  assert.equal(await request, false);
  assert.equal(h.sync.status, 'guest');
  assert.equal(h.sync.connected, false);
  assert.equal(h.storage.getItem(ACCOUNT_KEY), null);
});

test('a stale refresh response cannot roll back or conflict with a subsequently saved edit', async t => {
  const refreshing = deferred();
  const h = harness(t, [() => refreshing.promise, response({ revision: 2 })]);
  cachedAccount(h.storage);
  h.sync.restore();
  const request = h.sync.refresh();
  const latest = snapshot(6, 'light');
  edit(h.sync, latest);
  assert.equal(await h.sync.flush(), true);
  refreshing.resolve(response({ revision: 1, snapshot: snapshot(1) }));
  await request;
  assert.equal(h.sync.status, 'saved');
  assert.equal(h.sync.conflict, null);
  assert.equal(h.sync.account.revision, 2);
  assert.deepEqual(h.sync.account.snapshot, latest);
  assert.deepEqual(h.restored, []);
});


test('separate tabs retain their own offline edits across reloads despite shared-cache writes', async t => {
  const shared = memoryStorage();
  const tabA = memoryStorage(), tabB = memoryStorage();
  cachedAccount(shared);
  const first = harness(t, [() => Promise.reject(new Error('Offline'))], shared, tabA);
  const second = harness(t, [() => Promise.reject(new Error('Offline'))], shared, tabB);
  first.sync.restore();
  second.sync.restore();
  const firstEdits = snapshot(4, 'light');
  const secondEdits = snapshot(9);
  edit(first.sync, firstEdits);
  edit(second.sync, secondEdits);
  assert.equal(await first.sync.flush(), false);
  assert.equal(await second.sync.flush(), false);
  assert.deepEqual(JSON.parse(shared.getItem(ACCOUNT_KEY)).snapshot, secondEdits);

  const firstReload = harness(t, [response({ revision: 2 })], shared, tabA);
  const secondReload = harness(t, [response({ error: 'Changed on another device.', revision: 2, snapshot: firstEdits }, 409)], shared, tabB);
  assert.deepEqual(firstReload.sync.restore(), firstEdits);
  assert.deepEqual(secondReload.sync.restore(), secondEdits);
  assert.equal(firstReload.sync.account.dirty, true);
  assert.equal(secondReload.sync.account.dirty, true);
  assert.equal(await firstReload.sync.flush(), true);
  assert.equal(await secondReload.sync.flush(), false);
  assert.equal(secondReload.sync.status, 'conflict');
  assert.deepEqual(secondReload.sync.account.snapshot, secondEdits);
  assert.deepEqual(secondReload.sync.conflict.snapshot, firstEdits);
});

test('saving and signing out in one tab cannot replace a different code remembered by another tab', async t => {
  const shared = memoryStorage();
  const firstTab = memoryStorage(), secondTab = memoryStorage();
  const first = harness(t, [response({ code: CODE, revision: 1, snapshot: snapshot(1) }), response({ revision: 2 })], shared, firstTab);
  const otherCode = 'LUMEN-ZYXW-VUTS-RQPN-MLKJ';
  const otherProgress = snapshot(12, 'light');
  const second = harness(t, [response({ code: otherCode, revision: 8, snapshot: otherProgress })], shared, secondTab);
  await first.sync.connect('login', CODE, null);
  await second.sync.connect('login', otherCode, null);
  assert.equal(JSON.parse(shared.getItem(ACCOUNT_KEY)).code, otherCode, 'an explicit login chooses the account remembered for new tabs');
  edit(first.sync, snapshot(5));
  assert.equal(await first.sync.flush(), true);
  assert.equal(JSON.parse(firstTab.getItem(ACCOUNT_KEY)).code, CODE);
  assert.equal(JSON.parse(shared.getItem(ACCOUNT_KEY)).code, otherCode);
  assert.deepEqual(JSON.parse(shared.getItem(ACCOUNT_KEY)).snapshot, otherProgress);
  assert.equal(await first.sync.signOut(), true);
  assert.deepEqual(JSON.parse(firstTab.getItem(ACCOUNT_KEY)), { signedOut: true });
  const signedOutReload = harness(t, [], shared, firstTab);
  assert.equal(signedOutReload.sync.restore(), null);
  assert.equal(signedOutReload.sync.connected, false);
  assert.equal(JSON.parse(shared.getItem(ACCOUNT_KEY)).code, otherCode);
  assert.equal(JSON.parse(secondTab.getItem(ACCOUNT_KEY)).code, otherCode);

  const reloadedSecond = harness(t, [], shared, secondTab);
  assert.deepEqual(reloadedSecond.sync.restore(), otherProgress);
  assert.equal(reloadedSecond.sync.code, otherCode);
});


test('restoring a remembered code pins that identity to its tab before any edits', async t => {
  const shared = memoryStorage(), firstTab = memoryStorage(), secondTab = memoryStorage();
  cachedAccount(shared);
  const first = harness(t, [], shared, firstTab);
  assert.deepEqual(first.sync.restore(), snapshot(1));
  const otherCode = 'LUMEN-ZYXW-VUTS-RQPN-MLKJ';
  const second = harness(t, [response({ code: otherCode, revision: 1, snapshot: snapshot(8) })], shared, secondTab);
  await second.sync.connect('login', otherCode, null);
  const reloadedFirst = harness(t, [], shared, firstTab);
  assert.deepEqual(reloadedFirst.sync.restore(), snapshot(1));
  assert.equal(reloadedFirst.sync.code, CODE);
});

test('saving an unchanged snapshot does not create a redundant network write', async t => {
  const h = harness(t);
  cachedAccount(h.storage, snapshot(4));
  h.sync.restore();
  const sequence = h.sync.sequence;
  edit(h.sync, snapshot(4));
  assert.equal(await h.sync.flush(), true);
  assert.equal(h.calls.length, 0);
  assert.equal(h.sync.account.dirty, false);
  assert.equal(h.sync.sequence, sequence);
});

test('a conflict with the identical saved snapshot confirms an earlier save succeeded', async t => {
  const saved = snapshot(7, 'light');
  const h = harness(t, [response({ revision: 2, snapshot: saved, error: 'Revision changed.' }, 409)]);
  cachedAccount(h.storage, saved, true);
  h.sync.restore();
  assert.equal(await h.sync.flush(), true);
  assert.deepEqual(h.calls[0].body, { revision: 1, snapshot: saved });
  assert.equal(h.sync.account.revision, 2);
  assert.equal(h.sync.account.dirty, false);
  assert.equal(h.sync.conflict, null);
  assert.equal(h.sync.status, 'saved');
  assert.deepEqual(h.restored, []);
  assert.equal(JSON.parse(h.storage.getItem(ACCOUNT_KEY)).dirty, false);
});

test('confirmation of an earlier save preserves and uploads edits made while retrying', async t => {
  const retry = deferred();
  const earlier = snapshot(5), latest = snapshot(6, 'light');
  const h = harness(t, [() => retry.promise, response({ revision: 3 })]);
  cachedAccount(h.storage, earlier, true);
  h.sync.restore();
  const saving = h.sync.flush();
  edit(h.sync, latest);
  retry.resolve(response({ revision: 2, snapshot: earlier, error: 'Revision changed.' }, 409));
  assert.equal(await saving, true);
  assert.deepEqual(h.calls.map(call => call.body), [
    { revision: 1, snapshot: earlier },
    { revision: 2, snapshot: latest },
  ]);
  assert.deepEqual(h.sync.account.snapshot, latest);
  assert.equal(h.sync.account.revision, 3);
  assert.equal(h.sync.account.dirty, false);
  assert.equal(h.sync.status, 'saved');
  assert.equal(h.sync.conflict, null);
});
