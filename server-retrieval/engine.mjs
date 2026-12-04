import fs from 'node:fs';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import {fileURLToPath, pathToFileURL} from 'node:url';
import path from 'node:path';
import readline from 'node:readline';
import {performance} from 'node:perf_hooks';

export const ASSET_FILES = ['retrieval.mjs', 'data/figures.json', 'data/ids.json', 'data/bm25.json', 'data/image_emb.bin', 'data/text_emb.bin', 'models/clip-vit-base-patch32/tokenizer.json', 'models/clip-vit-base-patch32/onnx/text_model_quantized.onnx'];
export async function sha256(file) {
  const hash = createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}
export async function verifyAssets(root, lock) {
  for (const name of ASSET_FILES) {
    if (!/^[a-f0-9]{64}$/.test(lock.files?.[name] || '') || await sha256(path.join(root, name)) !== lock.files[name]) {
      throw new Error(`Asset verification failed: ${name}`);
    }
  }
}

export class ClipWorker {
  constructor({root, rows, python = 'python3', env = {}, startupTimeout = 30000, jobTimeout = 8000, onFailure = () => {}}) {
    this.rows = rows; this.sequence = 0; this.pending = null; this.stopped = false; this.jobTimeout = jobTimeout;
    this.child = spawn(python, ['-u', fileURLToPath(new URL('./clip-worker.py', import.meta.url)), root, String(rows)], {env: {...process.env, ...env}, stdio: ['pipe', 'pipe', 'pipe']});
    this.ready = new Promise((resolve, reject) => {
      this.resolveReady = resolve; this.rejectReady = reject;
      this.startupTimer = setTimeout(() => this.fail(new Error('CLIP startup timeout')), startupTimeout);
    });
    this.onFailure = onFailure;
    // No raw query or worker stderr is logged by the service.
    this.child.stderr.on('data', () => {});
    const lines = readline.createInterface({input: this.child.stdout});
    lines.on('line', line => {
      try {
        if (line.length > 1024 * 1024) throw new Error('Oversized CLIP response');
        const message = JSON.parse(line);
        if (message.ready === true && !this.started && message.rows === rows) {
          clearTimeout(this.startupTimer); this.started = true; this.resolveReady(); return;
        }
        const pending = this.pending;
        if (!pending || message.id !== pending.id || !message.result) throw new Error('Invalid CLIP response');
        for (const scores of Object.values(message.result)) {
          if (!Array.isArray(scores) || scores.length !== rows || !scores.every(Number.isFinite)) throw new Error('Invalid CLIP scores');
        }
        if (!message.result.images || (pending.action === 'query' && !message.result.texts)) throw new Error('Missing CLIP scores');
        clearTimeout(pending.timer); this.pending = null;
        pending.resolve({...message.result, inferenceMs: message.inferenceMs});
      } catch (error) { this.fail(error); }
    });
    this.child.stdin.on('error', () => this.fail(new Error('CLIP IPC unavailable')));
    this.child.on('error', () => this.fail(new Error('CLIP worker unavailable')));
    this.child.on('exit', () => { if (!this.stopped) this.fail(new Error('CLIP worker exited')); });
  }
  fail(error) {
    if (this.stopped) return;
    this.stopped = true; clearTimeout(this.startupTimer); this.rejectReady(error);
    if (this.pending) { clearTimeout(this.pending.timer); this.pending.reject(error); this.pending = null; }
    this.child.kill(); this.onFailure();
  }
  async request(action, args) {
    await this.ready;
    if (this.stopped || this.pending) throw new Error('CLIP unavailable or overlapping work');
    const id = ++this.sequence;
    return new Promise((resolve, reject) => {
      this.pending = {id, action, resolve, reject, timer: setTimeout(() => this.fail(new Error('CLIP inference timeout')), this.jobTimeout)};
      this.child.stdin.write(JSON.stringify({id, action, ...args}) + '\n');
    });
  }
  close() {
    this.fail(new Error('CLIP stopped'));
  }
}

const VENUE_RANK = {iclr: 0, icml: 1, neurips: 2, cvpr: 3, acl: 4, aaai: 5};
function matchTier(f, tier) {
  if (tier === 'best') return f.award === 'best' || f.award === 'honorable';
  if (tier === 'oral') return f.tier === 'oral' || !!f.award;
  if (tier === 'spotlight') return f.tier === 'spotlight' || f.tier === 'oral' || !!f.award;
  return true;
}
export async function createEngine({root, lockFile, python, workerEnv, onFailure}) {
  root = await fs.promises.realpath(root);
  const lockText = await readFile(lockFile, 'utf8');
  const lock = JSON.parse(lockText);
  await verifyAssets(root, lock);
  const version = createHash('sha256').update(JSON.stringify(ASSET_FILES.map(name => [name, lock.files[name]]))).digest('hex').slice(0, 20);
  const {buildIndex, prepareQuery, rank} = await import(pathToFileURL(path.join(root, 'retrieval.mjs')).href);
  const read = async name => JSON.parse(await readFile(path.join(root, 'data', name), 'utf8'));
  const [figs, ids, bm] = await Promise.all([read('figures.json'), read('ids.json'), read('bm25.json')]);
  const data = {figs, ids, bm, IE: null, TE: null};
  const index = buildIndex(data), byId = new Map(ids.map((id, i) => [id, i]));
  const filterValues = Object.fromEntries(['venue', 'year', 'pattern'].map(key => [key, new Set(figs.map(f => String(f[key])))]));
  filterValues.tier = new Set(['best', 'oral', 'spotlight']);
  const worker = new ClipWorker({root, rows: ids.length, python, env: workerEnv, onFailure});
  await worker.ready;
  const catalog = {version, N: ids.length, ids, figs};
  return {
    version, catalog, filterValues, byId,
    healthy: () => !worker.stopped,
    close: () => worker.close(),
    async search({query, filters, offset, limit}) {
      const started = performance.now();
      const candidates = figs.map((_, i) => i).filter(i => {
        const f = figs[i];
        return (!filters.venue || f.venue === filters.venue) && (!filters.year || String(f.year) === filters.year) && (!filters.pattern || f.pattern === filters.pattern) && matchTier(f, filters.tier);
      });
      let scored, inferenceMs = 0;
      if (query && candidates.length) {
        const prepared = prepareQuery(query, index.idf);
        const scores = await worker.request('query', {text: prepared.clipText});
        inferenceMs = scores.inferenceMs;
        scored = rank(index, prepared, candidates, scores.images, scores.texts);
      } else {
        scored = candidates.map(i => ({i, score: null, reason: ''})).sort((a, b) => {
          const x = figs[a.i], y = figs[b.i];
          return (VENUE_RANK[x.venue] ?? 9) - (VENUE_RANK[y.venue] ?? 9) || (+x.year || 0) - (+y.year || 0) || x.id.localeCompare(y.id);
        });
      }
      return {version, total: scored.length, offset, items: scored.slice(offset, offset + limit).map(r => ({id: ids[r.i], i: r.i, score: query ? r.score : null, reason: r.reason || ''})), inferenceMs, computeMs: +(performance.now() - started).toFixed(3)};
    },
    async similar({id, allowedIds, limit}) {
      const row = byId.get(id);
      const scores = await worker.request('similar', {row});
      const allowed = allowedIds ? new Set(allowedIds) : null;
      const items = scores.images.map((score, i) => ({id: ids[i], i, score})).filter(x => x.i !== row && (!allowed || allowed.has(x.id))).sort((a, b) => b.score - a.score || a.i - b.i).slice(0, limit);
      return {version, items};
    }
  };
}
