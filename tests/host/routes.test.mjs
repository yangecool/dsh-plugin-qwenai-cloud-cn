import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { registerRoutes } from '../../lib/host/routes.js';

/** Register routes against a fake web server and return the handler table. */
function setup(llm) {
  const handlers = new Map();
  const webServer = {
    register({ path, handler }) {
      handlers.set(path, handler);
      return () => handlers.delete(path);
    },
  };
  const dispose = registerRoutes({ webServer, llm });
  return { handlers, dispose };
}

/** Minimal request/response pair. */
function invoke(handler, { method = 'GET', url = '/', body, peer = { principal: { kind: 'owner' } } } = {}) {
  const request = {
    method,
    url,
    async *[Symbol.asyncIterator]() {
      if (body !== undefined) yield Buffer.from(JSON.stringify(body));
    },
  };
  const chunks = [];
  const response = {
    status: undefined,
    writeHead(status) { this.status = status; },
    end(chunk) { if (chunk !== undefined) chunks.push(chunk.toString()); },
  };
  return handler(request, response, peer).then(() => ({
    status: response.status,
    body: chunks.length === 0 ? undefined : JSON.parse(chunks.at(-1)),
  }));
}

const llm = {
  profiles: () => new Map([['qwenai-cloud-cn', { visibleModels: ['a'] }]]),
  offeredModels: async () => [{ id: 'a' }, { id: 'b' }],
  refreshOffered: async () => [{ id: 'a' }, { id: 'b' }, { id: 'c' }],
  reviewProbe: async (route, model) => ({ ok: model === 'a', verdict: model === 'a' ? 'deny' : 'allow', latencyMs: 1 }),
};

describe('plugin routes', () => {
  it('returns the offer and the saved subset', async () => {
    const { handlers } = setup(llm);
    const result = await invoke(handlers.get('/qwenai-cloud-cn/api/models'));
    assert.equal(result.status, 200);
    assert.deepEqual(result.body.models.map((model) => model.id), ['a', 'b']);
    assert.deepEqual(result.body.visible, ['a']);
  });

  it('rejects a non-owner peer', async () => {
    const { handlers } = setup(llm);
    const result = await invoke(handlers.get('/qwenai-cloud-cn/api/models'), {
      peer: { principal: { kind: 'viewer' } },
    });
    assert.equal(result.status, 403);
    assert.equal(result.body.error.code, 'forbidden');
  });

  it('refetches the listing when refresh=1', async () => {
    const { handlers } = setup(llm);
    const result = await invoke(handlers.get('/qwenai-cloud-cn/api/models'), { url: '/qwenai-cloud-cn/api/models?refresh=1' });
    assert.deepEqual(result.body.models.map((model) => model.id), ['a', 'b', 'c']);
  });

  it('probes one model', async () => {
    const { handlers } = setup(llm);
    const result = await invoke(handlers.get('/qwenai-cloud-cn/api/review-check'), {
      method: 'POST',
      body: { model: 'a' },
    });
    assert.equal(result.status, 200);
    assert.equal(result.body.ok, true);
  });

  it('rejects a probe without a model', async () => {
    const { handlers } = setup(llm);
    const result = await invoke(handlers.get('/qwenai-cloud-cn/api/review-check'), { method: 'POST', body: {} });
    assert.equal(result.status, 400);
  });

  it('refuses a GET probe', async () => {
    const { handlers } = setup(llm);
    const result = await invoke(handlers.get('/qwenai-cloud-cn/api/review-check'));
    assert.equal(result.status, 405);
  });
});
