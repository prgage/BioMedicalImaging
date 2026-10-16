import { MAX_BODY_BYTES, normalizeSnapshot } from '../server/account-schema.mjs';
import { createAccountStorage, generateCode, hashCode, normalizeCode, UNAVAILABLE } from '../server/account-storage.mjs';

const INVALID_CODE = 'Access code not recognized. Check the code and try again.';
class RequestError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
function header(req, name) { const value = req.headers[name]; return Array.isArray(value) ? value[0] : value; }
function sameOrigin(req) {
  if (header(req, 'sec-fetch-site') === 'cross-site') return false;
  const origin = header(req, 'origin');
  if (!origin) return true; // Non-browser API clients do not send an Origin header.
  try {
    const parsed = new URL(origin);
    const protocol = header(req, 'x-forwarded-proto')?.split(',')[0].trim() || (req.socket?.encrypted ? 'https' : 'http');
    return parsed.origin === `${protocol}://${header(req, 'host')}`;
  } catch { return false; }
}
async function readBody(req) {
  if (!/^application\/json(?:\s*;|$)/i.test(header(req, 'content-type') || '')) throw new RequestError(415, 'Send account requests as JSON.');
  if (Number(header(req, 'content-length')) > MAX_BODY_BYTES) throw new RequestError(413, 'Progress data is too large to save.');
  let raw;
  // Vercel exposes body as a lazy JSON getter, which itself may throw.
  try { raw = req.body; }
  catch { throw new RequestError(400, 'The account request could not be read.'); }
  if (raw === undefined) {
    const chunks = []; let length = 0;
    for await (const chunk of req) {
      length += Buffer.byteLength(chunk);
      if (length > MAX_BODY_BYTES) throw new RequestError(413, 'Progress data is too large to save.');
      chunks.push(Buffer.from(chunk));
    }
    raw = Buffer.concat(chunks).toString('utf8');
  }
  if (Buffer.isBuffer(raw)) raw = raw.toString('utf8');
  try {
    if (Buffer.byteLength(typeof raw === 'string' ? raw : JSON.stringify(raw)) > MAX_BODY_BYTES) throw new RequestError(413, 'Progress data is too large to save.');
    const body = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error();
    return body;
  } catch (error) { if (error.status) throw error; throw new RequestError(400, 'The account request could not be read.'); }
}
function bearer(req) {
  const value = header(req, 'authorization') || '';
  const match = /^Bearer\s+(.+)$/i.exec(value);
  return match && normalizeCode(match[1]);
}
function snapshot(value) {
  try { return normalizeSnapshot(value); }
  catch { throw new RequestError(400, 'Invalid progress data. Refresh the page and try again.'); }
}
function accountResult(record) {
  if (!record || !Number.isSafeInteger(record.revision) || record.revision < 1) throw new Error(UNAVAILABLE);
  return { snapshot: normalizeSnapshot(record.snapshot), revision: record.revision };
}

export function createAccountHandler({ env = process.env, store, queryImpl, now = Date.now } = {}) {
  let configured = store, configurationError = false;
  try { configured ||= createAccountStorage(env, queryImpl); } catch { configurationError = true; }
  return async function handler(req, res) {
    const send = (status, body) => {
      res.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store, private',
        'CDN-Cache-Control': 'no-store', 'Vercel-CDN-Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', Vary: 'Authorization, Origin',
        ...(status === 429 ? { 'Retry-After': '60' } : {}),
        ...(status === 405 ? { Allow: 'GET, POST, PUT' } : {}),
      });
      res.end(JSON.stringify(body));
    };
    try {
      if (!['GET', 'POST', 'PUT'].includes(req.method)) return send(405, { error: 'Method not allowed.' });
      if (req.method !== 'GET' && !sameOrigin(req)) throw new RequestError(403, 'Open this website directly to sign in or save progress.');
      if (req.method === 'GET' && !header(req, 'authorization')) {
        let available = false;
        if (!configurationError) { try { available = await configured.available(); } catch { /* Report unavailable without exposing service credentials. */ } }
        return send(200, { available, ...(!available ? { error: UNAVAILABLE } : {}) });
      }
      if (configurationError) throw new RequestError(503, UNAVAILABLE);
      const ip = env.VERCEL ? (header(req, 'x-forwarded-for') || 'unknown').split(',')[0].trim() : req.socket?.remoteAddress || 'local';
      const body = req.method === 'GET' ? null : await readBody(req);
      const action = req.method === 'POST' ? body.action : req.method === 'PUT' ? 'save' : 'restore';
      if (req.method === 'POST' && !['create', 'login'].includes(action)) throw new RequestError(400, 'Choose a valid account action.');
      const limit = { create: 10, login: 30, save: 240, restore: 60 }[action];
      if (!await configured.limit(ip, action, limit, now())) throw new RequestError(429, 'Too many attempts. Wait a minute and try again.');
      if (action === 'create') {
        const initial = snapshot(body.snapshot);
        for (let attempt = 0; attempt < 3; attempt++) {
          const code = generateCode();
          const record = { revision: 1, snapshot: initial, created: now(), updated: now() };
          if (await configured.create(hashCode(normalizeCode(code)), record)) return send(201, { code, ...accountResult(record) });
        }
        throw new Error(UNAVAILABLE);
      }
      const code = action === 'login' ? normalizeCode(body.code) : bearer(req);
      if (!code) throw new RequestError(401, INVALID_CODE);
      const digest = hashCode(code);
      if (action === 'save') {
        if (!Number.isSafeInteger(body.revision) || body.revision < 1 || body.revision >= Number.MAX_SAFE_INTEGER) throw new RequestError(400, 'A valid progress revision is required.');
        const result = await configured.save(digest, snapshot(body.snapshot), body.revision, now());
        if (result.missing) throw new RequestError(401, INVALID_CODE);
        if (result.conflict) return send(409, { error: 'Progress changed on another device.', ...accountResult(result.conflict) });
        return send(200, { revision: result.revision });
      }
      const record = await configured.get(digest);
      if (!record) throw new RequestError(401, INVALID_CODE);
      return send(200, accountResult(record));
    } catch (error) { return send(error.status || 503, { error: error.status ? error.message : UNAVAILABLE }); }
  };
}

export default createAccountHandler();
