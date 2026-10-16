import test from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { FileAccountStorage, NeonAccountStorage, createAccountStorage, hashCode } from '../server/account-storage.mjs';

const connectionString = 'postgresql://unit-user:database-secret@db.example/lumen?sslmode=require';
const digest = hashCode('unit-account');
const snapshot = () => ({
  progress: { version: 1, questions: {}, sessions: [], days: [] },
  session: null,
  settings: { topics: [], types: [], count: '20', examCount: '20', duration: '30' },
});
const isSchema = sql => /^\s*CREATE\s+(?:TABLE|INDEX)\b/i.test(sql);

function mockDatabase(handle) {
  const statements = [];
  const query = async (sql, params = []) => {
    statements.push({ sql, params });
    if (isSchema(sql)) return [];
    return handle(sql, params);
  };
  return { statements, query };
}

test('Vercel database URLs select PostgreSQL and local development retains file storage', () => {
  assert.ok(createAccountStorage({}) instanceof FileAccountStorage);
  assert.ok(createAccountStorage({ DATABASE_URL: connectionString, VERCEL: '1' }) instanceof NeonAccountStorage);
  assert.ok(createAccountStorage({ POSTGRES_URL: connectionString, NODE_ENV: 'production' }) instanceof NeonAccountStorage);
  assert.ok(createAccountStorage({ DATABASE_URL: connectionString, POSTGRES_URL: 'invalid' }) instanceof NeonAccountStorage);
  for (const env of [
    { VERCEL: '1' },
    { NODE_ENV: 'production' },
    { DATABASE_URL: 'https://database.example', POSTGRES_URL: connectionString },
    { DATABASE_URL: 'not a connection string' },
  ]) assert.throws(() => createAccountStorage(env), /Connect a Neon PostgreSQL/);
});

test('concurrent cold requests share schema initialization and later requests reuse it', async () => {
  let release;
  let entered;
  const blocked = new Promise(resolve => { release = resolve; });
  const started = new Promise(resolve => { entered = resolve; });
  const statements = [];
  let first = true;
  const store = new NeonAccountStorage(connectionString, async (sql, params) => {
    statements.push({ sql, params });
    if (isSchema(sql)) {
      if (first) { first = false; entered(); await blocked; }
      return [];
    }
    if (/SELECT\s+1/i.test(sql)) return [{ ready: 1, ok: 1 }];
    return [];
  });
  const pending = [store.available(), store.available(), store.get(digest)];
  await started;
  assert.equal(statements.length, 1, 'account queries must wait for schema initialization');
  release();
  assert.deepEqual(await Promise.all(pending), [true, true, null]);
  const schemaStatements = statements.filter(item => isSchema(item.sql)).map(item => item.sql);
  assert.ok(schemaStatements.some(sql => /CREATE TABLE IF NOT EXISTS lumen_accounts/i.test(sql)));
  assert.ok(schemaStatements.some(sql => /CREATE TABLE IF NOT EXISTS lumen_rate_limits/i.test(sql)));
  await store.available();
  await store.get(digest);
  assert.deepEqual(statements.filter(item => isSchema(item.sql)).map(item => item.sql), schemaStatements);
});

test('a failed schema initialization can recover on a later request', async () => {
  let fail = true;
  let attempts = 0;
  const store = new NeonAccountStorage(connectionString, async sql => {
    if (isSchema(sql)) {
      if (/CREATE TABLE IF NOT EXISTS lumen_accounts/i.test(sql)) attempts++;
      if (fail) { fail = false; throw new Error('temporary connection interruption'); }
      return [];
    }
    return [{ ready: 1, ok: 1 }];
  });
  await assert.rejects(store.available());
  assert.equal(await store.available(), true);
  assert.equal(attempts, 2);
  for (const code of ['23505', '42P07']) {
    let schemaAttempts = 0;
    const raced = new NeonAccountStorage(connectionString, async sql => {
      if (/CREATE TABLE IF NOT EXISTS lumen_accounts/i.test(sql) && ++schemaAttempts === 1) {
        throw Object.assign(new Error('another function created this relation'), { code });
      }
      return [];
    });
    assert.equal(await raced.available(), true);
    assert.equal(schemaAttempts, 2, 'catalog races should retry the idempotent schema statement');
  }
});

test('account creation binds JSON parameters and preserves empty arrays and nested objects', async () => {
  const content = snapshot();
  content.session = { responses: { question: "'); DROP TABLE lumen_accounts; --" }, ids: [] };
  const record = { revision: 1, created: 123, updated: 123, snapshot: content };
  let insertions = 0;
  const database = mockDatabase(sql => {
    assert.match(sql, /INSERT INTO lumen_accounts/i);
    return insertions++ === 0 ? [{ revision: '1' }] : [];
  });
  const store = new NeonAccountStorage(connectionString, database.query);
  assert.equal(await store.create(digest, record), true);
  assert.equal(await store.create(digest, record), false, 'a duplicate digest must not replace existing progress');
  const insertion = database.statements.find(item => /INSERT INTO lumen_accounts/i.test(item.sql));
  assert.match(insertion.sql, /\$5::json\b/i);
  assert.match(insertion.sql, /ON CONFLICT\s*\(code_hash\)\s*DO NOTHING/i);
  assert.deepEqual(insertion.params.slice(0, 4), [digest, 1, 123, 123]);
  assert.deepEqual(JSON.parse(insertion.params[4]), content);
  assert.ok(!insertion.sql.includes(digest));
  assert.ok(!insertion.sql.includes(content.session.responses.question));
  assert.ok(!JSON.stringify(database.statements).includes('database-secret'));
});

test('PostgreSQL restores typed records and atomic saves reject stale revisions and missing accounts', async () => {
  const previous = { revision: '2', created: '100', updated: '124', snapshot: snapshot() };
  const results = [[{ revision: '2' }], [], [previous], [], []];
  const database = mockDatabase(() => results.shift());
  const store = new NeonAccountStorage(connectionString, database.query);
  assert.deepEqual(await store.save(digest, snapshot(), 1, 124), { revision: 2 });
  assert.deepEqual(await store.save(digest, snapshot(), 1, 125), {
    conflict: { revision: 2, created: 100, updated: 124, snapshot: snapshot() },
  });
  assert.deepEqual(await store.save(hashCode('missing'), snapshot(), 1, 125), { missing: true });
  const updates = database.statements.filter(item => /UPDATE lumen_accounts/i.test(item.sql));
  assert.equal(updates.length, 3);
  for (const { sql, params } of updates) {
    assert.match(sql, /revision\s*=\s*revision\s*\+\s*1/i);
    assert.match(sql, /WHERE\s+code_hash\s*=\s*\$1\s+AND\s+revision\s*=\s*\$3/i);
    assert.match(sql, /RETURNING\s+revision/i);
    assert.equal(params[2], 1);
    assert.deepEqual(JSON.parse(params[1]), snapshot());
  }
  assert.deepEqual(updates[0].params, [digest, JSON.stringify(snapshot()), 1, 124]);
});

test('rate limits share an atomic database counter across server instances and expire by minute', async () => {
  const statements = [];
  const counters = new Map();
  const query = async (sql, params = []) => {
    statements.push({ sql, params });
    if (isSchema(sql)) return [];
    assert.match(sql, /INSERT INTO lumen_rate_limits/i);
    assert.match(sql, /ON CONFLICT\s*\(key_hash\)\s*DO UPDATE/i);
    assert.match(sql, /count\s*=\s*lumen_rate_limits\.count\s*\+\s*1/i);
    assert.match(sql, /DELETE FROM lumen_rate_limits\s+WHERE expires_at\s*<=\s*\$3/i);
    const count = (counters.get(params[0]) || 0) + 1;
    counters.set(params[0], count);
    return [{ count }];
  };
  const first = new NeonAccountStorage(connectionString, query);
  const second = new NeonAccountStorage(connectionString, query);
  assert.equal(await first.limit('192.0.2.1', 'create', 2, 1000), true);
  assert.equal(await second.limit('192.0.2.1', 'create', 2, 1000), true);
  assert.equal(await first.limit('192.0.2.1', 'create', 2, 1000), false);
  assert.equal(await second.limit('192.0.2.1', 'login', 2, 1000), true);
  assert.equal(await second.limit('192.0.2.1', 'create', 2, 61000), true);
  const limits = statements.filter(item => !isSchema(item.sql));
  assert.equal(limits[0].params[0], limits[1].params[0]);
  assert.notEqual(limits[0].params[0], limits[3].params[0]);
  assert.notEqual(limits[0].params[0], limits[4].params[0]);
  assert.equal(limits[0].params[1], 120000);
  assert.equal(limits[4].params[1], 180000);
  for (const { params } of limits) assert.match(params[0], /^[a-f0-9]{64}$/);
  assert.ok(!JSON.stringify(statements).includes('192.0.2.1'));
  assert.ok(!JSON.stringify(statements).includes('database-secret'));
});

test('real PostgreSQL preserves snapshot JSON and permits only one concurrent save at a revision', async t => {
  const database = new PGlite();
  t.after(() => database.close());
  const query = async (sql, params) => (await database.query(sql, params)).rows;
  const first = new NeonAccountStorage(connectionString, query);
  const second = new NeonAccountStorage(connectionString, query);
  assert.equal(await first.available(), true);
  assert.equal(await second.available(), true);
  const original = snapshot();
  // Insertion order matters to the existing client's idempotent-save comparison.
  original.progress.questions = { 'z-question': { attempts: 1 }, 'a-question': { attempts: 2 } };
  const record = { revision: 1, created: 1792065600000, updated: 1792065600000, snapshot: original };
  assert.equal(await first.create(digest, record), true);
  assert.equal(await second.create(digest, { ...record, snapshot: snapshot() }), false);
  assert.deepEqual(await second.get(digest), record);
  assert.equal(JSON.stringify((await second.get(digest)).snapshot), JSON.stringify(original));
  const changed = snapshot();
  changed.settings.count = '10';
  const results = await Promise.all([
    first.save(digest, changed, 1, 1792065601000),
    second.save(digest, original, 1, 1792065602000),
  ]);
  const saved = results.filter(result => result.revision === 2);
  const conflicts = results.filter(result => result.conflict);
  assert.equal(saved.length, 1);
  assert.equal(conflicts.length, 1);
  const restored = await second.get(digest);
  assert.equal(restored.revision, 2);
  assert.equal(restored.created, record.created);
  assert.deepEqual(conflicts[0].conflict, restored);
  assert.deepEqual(await second.save(hashCode('missing'), snapshot(), 1, 1792065603000), { missing: true });
  const stored = (await database.query('SELECT code_hash, snapshot FROM lumen_accounts')).rows;
  assert.equal(stored.length, 1);
  assert.equal(stored[0].code_hash, digest);
  assert.ok(Array.isArray(stored[0].snapshot.progress.sessions));
  assert.ok(Array.isArray(stored[0].snapshot.progress.days));
});

test('real PostgreSQL shares rate counters between instances and deletes expired entries', async t => {
  const database = new PGlite();
  t.after(() => database.close());
  const query = async (sql, params) => (await database.query(sql, params)).rows;
  const first = new NeonAccountStorage(connectionString, query);
  const second = new NeonAccountStorage(connectionString, query);
  await first.available();
  await second.available();
  const attempts = await Promise.all(Array.from({ length: 12 }, (_, index) =>
    (index % 2 ? first : second).limit('192.0.2.1', 'create', 10, 1000)));
  assert.equal(attempts.filter(Boolean).length, 10);
  assert.equal(attempts.filter(result => !result).length, 2);
  assert.equal(await second.limit('192.0.2.1', 'login', 10, 1000), true);
  assert.equal(await second.limit('192.0.2.2', 'create', 10, 1000), true);
  assert.equal(await second.limit('192.0.2.1', 'create', 10, 61000), true);
  assert.equal(await first.limit('192.0.2.1', 'create', 10, 121000), true);
  const entries = (await database.query('SELECT key_hash, count, expires_at FROM lumen_rate_limits')).rows;
  assert.equal(entries.length, 2);
  assert.ok(entries.every(entry => Number(entry.expires_at) > 121000));
  assert.ok(!JSON.stringify(entries).includes('192.0.2.'));
});
