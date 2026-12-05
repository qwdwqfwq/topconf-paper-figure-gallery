// Standalone transport prepared for a later, explicitly authorised page connection.
// It never imports Transformers.js, ONNX, WASM, BM25 or embedding files.
export class RetrievalClient {
  constructor({base = '/api/retrieval/v1', timeoutMs = 15000, fetchImpl = globalThis.fetch} = {}) {
    this.base = base.replace(/\/$/, ''); this.timeoutMs = timeoutMs; this.fetch = fetchImpl;
  }
  async request(route, body, signal) {
    const controller = new AbortController();
    const cancel = () => controller.abort(signal?.reason);
    if (signal?.aborted) cancel();
    else signal?.addEventListener('abort', cancel, {once: true});
    const timer = setTimeout(() => controller.abort(new Error('检索服务响应超时，请重试。')), this.timeoutMs);
    try {
      const response = await this.fetch(this.base + route, {
        method: body === undefined ? 'GET' : 'POST',
        headers: body === undefined ? {} : {'Content-Type': 'application/json'},
        body: body === undefined ? undefined : JSON.stringify(body),
        credentials: 'omit', signal: controller.signal
      });
      const value = await response.json();
      if (!response.ok) {
        const error = new Error(response.status === 409 ? '画廊索引已更新，请刷新页面。' : response.status === 429 || response.status === 503 ? '检索服务暂忙，请稍后重试。' : '检索请求失败，请重试。');
        error.status = response.status; error.code = value.error; throw error;
      }
      return value;
    } finally { clearTimeout(timer); signal?.removeEventListener('abort', cancel); }
  }
  async load(signal) {
    const catalog = await this.request('/catalog', undefined, signal);
    if (typeof catalog.version !== 'string' || !Array.isArray(catalog.figs) || !Array.isArray(catalog.ids) || catalog.N !== catalog.ids.length || catalog.N !== catalog.figs.length || !catalog.figs.every((f, i) => f.id === catalog.ids[i])) throw new Error('检索目录格式错误。');
    this.catalog = catalog;
    return catalog;
  }
  search({query = '', filters = {}, offset = 0, limit = this.catalog?.N, signal} = {}) {
    if (!this.catalog) throw new Error('请先加载画廊目录。');
    return this.request('/search', {version: this.catalog.version, query, filters, offset, limit}, signal);
  }
  similar({id, allowedIds, limit = 6, signal} = {}) {
    if (!this.catalog) throw new Error('请先加载画廊目录。');
    return this.request('/similar', {version: this.catalog.version, id, allowedIds, limit}, signal);
  }
}
