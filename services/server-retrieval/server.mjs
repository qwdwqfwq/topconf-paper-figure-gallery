import http from 'node:http';
import {performance} from 'node:perf_hooks';
import {fileURLToPath} from 'node:url';
import {createEngine} from './engine.mjs';

export const BASE = '/api/retrieval/v1';
const ORIGINS = new Set(['https://topconf-paper-figure-gallery.cn', 'https://qwdwqfwq.github.io']);
const MAX_BODY = 256 * 1024;
class ApiError extends Error {
  constructor(status, code) { super(code); this.status = status; this.code = code; }
}

// One inference at a time; cancelled or expired queued requests never start work.
export class WorkQueue {
  constructor({maxQueued = 16, waitMs = 5000} = {}) {
    this.maxQueued = maxQueued; this.waitMs = waitMs; this.running = false; this.jobs = []; this.closed = false;
  }
  run(fn, signal) {
    if (this.closed) return Promise.reject(new ApiError(503, 'unavailable'));
    if (signal?.aborted) return Promise.reject(new ApiError(499, 'cancelled'));
    if (this.running && this.jobs.length >= this.maxQueued) return Promise.reject(new ApiError(503, 'busy'));
    return new Promise((resolve, reject) => {
      const job = {fn, resolve, reject, signal};
      job.cancel = () => {
        const index = this.jobs.indexOf(job);
        if (index < 0) return;
        this.jobs.splice(index, 1); this.clean(job); reject(new ApiError(499, 'cancelled'));
      };
      job.timer = setTimeout(() => {
        const index = this.jobs.indexOf(job);
        if (index < 0) return;
        this.jobs.splice(index, 1); this.clean(job); reject(new ApiError(503, 'queue_timeout'));
      }, this.waitMs);
      signal?.addEventListener('abort', job.cancel, {once: true});
      this.jobs.push(job); this.next();
    });
  }
  clean(job) { clearTimeout(job.timer); job.signal?.removeEventListener('abort', job.cancel); }
  next() {
    if (this.running || !this.jobs.length) return;
    const job = this.jobs.shift(); this.clean(job); this.running = true;
    Promise.resolve().then(job.fn).then(job.resolve, job.reject).finally(() => { this.running = false; this.next(); });
  }
  close() {
    this.closed = true;
    for (const job of this.jobs.splice(0)) { this.clean(job); job.reject(new ApiError(503, 'unavailable')); }
  }
}

function object(value) { return value !== null && typeof value === 'object' && !Array.isArray(value); }
function integer(value, fallback, min, max) {
  if (value === undefined) return fallback;
  if (!Number.isInteger(value) || value < min || value > max) throw new ApiError(400, 'invalid_pagination');
  return value;
}
async function bodyJson(req) {
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || '')) throw new ApiError(415, 'json_required');
  if (Number(req.headers['content-length']) > MAX_BODY) throw new ApiError(413, 'body_too_large');
  let length = 0; const chunks = [];
  for await (const chunk of req) {
    length += chunk.length;
    if (length > MAX_BODY) throw new ApiError(413, 'body_too_large');
    chunks.push(chunk);
  }
  let body;
  try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new ApiError(400, 'invalid_json'); }
  if (!object(body)) throw new ApiError(400, 'invalid_body');
  return body;
}
export function validateSearch(body, engine) {
  if (typeof body.query !== 'string' || body.query.length > 12000 || body.query.includes('\0')) throw new ApiError(400, 'invalid_query');
  const filters = body.filters ?? {};
  if (!object(filters)) throw new ApiError(400, 'invalid_filters');
  const clean = {};
  for (const [key, value] of Object.entries(filters)) {
    if (!Object.hasOwn(engine.filterValues, key) || typeof value !== 'string') throw new ApiError(400, 'invalid_filters');
    if (value === '' || value === 'all') continue;
    if (!engine.filterValues[key].has(value)) throw new ApiError(400, 'invalid_filters');
    clean[key] = value;
  }
  return {query: body.query.trim(), filters: clean, offset: integer(body.offset, 0, 0, engine.catalog.N), limit: integer(body.limit, 60, 1, engine.catalog.N)};
}
export function validateSimilar(body, engine) {
  if (typeof body.id !== 'string' || !engine.byId.has(body.id)) throw new ApiError(400, 'invalid_id');
  if (body.allowedIds !== undefined && (!Array.isArray(body.allowedIds) || body.allowedIds.length > engine.catalog.N || !body.allowedIds.every(id => typeof id === 'string' && engine.byId.has(id)))) throw new ApiError(400, 'invalid_ids');
  return {id: body.id, allowedIds: body.allowedIds, limit: integer(body.limit, 6, 1, 24)};
}

export function createApi({engine, queue = new WorkQueue(), rate = {burst: 20, perSecond: 2}, allowedOrigins = ORIGINS} = {}) {
  const buckets = new Map();
  const consume = address => {
    const now = performance.now(), old = buckets.get(address) || {tokens: rate.burst, at: now};
    old.tokens = Math.min(rate.burst, old.tokens + (now - old.at) * rate.perSecond / 1000); old.at = now;
    if (old.tokens < 1) { buckets.set(address, old); return false; }
    old.tokens--; buckets.delete(address); buckets.set(address, old);
    while (buckets.size > 4096) buckets.delete(buckets.keys().next().value);
    return true;
  };
  const server = http.createServer(async (req, res) => {
    const started = performance.now();
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const send = (status, value) => {
      if (res.destroyed || res.writableEnded) return;
      res.statusCode = status;
      res.setHeader('Server-Timing', `retrieval;dur=${(performance.now() - started).toFixed(1)}`);
      if (status === 429 || status === 503) res.setHeader('Retry-After', '2');
      res.end(JSON.stringify(value));
    };
    const abort = new AbortController();
    res.on('close', () => { if (!res.writableFinished) abort.abort(); });
    try {
      const origin = req.headers.origin;
      if (origin) {
        if (!allowedOrigins.has(origin)) throw new ApiError(403, 'origin_denied');
        res.setHeader('Access-Control-Allow-Origin', origin); res.setHeader('Vary', 'Origin');
      }
      // Ignore URL query strings: submitted paper text belongs in a POST body.
      const route = req.url?.split('?')[0];
      if (![`${BASE}/health`, `${BASE}/catalog`, `${BASE}/search`, `${BASE}/similar`].includes(route)) throw new ApiError(404, 'not_found');
      if (req.method === 'OPTIONS') {
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
        send(204, null); return;
      }
      if (!engine.healthy()) throw new ApiError(503, 'unavailable');
      if (req.method === 'GET' && route === `${BASE}/health`) { send(200, {ready: true, version: engine.version, rows: engine.catalog.N}); return; }
      if (req.method === 'GET' && route === `${BASE}/catalog`) { send(200, engine.catalog); return; }
      if (req.method !== 'POST' || ![`${BASE}/search`, `${BASE}/similar`].includes(route)) throw new ApiError(405, 'method_not_allowed');
      // Only the loopback reverse proxy may supply this header; the listener is never public.
      const address = String(req.headers['x-gallery-client-ip'] || req.socket.remoteAddress);
      if (address.length > 128 || !consume(address)) throw new ApiError(429, 'rate_limited');
      const body = await bodyJson(req);
      if (body.version !== engine.version) throw new ApiError(409, 'catalog_changed');
      const similar = route.endsWith('/similar');
      const input = similar ? validateSimilar(body, engine) : validateSearch(body, engine);
      const result = await queue.run(() => similar ? engine.similar(input) : engine.search(input), abort.signal);
      send(200, result);
    } catch (error) {
      send(error instanceof ApiError ? error.status : 503, {error: error instanceof ApiError ? error.code : 'unavailable'});
    }
  });
  server.requestTimeout = 10000; server.headersTimeout = 10000; server.keepAliveTimeout = 5000; server.maxConnections = 64;
  server.on('close', () => queue.close());
  return server;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  let server, stopping = false;
  const stop = failed => {
    if (stopping) return;
    stopping = true;
    server?.close(); server?.closeIdleConnections();
    if (failed) { process.exitCode = 1; setTimeout(() => process.exit(1), 1000).unref(); }
  };
  const engine = await createEngine({root: process.env.GALLERY_ASSET_ROOT, lockFile: process.env.GALLERY_ASSET_LOCK, python: process.env.GALLERY_PYTHON || 'python3', onFailure: () => stop(true)});
  server = createApi({engine});
  server.listen(Number(process.env.PORT || 8092), '127.0.0.1', () => console.log(JSON.stringify({event: 'ready', version: engine.version, rows: engine.catalog.N})));
  for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => { stop(false); engine.close(); });
}
