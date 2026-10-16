import { createHash, createHmac, randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { neon } from '@neondatabase/serverless';

export const UNAVAILABLE = 'Cross-device saving is unavailable. Connect a Neon PostgreSQL database to this Vercel project and try again.';
export const hashCode = code => createHash('sha256').update(code).digest('hex');
export function generateCode() {
  return 'LUMEN-' + randomBytes(20).toString('hex').toUpperCase().match(/.{5}/g).join('-');
}
export function normalizeCode(value) {
  if (typeof value !== 'string' || value.length > 100) return null;
  const code = value.toUpperCase().replace(/[\s-]/g, '').replace(/^LUMEN/, '');
  return /^[A-F0-9]{40}$/.test(code) ? code : null;
}

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS lumen_accounts (
    code_hash text PRIMARY KEY CHECK (code_hash ~ '^[a-f0-9]{64}$'),
    revision bigint NOT NULL CHECK (revision > 0 AND revision <= 9007199254740991),
    created bigint NOT NULL,
    updated bigint NOT NULL,
    snapshot json NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS lumen_rate_limits (
    key_hash text PRIMARY KEY CHECK (key_hash ~ '^[a-f0-9]{64}$'),
    count integer NOT NULL CHECK (count > 0),
    expires_at bigint NOT NULL
  )`,
  'CREATE INDEX IF NOT EXISTS lumen_rate_limits_expiry ON lumen_rate_limits (expires_at)',
];

function integer(value, minimum = 0) {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < minimum) throw new Error(UNAVAILABLE);
  return number;
}
function record(row) {
  if (!row) return null;
  return {
    revision: integer(row.revision, 1),
    created: integer(row.created),
    updated: integer(row.updated),
    snapshot: structuredClone(row.snapshot),
  };
}

export class NeonAccountStorage {
  // queryImpl is a parameterized SQL boundary used by storage integration tests.
  // Production uses Neon's HTTP driver: no connection pool or TCP socket required.
  constructor(connectionString, queryImpl) {
    try {
      const endpoint = new URL(connectionString);
      if (!['postgres:', 'postgresql:'].includes(endpoint.protocol) || !endpoint.hostname || !endpoint.username || endpoint.pathname.length < 2 || endpoint.hash) throw new Error();
    } catch { throw new Error(UNAVAILABLE); }
    this.rateSecret = connectionString;
    let sql;
    try { sql = queryImpl ? null : neon(connectionString); }
    catch { throw new Error(UNAVAILABLE); }
    this.query = queryImpl || ((text, values) => sql.query(text, values, {
      fetchOptions: { signal: AbortSignal.timeout(8000), cache: 'no-store' },
    }));
    this.schema = null;
  }
  async execute(text, values = []) {
    try {
      const rows = await this.query(text, values);
      if (!Array.isArray(rows)) throw new Error();
      return rows;
    } catch (error) {
      const failure = new Error(UNAVAILABLE);
      // Cold function instances may race to create the same PostgreSQL relation.
      // Retain only these safe SQLSTATEs for idempotent schema retries.
      if (['23505', '42P07'].includes(error.code)) failure.code = error.code;
      throw failure;
    }
  }
  async ensureSchema() {
    // Initialize only on backend requests; the static build needs no credentials.
    // Concurrent requests within a function instance share the same initialization.
    if (!this.schema) {
      this.schema = (async () => {
        for (const statement of SCHEMA) {
          try { await this.execute(statement); }
          catch (error) {
            if (!['23505', '42P07'].includes(error.code)) throw error;
            await this.execute(statement);
          }
        }
      })().catch(error => { this.schema = null; throw error; });
    }
    await this.schema;
  }
  async available() {
    await this.ensureSchema();
    await this.execute('SELECT 1 AS available');
    return true;
  }
  async get(digest) {
    await this.ensureSchema();
    const rows = await this.execute('SELECT revision, created, updated, snapshot FROM lumen_accounts WHERE code_hash = $1', [digest]);
    return record(rows[0]);
  }
  async create(digest, record) {
    await this.ensureSchema();
    const rows = await this.execute(`INSERT INTO lumen_accounts (code_hash, revision, created, updated, snapshot)
      VALUES ($1, $2, $3, $4, $5::json)
      ON CONFLICT (code_hash) DO NOTHING RETURNING revision`,
    [digest, record.revision, record.created, record.updated, JSON.stringify(record.snapshot)]);
    return rows.length === 1;
  }
  async save(digest, snapshot, revision, updated) {
    await this.ensureSchema();
    // Compare and increment in one SQL statement so older devices cannot overwrite
    // a newer save, even when separate serverless instances handle both requests.
    const rows = await this.execute(`UPDATE lumen_accounts
      SET snapshot = $2::json, revision = revision + 1, updated = $4
      WHERE code_hash = $1 AND revision = $3 RETURNING revision`,
    [digest, JSON.stringify(snapshot), revision, updated]);
    if (rows.length) return { revision: integer(rows[0].revision, 1) };
    const previous = await this.get(digest);
    return previous ? { conflict: previous } : { missing: true };
  }
  async limit(ip, action, limit, now) {
    await this.ensureSchema();
    const minute = Math.floor(now / 60000);
    // Only short-lived keyed hashes reach the database; raw IPs never do.
    const digest = createHmac('sha256', this.rateSecret).update(`${action}:${minute}:${ip}`).digest('hex');
    const rows = await this.execute(`WITH cleanup AS (
      DELETE FROM lumen_rate_limits WHERE expires_at <= $3
    )
    INSERT INTO lumen_rate_limits (key_hash, count, expires_at) VALUES ($1, 1, $2)
    ON CONFLICT (key_hash) DO UPDATE SET count = lumen_rate_limits.count + 1
    RETURNING count`, [digest, (minute + 2) * 60000, now]);
    return integer(rows[0]?.count, 1) <= limit;
  }
}

// The local server is one process. Queue each file's writes so parallel browser
// requests still use the same compare-and-swap behavior as the production store.
const queues = new Map();
const limits = new Map();
export class FileAccountStorage {
  constructor(file = path.resolve('.local/accounts.json')) { this.file = path.resolve(file); }
  async available() { await this.read(); return true; }
  async read() {
    try {
      const data = JSON.parse(await readFile(this.file, 'utf8'));
      if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Invalid local account store');
      return data;
    } catch (error) { if (error.code === 'ENOENT') return {}; throw error; }
  }
  async transaction(action) {
    const previous = queues.get(this.file) || Promise.resolve();
    const current = previous.catch(() => {}).then(async () => {
      const data = await this.read();
      const result = action(data);
      if (result.write) {
        await mkdir(path.dirname(this.file), { recursive: true, mode: 0o700 });
        const temporary = this.file + '.' + randomBytes(8).toString('hex') + '.tmp';
        await writeFile(temporary, JSON.stringify(data), { mode: 0o600 });
        await rename(temporary, this.file);
      }
      return result.value;
    });
    queues.set(this.file, current);
    try { return await current; }
    finally { if (queues.get(this.file) === current) queues.delete(this.file); }
  }
  async get(digest) { await (queues.get(this.file) || Promise.resolve()).catch(() => {}); return (await this.read())[digest] || null; }
  async create(digest, record) {
    return this.transaction(data => {
      if (Object.hasOwn(data, digest)) return { value: false };
      data[digest] = record;
      return { write: true, value: true };
    });
  }
  async save(digest, snapshot, revision, updated) {
    return this.transaction(data => {
      const previous = data[digest];
      if (!previous) return { value: { missing: true } };
      if (previous.revision !== revision) return { value: { conflict: previous } };
      data[digest] = { ...previous, snapshot, revision: revision + 1, updated };
      return { write: true, value: { revision: revision + 1 } };
    });
  }
  async limit(ip, action, limit, now) {
    const minute = Math.floor(now / 60000);
    for (const [key, value] of limits) if (value.minute < minute) limits.delete(key);
    const key = this.file + ':' + action + ':' + hashCode(ip);
    const entry = limits.get(key) || { minute, count: 0 };
    entry.count++;
    limits.set(key, entry);
    return entry.count <= limit;
  }
}

export function createAccountStorage(env = process.env, queryImpl) {
  const url = env.DATABASE_URL || env.POSTGRES_URL;
  if (url) return new NeonAccountStorage(url, queryImpl);
  if (env.VERCEL || env.NODE_ENV === 'production') throw new Error(UNAVAILABLE);
  return new FileAccountStorage();
}
