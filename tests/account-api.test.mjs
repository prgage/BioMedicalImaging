import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { createAccountHandler } from '../api/account.js';
import { normalizeSnapshot } from '../server/account-schema.mjs';
import { FileAccountStorage, NeonAccountStorage, createAccountStorage, generateCode, hashCode, normalizeCode } from '../server/account-storage.mjs';

const initialSnapshot = () => ({
  progress: { version: 1, questions: {}, sessions: [], days: [] },
  session: null,
  settings: { topics: ['signals', 'quality', 'xray', 'nuclear'], types: ['definition', 'term', 'order', 'choice'], count: '20', examCount: '20', duration: '30' },
});
const resumedSnapshot = () => ({
  ...initialSnapshot(),
  progress: {
    version: 1,
    questions: { 'sig-001': { attempts: 2, correct: 1, lastCorrect: true, lastSeen: '2026-10-15T12:00:00.000Z' } },
    sessions: [{ id: 'completed-1', mode: 'practice', total: 2, correct: 1, topics: ['signals'], date: '2026-10-15T12:00:00.000Z' }], days: ['2026-10-15'],
  },
  session: { id: 'in-progress', mode: 'exam', ids: ['sig-001', 'sig-002'], topics: ['signals'], position: 1, responses: { 'sig-001': 'Continuous', 'sig-002': ['First', 'Second'] }, checked: {}, orders: { 'sig-002': ['First', 'Second'] }, options: { 'sig-001': ['Continuous', 'Discrete'] }, started: 1792065600000, deadline: 1792067400000 },
});

async function api(t, { store, env = {}, queryImpl, now } = {}) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'lumen-accounts-'));
  const file = path.join(directory, 'accounts.json');
  const handler = createAccountHandler({ store: store || new FileAccountStorage(file), env, queryImpl, now });
  const server = http.createServer(handler);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await rm(directory, { recursive: true, force: true });
  });
  async function request(method = 'GET', body, code, extra = {}) {
    const response = await fetch(origin, { method, headers: { Origin: origin, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(code ? { Authorization: `Bearer ${code}` } : {}), ...extra }, ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }) });
    return { status: response.status, body: await response.json(), headers: response.headers };
  }
  return { request, file, origin, handler };
}

test('generated access codes have 160 random bits, normalize for typing, and hash to storage keys', () => {
  const codes = new Set(Array.from({ length: 1000 }, generateCode));
  assert.equal(codes.size, 1000);
  for (const code of codes) {
    assert.match(code, /^LUMEN-(?:[A-F0-9]{5}-){7}[A-F0-9]{5}$/);
    assert.equal(normalizeCode(code.toLowerCase().replaceAll('-', ' ')), normalizeCode(code));
    assert.equal(normalizeCode(normalizeCode(code)), normalizeCode(code));
    assert.match(hashCode(normalizeCode(code)), /^[a-f0-9]{64}$/);
  }
  for (const value of [null, [], '1234', 'LUMEN-' + 'G'.repeat(40), 'A'.repeat(101)]) assert.equal(normalizeCode(value), null);
});

test('create, save, login, and authenticated restore preserve progress and unfinished exam state', async t => {
  const { request, file } = await api(t);
  assert.deepEqual((await request()).body, { available: true });
  const created = await request('POST', { action: 'create', snapshot: initialSnapshot() });
  assert.equal(created.status, 201);
  assert.equal(created.body.revision, 1);
  const code = created.body.code;
  assert.deepEqual(created.body.snapshot, initialSnapshot());
  const changed = resumedSnapshot();
  assert.deepEqual((await request('PUT', { snapshot: changed, revision: 1 }, code)).body, { revision: 2 });
  const fromCode = await request('POST', { action: 'login', code: code.toLowerCase() });
  assert.equal(fromCode.status, 200);
  assert.deepEqual(fromCode.body, { snapshot: changed, revision: 2 });
  assert.deepEqual((await request('GET', undefined, code)).body, fromCode.body);
  const stored = await readFile(file, 'utf8');
  assert.ok(!stored.includes(code));
  assert.ok(!stored.includes(normalizeCode(code)));
  assert.deepEqual(Object.keys(JSON.parse(stored)), [hashCode(normalizeCode(code))]);
  assert.ok(!stored.includes('127.0.0.1'));
});

test('local progress remains available when the server handler is recreated', async t => {
  const first = await api(t);
  const created = await first.request('POST', { action: 'create', snapshot: resumedSnapshot() });
  const second = await api(t, { store: new FileAccountStorage(first.file) });
  const restored = await second.request('POST', { action: 'login', code: created.body.code });
  assert.equal(restored.status, 200);
  assert.deepEqual(restored.body.snapshot, resumedSnapshot());
});

test('account snapshots retain separate final preferences and an unfinished formula session', () => {
  const snapshot = resumedSnapshot();
  snapshot.settings.exam = 'final';
  snapshot.settings.final = { topics: ['ultrasound', 'mri'], types: ['formula', 'calculation'], count: '10', examCount: '40', duration: '60' };
  snapshot.session = {
    ...snapshot.session,
    ids: ['final-mri-larmor'],
    topics: ['mri'],
    position: 0,
    responses: { 'final-mri-larmor': 'f0=gamma*B0/(2*pi)' },
    orders: {},
    options: {},
  };
  snapshot.progress.sessions.push({ id: 'completed-final', mode: 'practice', total: 3, correct: 2, topics: ['nuclear-final', 'ultrasound'], date: '2026-11-20T12:00:00.000Z' });
  assert.deepEqual(normalizeSnapshot(snapshot), snapshot);
  assert.deepEqual(normalizeSnapshot(resumedSnapshot()), resumedSnapshot());
  snapshot.settings.final.topics.push('signals');
  assert.throws(() => normalizeSnapshot(snapshot), /Invalid progress data/);
});

test('Neon PostgreSQL persists access-code login and unfinished sessions across server instances', async t => {
  const database = new PGlite();
  const query = async (sql, params) => (await database.query(sql, params)).rows;
  const env = { DATABASE_URL: 'postgresql://unit-user:database-secret@db.example/lumen?sslmode=require', VERCEL: '1' };
  const first = await api(t, { store: createAccountStorage(env, query), env });
  const second = await api(t, { store: createAccountStorage(env, query), env });
  t.after(() => database.close());
  assert.equal((await first.request()).body.available, true);
  const created = await first.request('POST', { action: 'create', snapshot: initialSnapshot() });
  assert.equal(created.status, 201);
  const code = created.body.code;
  assert.deepEqual((await first.request('PUT', { snapshot: resumedSnapshot(), revision: 1 }, code)).body, { revision: 2 });
  const loggedIn = await second.request('POST', { action: 'login', code });
  assert.equal(loggedIn.status, 200);
  assert.deepEqual(loggedIn.body, { snapshot: resumedSnapshot(), revision: 2 });
  const stale = await second.request('PUT', { snapshot: initialSnapshot(), revision: 1 }, code);
  assert.equal(stale.status, 409);
  assert.deepEqual(stale.body.snapshot, resumedSnapshot());
  assert.equal(stale.body.revision, 2);
  const stored = (await database.query('SELECT code_hash FROM lumen_accounts')).rows;
  assert.deepEqual(stored, [{ code_hash: hashCode(normalizeCode(code)) }]);
  assert.ok(!JSON.stringify(stored).includes(code));
});

test('concurrent saves use revisions so an outdated device cannot overwrite newer progress', async t => {
  const { request } = await api(t);
  const { body: { code } } = await request('POST', { action: 'create', snapshot: initialSnapshot() });
  const changed = resumedSnapshot();
  const saves = await Promise.all([
    request('PUT', { snapshot: changed, revision: 1 }, code),
    request('PUT', { snapshot: initialSnapshot(), revision: 1 }, code),
  ]);
  assert.deepEqual(saves.map(result => result.status).sort(), [200, 409]);
  const conflict = saves.find(result => result.status === 409);
  const restored = await request('GET', undefined, code);
  assert.equal(conflict.body.revision, 2);
  assert.deepEqual(conflict.body.snapshot, restored.body.snapshot);
  assert.equal(restored.body.revision, 2);
});

test('wrong and missing codes cannot read or modify an account and disclose no snapshot', async t => {
  const { request } = await api(t);
  await request('POST', { action: 'create', snapshot: resumedSnapshot() });
  const attempts = [
    await request('POST', { action: 'login', code: 'not-an-access-code' }),
    await request('POST', { action: 'login', code: generateCode() }),
    await request('GET', undefined, generateCode()),
    await request('PUT', { snapshot: initialSnapshot(), revision: 1 }),
    await request('PUT', { snapshot: initialSnapshot(), revision: 1 }, generateCode()),
  ];
  for (const result of attempts) { assert.equal(result.status, 401); assert.deepEqual(Object.keys(result.body), ['error']); }
  assert.deepEqual(attempts[0].body, attempts[1].body);
});

test('invalid request bodies, unsupported actions, and oversized data are rejected', async t => {
  const { request } = await api(t);
  for (const body of ['{broken json', 'null', '[]', { action: 'delete' }, { action: 'save' }, { action: 'create', snapshot: {} }]) {
    assert.equal((await request('POST', body)).status, 400);
  }
  assert.equal((await request('POST', { action: 'login', code: 'bad' }, null, { 'Content-Type': 'text/plain' })).status, 415);
  assert.equal((await request('POST', { action: 'create', snapshot: initialSnapshot(), extra: 'x'.repeat(1024 * 1024) })).status, 413);
  assert.equal((await request('DELETE')).status, 405);
});

test('snapshot validation rejects unsafe fields and corrupt study state without saving', async t => {
  const { request } = await api(t);
  const variants = [];
  let value = resumedSnapshot(); value.progress.questions['sig-001'].correct = 3; variants.push(value);
  value = resumedSnapshot(); value.progress.sessions[0].topics = ['unknown']; variants.push(value);
  value = resumedSnapshot(); value.progress.days = ['2026-02-31']; variants.push(value);
  value = resumedSnapshot(); value.session.position = 2; variants.push(value);
  value = resumedSnapshot(); value.session.deadline = null; variants.push(value);
  value = resumedSnapshot(); value.session.responses = { 'other-question': 'Answer' }; variants.push(value);
  value = resumedSnapshot(); value.session.responses['sig-001'] = { malicious: true }; variants.push(value);
  value = resumedSnapshot(); value.settings.duration = 'forever'; variants.push(value);
  value = resumedSnapshot(); value.progress.questions = JSON.parse('{"__proto__":{"attempts":0,"correct":0,"lastCorrect":false,"lastSeen":"2026-10-15"}}'); variants.push(value);
  for (const snapshot of variants) assert.equal((await request('POST', { action: 'create', snapshot })).status, 400);
  const valid = resumedSnapshot(); valid.progress.extra = 'discarded'; valid.session.extra = 'discarded';
  const normalized = await request('POST', { action: 'create', snapshot: valid });
  assert.equal(normalized.status, 201);
  assert.deepEqual(normalized.body.snapshot, resumedSnapshot());
});

test('mutations reject foreign origins and browser cross-site requests', async t => {
  const { request } = await api(t);
  const body = { action: 'create', snapshot: initialSnapshot() };
  assert.equal((await request('POST', body, null, { Origin: 'https://foreign.example' })).status, 403);
  assert.equal((await request('POST', body, null, { 'Sec-Fetch-Site': 'cross-site' })).status, 403);
  assert.equal((await request('POST', body, null, { Origin: 'null' })).status, 403);
  assert.equal((await request('POST', body)).status, 201);
});

test('every response prevents browser and CDN caching, including status and errors', async t => {
  const { request } = await api(t);
  for (const result of [await request(), await request('POST', { action: 'login', code: 'wrong' }), await request('DELETE')]) {
    assert.match(result.headers.get('cache-control'), /no-store/);
    assert.equal(result.headers.get('cdn-cache-control'), 'no-store');
    assert.equal(result.headers.get('vercel-cdn-cache-control'), 'no-store');
    assert.equal(result.headers.get('access-control-allow-origin'), null);
  }
});

test('rate limiting prevents account creation abuse and expires after a minute', async t => {
  let time = 1792065600000;
  const { request } = await api(t, { now: () => time });
  for (let i = 0; i < 10; i++) assert.equal((await request('POST', { action: 'create', snapshot: initialSnapshot() })).status, 201);
  const limited = await request('POST', { action: 'create', snapshot: initialSnapshot() });
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get('retry-after'), '60');
  time += 60000;
  assert.equal((await request('POST', { action: 'create', snapshot: initialSnapshot() })).status, 201);
});

test('production and preview never fall back to filesystem storage when PostgreSQL is not configured', async t => {
  for (const env of [{ NODE_ENV: 'production' }, { VERCEL: '1', VERCEL_ENV: 'preview' }, { DATABASE_URL: 'https://database.example' }]) {
    assert.throws(() => createAccountStorage(env), /Connect a Neon PostgreSQL/);
    const handler = createAccountHandler({ env });
    const responses = [];
    for (const method of ['GET', 'POST']) {
      const response = { writeHead(status, headers) { this.status = status; this.headers = headers; }, end(body) { this.body = JSON.parse(body); responses.push(this); } };
      await handler({ method, headers: { host: 'site.example', 'content-type': 'application/json' }, body: { action: 'create', snapshot: initialSnapshot() } }, response);
    }
    assert.equal(responses[0].status, 200);
    assert.equal(responses[0].body.available, false);
    assert.equal(responses[1].status, 503);
    assert.match(responses[1].body.error, /Connect a Neon PostgreSQL/);
  }
});

test('Vercel parsed JSON bodies and lazy parser errors follow the same API contract', async t => {
  const { handler } = await api(t);
  async function invoke(body) {
    const req = { method: 'POST', headers: { host: 'site.example', 'content-type': 'application/json' }, socket: { remoteAddress: 'test' } };
    Object.defineProperty(req, 'body', { get: body });
    const response = { writeHead(status) { this.status = status; }, end(value) { this.body = JSON.parse(value); } };
    await handler(req, response);
    return response;
  }
  assert.equal((await invoke(() => ({ action: 'create', snapshot: initialSnapshot() }))).status, 201);
  assert.equal((await invoke(() => { throw new SyntaxError('Invalid JSON'); })).status, 400);
});

test('an unavailable PostgreSQL service returns 503 without exposing database credentials', async t => {
  const connectionString = 'postgresql://unit-user:database-secret@db.example/lumen?sslmode=require';
  const broken = new NeonAccountStorage(connectionString, async () => { throw new Error(`Cannot connect to ${connectionString}`); });
  const { request } = await api(t, { store: broken });
  const status = await request();
  const created = await request('POST', { action: 'create', snapshot: initialSnapshot() });
  assert.equal(status.body.available, false);
  assert.equal(created.status, 503);
  for (const response of [status, created]) {
    assert.ok(!JSON.stringify(response.body).includes(connectionString));
    assert.ok(!JSON.stringify(response.body).includes('database-secret'));
  }
});
