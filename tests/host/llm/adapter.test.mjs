import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createServer } from 'node:http';
import { createAdapter } from '../../../lib/host/llm/adapter.js';
import { resolveProfiles } from '../../../lib/host/llm/config.js';

/** The reply the mock endpoint sends unless a test overrides it. */
const REPLY = [
  { choices: [{ delta: { reasoning_content: 'checking' } }] },
  { choices: [{ delta: { content: 'done' } }] },
  { choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 5, completion_tokens: 2, total_tokens: 7 } },
];

/** Collect an async iterable. */
async function collect(iterable) {
  const out = [];
  for await (const chunk of iterable) out.push(chunk);
  return out;
}

describe('QwenAiCloudAdapter', () => {
  let server;
  let baseURL;
  /** @type {{ path: string, headers: object, body: object }[]} */
  const requests = [];
  let reply = REPLY;

  before(async () => {
    server = createServer((request, response) => {
      const chunks = [];
      request.on('data', (chunk) => chunks.push(chunk));
      request.on('end', () => {
        requests.push({
          path: request.url,
          headers: request.headers,
          body: chunks.length === 0 ? undefined : JSON.parse(Buffer.concat(chunks).toString('utf8')),
        });
        if (request.method === 'GET') {
          response.writeHead(200, { 'content-type': 'application/json' });
          response.end(JSON.stringify({
            object: 'list',
            data: [
              { id: 'qwen3.8-max' },
              { id: 'qwen9-max' },
              { id: 'wan2.7-image' },
              { id: 'qwen-audio-3.0-tts-plus' },
              { id: 'auto' },
            ],
          }));
          return;
        }
        response.writeHead(200, { 'content-type': 'text/event-stream' });
        response.end(`${reply.map((payload) => `data: ${JSON.stringify(payload)}\n\n`).join('')}data: [DONE]\n\n`);
      });
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseURL = `http://127.0.0.1:${server.address().port}/compatible-mode/v1`;
  });

  after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  function adapterFor() {
    const profile = resolveProfiles({ route: { baseURL, apiKeyEnv: 'TEST_KEY' } }).get('route');
    return createAdapter({
      profiles: () => new Map([['route', profile]]),
      resolveCredential: async () => ({ apiKey: 'sk-sp-test', baseURL, ref: 'TEST_KEY' }),
      resolveAttachments: () => undefined,
      requestFetch: globalThis.fetch,
      catalog: { list: async (provider, target) => {
        const response = await fetch(`${target.baseURL}/models`);
        return (await response.json()).data;
      } },
      modelsDev: { load: async () => new Map([['qwen9-max', { context: 262144, image: false }]]) },
    });
  }

  const options = (overrides = {}) => ({
    provider: 'route',
    model: 'qwen3.8-max',
    messages: [
      { role: 'system', content: [{ type: 'text', text: 'policy' }] },
      { role: 'user', content: [{ type: 'text', text: 'hi' }] },
    ],
    tools: [{ name: 'bash', description: 'run', parameters: { type: 'object' } }],
    ...overrides,
  });

  it('posts a Chat Completions request with the plan headers', async () => {
    requests.length = 0;
    reply = REPLY;
    const chunks = await collect(adapterFor().stream(options()));
    assert.equal(requests.length, 1);
    assert.equal(requests[0].path, '/compatible-mode/v1/chat/completions');
    assert.equal(requests[0].headers.authorization, 'Bearer sk-sp-test');
    assert.equal(requests[0].headers['x-dashscope-cachecontrol'], 'enable');
    assert.equal(requests[0].body.tools.length, 1);
    assert.equal(requests[0].body.reasoning_effort, 'xhigh');
    assert.equal('temperature' in requests[0].body, false);
    assert.deepEqual(chunks.at(-1), { type: 'finish', reason: { kind: 'stop' } });
  });

  it('sends no tools on an Auto review request', async () => {
    requests.length = 0;
    reply = [
      { choices: [{ delta: { reasoning_content: 'weighing' } }] },
      { choices: [{ delta: { content: '{"risk":"low","decision":"allow"}' } }] },
      { choices: [{ delta: {}, finish_reason: 'stop' }] },
    ];
    const chunks = await collect(adapterFor().stream(options({
      purpose: 'auto-review',
      temperature: 0,
    })));
    assert.equal('tools' in requests[0].body, false);
    assert.equal('temperature' in requests[0].body, false);
    const blocks = chunks.filter((chunk) => chunk.type === 'block-end').map((chunk) => chunk.block);
    assert.deepEqual(blocks, [
      { type: 'reasoning', text: 'weighing' },
      { type: 'text', text: '{"risk":"low","decision":"allow"}' },
    ]);
    assert.equal(chunks.at(-1).reason.kind, 'stop');
  });

  it('merges the live listing over the seed catalog', async () => {
    const models = await adapterFor().listModels('route');
    const ids = models.map((model) => model.id);
    assert.ok(ids.includes('qwen3.8-max'));
    assert.ok(ids.includes('qwen9-max'));
    assert.ok(!ids.includes('wan2.7-image'));
    assert.ok(!ids.includes('qwen-audio-3.0-tts-plus'));
    assert.ok(!ids.includes('auto'));
  });

  it('refetches the listing after the cache is invalidated', async () => {
    requests.length = 0;
    const adapter = adapterFor();
    await adapter.listOffered('route');
    await adapter.listOffered('route');
    assert.equal(requests.length, 1);
    adapter.invalidateCatalog('route');
    await adapter.listOffered('route');
    assert.equal(requests.length, 2);
  });

  it('keeps review readiness out of the selector badge and honours a visible subset', async () => {
    const all = await adapterFor().listModels('route');
    const byId = new Map(all.map((model) => [model.id, model]));
    assert.equal(byId.get('qwen3.8-max').badge, undefined);
    assert.equal(byId.get('qwen3.8-max').reviewBadge.tone, 'success');
    assert.equal(byId.get('qwen9-max').reviewBadge.tone, 'warning');

    const profile = resolveProfiles({
      route: { baseURL, apiKeyEnv: 'TEST_KEY', visibleModels: ['qwen9-max', 'qwen3.8-max'] },
    }).get('route');
    const scoped = createAdapter({
      profiles: () => new Map([['route', profile]]),
      resolveCredential: async () => ({ apiKey: 'sk-sp-test', baseURL, ref: 'TEST_KEY' }),
      resolveAttachments: () => undefined,
      requestFetch: globalThis.fetch,
      catalog: { list: async () => [{ id: 'qwen3.8-max' }, { id: 'qwen9-max' }] },
      modelsDev: { load: async () => new Map() },
    });
    assert.deepEqual((await scoped.listModels('route')).map((model) => model.id), ['qwen9-max', 'qwen3.8-max']);
  });

  it('takes an undeclared model\'s window from the remote catalog', async () => {
    const resolved = await adapterFor().resolveModel('route', 'qwen9-max');
    assert.equal(resolved.context.contextWindow, 262144);
    assert.deepEqual(resolved.inputModalities, ['text']);
    const unknown = await adapterFor().resolveModel('route', 'qwen-nowhere');
    assert.equal(unknown.context.contextWindow, 1_000_000);
  });

  it('lets a recorded probe result decide the badge', async () => {
    const profile = resolveProfiles({
      route: {
        baseURL, apiKeyEnv: 'TEST_KEY',
        reviewStatus: { 'qwen3.8-max': { ok: false, verdict: 'allow' } },
      },
    }).get('route');
    const adapter = createAdapter({
      profiles: () => new Map([['route', profile]]),
      resolveCredential: async () => ({ apiKey: 'sk-sp-test', baseURL, ref: 'TEST_KEY' }),
      resolveAttachments: () => undefined,
      requestFetch: globalThis.fetch,
      catalog: { list: async () => [{ id: 'qwen3.8-max' }] },
      modelsDev: { load: async () => new Map() },
    });
    const [model] = await adapter.listModels('route');
    assert.equal(model.reviewBadge.tone, 'warning');
  });

  it('shows the official DeepSeek name and release badge for dated snapshots', async () => {
    const resolved = await adapterFor().resolveModel('route', 'deepseek-v4.1-flash-1214');
    assert.equal(resolved.name, 'DeepSeek-V4.1-Flash');
    assert.deepEqual(resolved.badge, { text: { en: '1214', zh: '1214' }, tone: 'info' });
    assert.equal(resolved.reviewBadge.tone, 'success');
    const base = await adapterFor().resolveModel('route', 'deepseek-v4.1-flash');
    assert.equal(base.name, 'DeepSeek-V4.1-Flash');
    assert.equal(base.badge, undefined);
  });

  it('declares GLM-5.4\'s display name and reasoning ladder', async () => {
    const resolved = await adapterFor().resolveModel('route', 'glm-5.4');
    assert.equal(resolved.name, 'GLM-5.4');
    assert.deepEqual(resolved.reasoning.efforts.map((effort) => effort.id), ['low', 'high', 'max']);
    assert.equal(resolved.reasoning.defaultEffort, 'max');
    assert.equal(resolved.context.contextWindow, 1_048_576);
    assert.equal(resolved.defaultMaxTokens, 131_072);
  });

  it('gives GLM-5.3 the same reasoning ladder as GLM-5.4', async () => {
    const resolved = await adapterFor().resolveModel('route', 'glm-5.3');
    assert.deepEqual(resolved.reasoning.efforts.map((effort) => effort.id), ['low', 'high', 'max']);
    assert.equal(resolved.reasoning.defaultEffort, 'max');
  });

  it('sends GLM-5.4 its default effort without a thinking toggle', async () => {
    requests.length = 0;
    reply = REPLY;
    await collect(adapterFor().stream(options({ model: 'glm-5.4' })));
    assert.equal(requests[0].body.reasoning_effort, 'max');
    assert.equal('enable_thinking' in requests[0].body, false);
    assert.equal('temperature' in requests[0].body, false);
  });

  it('exposes off plus the declared levels on a tiered model', async () => {
    const resolved = await adapterFor().resolveModel('route', 'qwen3.8-max');
    assert.deepEqual(
      resolved.reasoning.efforts.map((effort) => effort.id),
      ['off', 'low', 'medium', 'high', 'xhigh', 'max'],
    );
    assert.equal(resolved.reasoning.defaultEffort, 'xhigh');
    assert.equal(resolved.context.contextWindow, 1_000_000);
  });
});