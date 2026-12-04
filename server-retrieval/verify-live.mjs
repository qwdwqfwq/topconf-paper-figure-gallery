// Run on the Tencent host against the isolated loopback listener.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {performance} from 'node:perf_hooks';
import {RetrievalClient} from './client.mjs';
const [base, root, previousBenchmark] = process.argv.slice(2);
if (!base || !root || !previousBenchmark) throw new Error('Usage: node verify-live.mjs API_BASE IMMUTABLE_FORGE_ROOT PREVIOUS_BENCHMARK_JSON');
const client = new RetrievalClient({base});
let requestNo = 0;
const post = async (route, body) => {
  const started = performance.now();
  const response = await fetch(base + route, {method: 'POST', headers: {'Content-Type': 'application/json', 'X-Gallery-Client-IP': `test-${++requestNo}`}, body: JSON.stringify({version: client.catalog.version, ...body})});
  return {status: response.status, ms: +(performance.now() - started).toFixed(3), value: await response.json()};
};
const stats = values => { const a = [...values].sort((a, b) => a - b); return {median: a[Math.floor(a.length / 2)], p95: a[Math.ceil(a.length * .95) - 1], max: a.at(-1)}; };
const report = {scope: 'real loopback HTTP, CLIP inference and production ranking; excludes public network, page rendering and images'};
const started = performance.now(); const catalog = await client.load();
report.catalogMs = +(performance.now() - started).toFixed(3); report.catalogBytes = Buffer.byteLength(JSON.stringify(catalog)); report.version = catalog.version; report.rows = catalog.N;
const previous = JSON.parse(await fs.readFile(previousBenchmark, 'utf8'));
report.parity = [];
for (const sample of previous.samples) {
  const result = await post('/search', {query: sample.raw, limit: 20});
  assert.equal(result.status, 200);
  assert.deepEqual(result.value.items.slice(0, sample.top.length).map(x => x.id), sample.top.map(x => x.id));
  for (let i = 0; i < sample.top.length; i++) assert.ok(Math.abs(result.value.items[i].score - sample.top[i].score) <= .1);
  report.parity.push({query: sample.raw, topIds: result.value.items.slice(0, 3).map(x => x.id), httpMs: result.ms});
}
const venueRank = {iclr: 0, icml: 1, neurips: 2, cvpr: 3, acl: 4, aaai: 5};
const expectedBrowse = [...catalog.figs].sort((a, b) => (venueRank[a.venue] ?? 9) - (venueRank[b.venue] ?? 9) || a.year - b.year || String(a.id).localeCompare(String(b.id))).map(x => x.id);
const browse = await post('/search', {query: '', limit: catalog.N});
assert.deepEqual(browse.value.items.map(x => x.id), expectedBrowse);
report.browseOrder = 'all IDs match production order';
const filtered = await post('/search', {query: '', filters: {venue: 'iclr', tier: 'oral', year: '2024'}, limit: catalog.N});
const expectedFiltered = catalog.figs.filter(f => f.venue === 'iclr' && f.year === 2024 && (f.tier === 'oral' || f.award)).map(f => f.id).sort((a, b) => a.localeCompare(b));
assert.deepEqual(filtered.value.items.map(x => x.id), expectedFiltered); report.filteredRows = filtered.value.total;
const bin = await fs.readFile(path.join(root, 'data/image_emb.bin'));
const embeddings = new Float32Array(bin.buffer, bin.byteOffset, bin.length / 4), dim = 512;
for (const row of [0, 500, catalog.N - 1]) {
  const allowedIds = row === 500 ? expectedBrowse.slice(0, 300) : undefined;
  const allowed = allowedIds && new Set(allowedIds);
  const expected = catalog.ids.map((id, i) => {
    let score = 0; for (let j = 0; j < dim; j++) score += embeddings[row * dim + j] * embeddings[i * dim + j];
    return {id, i, score};
  }).filter(x => x.i !== row && (!allowed || allowed.has(x.id))).sort((a, b) => b.score - a.score || a.i - b.i).slice(0, 6);
  const result = await post('/similar', {id: catalog.ids[row], allowedIds, limit: 6});
  assert.equal(result.status, 200); assert.deepEqual(result.value.items.map(x => x.id), expected.map(x => x.id));
}
report.similarParity = '3 cases, top 6 IDs match original JS dot products, including filtered candidates';
const samples = [];
for (let i = 0; i < 30; i++) {
  const result = await post('/search', {query: previous.samples[i % previous.samples.length].raw, limit: 60});
  assert.equal(result.status, 200); samples.push(result.ms);
}
report.sequential = {requests: samples.length, httpMs: stats(samples)};
const burstStart = performance.now();
const burst = await Promise.all(Array.from({length: 16}, (_, i) => post('/search', {query: previous.samples[i % previous.samples.length].raw, limit: 60})));
assert.ok(burst.every(x => x.status === 200));
report.burst16 = {statuses: {200: 16}, elapsedMs: +(performance.now() - burstStart).toFixed(3), httpMs: stats(burst.map(x => x.ms))};
const overload = await Promise.all(Array.from({length: 48}, (_, i) => post('/search', {query: previous.samples[i % previous.samples.length].raw, limit: 60})));
assert.ok(overload.every(x => [200, 503].includes(x.status)));
assert.ok(overload.some(x => x.status === 503 && x.value.error === 'busy'));
const health = await fetch(base + '/health'); assert.equal(health.status, 200);
report.overload48 = {statuses: overload.reduce((m, x) => (m[x.status] = (m[x.status] || 0) + 1, m), {}), survived: true};
console.log(JSON.stringify(report, null, 2));
