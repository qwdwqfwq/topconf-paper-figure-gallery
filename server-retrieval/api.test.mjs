import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createApi, WorkQueue, BASE} from './server.mjs';
import {RetrievalClient} from './client.mjs';

const fixture = () => {
  const ids = ['a', 'b', 'c'];
  return {
    version: 'test-v1', catalog: {version: 'test-v1', N: 3, ids, figs: ids.map(id => ({id}))},
    byId: new Map(ids.map((id, i) => [id, i])), filterValues: {venue: new Set(['iclr']), year: new Set(['2024']), tier: new Set(['best']), pattern: new Set(['conceptual'])},
    healthy: () => true, search: async input => ({version: 'test-v1', total: 3, items: [{id: 'b', i: 1, score: 88}], input}), similar: async input => ({items: [{id: 'c'}], input})
  };
};
async function app(t, options = {}) {
  const engine = fixture(), server = createApi({engine, ...options});
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  const base = `http://127.0.0.1:${server.address().port}${BASE}`;
  const post = (route, body, extra = {}) => fetch(base + route, {method: 'POST', headers: {'Content-Type': 'application/json', ...extra.headers}, body: typeof body === 'string' ? body : JSON.stringify({version: engine.version, ...body})});
  return {engine, server, base, post};
}
test('client loads only catalog and sends private query in POST body', async t => {
  const {base} = await app(t); const calls = [];
  const client = new RetrievalClient({base, fetchImpl: (url, options) => { calls.push({url, options}); return fetch(url, options); }});
  const catalog = await client.load();
  const result = await client.search({query: '私有论文文本', filters: {venue: 'iclr', year: '2024', tier: 'all'}});
  assert.equal(catalog.N, 3); assert.equal(result.items[0].id, 'b');
  assert.equal(calls.length, 2); assert.ok(calls.every(c => !/model|\.bin|wasm|bm25/.test(c.url)));
  assert.equal(calls[1].options.method, 'POST'); assert.ok(!calls[1].url.includes('私有'));
  assert.deepEqual(result.input.filters, {venue: 'iclr', year: '2024'});
  assert.equal((await client.similar({id: 'a', allowedIds: ['c']})).input.limit, 6);
});
test('rejects stale catalogs and malformed or oversized input before inference', async t => {
  const {post, engine} = await app(t); let calls = 0; engine.search = async () => { calls++; return {}; };
  assert.equal((await post('/search', {version: 'old', query: 'x'})).status, 409);
  for (const invalid of [{query: []}, {query: 'x'.repeat(12001)}, {query: 'x', filters: {venue: 'unknown'}}, {query: 'x', filters: {bad: 'value'}}, {query: 'x', offset: -1}, {query: 'x', limit: 4}]) assert.equal((await post('/search', invalid)).status, 400);
  assert.equal((await post('/similar', {id: '../../secret'})).status, 400);
  assert.equal((await post('/similar', {id: 'a', allowedIds: ['missing']})).status, 400);
  assert.equal((await post('/search', '{broken')).status, 400);
  assert.equal((await post('/search', 'x'.repeat(256 * 1024 + 1))).status, 413);
  assert.equal(calls, 0);
});
test('CORS allows only official sites and never credentials', async t => {
  const {base, post} = await app(t);
  const denied = await post('/search', {query: 'x'}, {headers: {Origin: 'https://other.example'}});
  assert.equal(denied.status, 403);
  const ok = await fetch(base + '/catalog', {headers: {Origin: 'https://topconf-paper-figure-gallery.cn'}});
  assert.equal(ok.headers.get('access-control-allow-origin'), 'https://topconf-paper-figure-gallery.cn');
  assert.equal(ok.headers.get('access-control-allow-credentials'), null);
  assert.equal(ok.headers.get('cache-control'), 'no-store');
});
test('rate limiting returns retry hint, unavailable worker fails closed', async t => {
  const {post, base, engine} = await app(t, {rate: {burst: 1, perSecond: 0}});
  assert.equal((await post('/search', {query: 'x', limit: 3})).status, 200);
  const busy = await post('/search', {query: 'x'}); assert.equal(busy.status, 429); assert.equal(busy.headers.get('retry-after'), '2');
  engine.healthy = () => false; assert.equal((await fetch(base + '/health')).status, 503);
});
test('queue bounds concurrency, rejects overflow, skips cancelled work', async () => {
  const queue = new WorkQueue({maxQueued: 1}); let release, starts = 0;
  const active = queue.run(() => new Promise(resolve => { release = resolve; starts++; }));
  await new Promise(resolve => setImmediate(resolve));
  const abort = new AbortController(), cancelled = queue.run(() => { starts++; }, abort.signal);
  await assert.rejects(queue.run(() => {}), error => error.code === 'busy');
  abort.abort(); await assert.rejects(cancelled, error => error.code === 'cancelled');
  release(); await active; assert.equal(starts, 1); queue.close();
});
test('queue wait timeout never runs expired inference', async () => {
  const queue = new WorkQueue({waitMs: 20}); let release, ran = false;
  const active = queue.run(() => new Promise(resolve => { release = resolve; }));
  const expired = queue.run(() => { ran = true; });
  await assert.rejects(expired, error => error.code === 'queue_timeout');
  release(); await active; await new Promise(resolve => setImmediate(resolve));
  assert.equal(ran, false); queue.close();
});
test('server hides internal failures and client reports index mismatch', async t => {
  const {base, engine, post} = await app(t);
  engine.search = async () => { throw new Error('secret path or query'); };
  const response = await post('/search', {query: 'x', limit: 3});
  assert.equal(response.status, 503); assert.deepEqual(await response.json(), {error: 'unavailable'});
  const client = new RetrievalClient({base}); await client.load(); client.catalog.version = 'stale';
  await assert.rejects(client.search(), error => error.status === 409 && /刷新/.test(error.message));
});
