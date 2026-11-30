import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createModelCatalog, projectCatalog } from '../../../lib/host/llm/modelsdev.js';

const payload = {
  'alibaba-token-plan-cn': {
    models: { 'qwen3.8-max': { limit: { context: 999 }, modalities: { input: ['text'] } } },
  },
  'alibaba-cn': {
    models: {
      'qwen3.8-max': { limit: { input: 1_000_000, output: 131_072 }, modalities: { input: ['text', 'image', 'pdf'] } },
      'glm-5.3': { limit: { context: 1_000_000 }, modalities: { input: ['text'] } },
      'glm-4.7': { limit: { context: 204_800 }, modalities: { input: ['text'] } },
      'no-limits': { modalities: { input: ['text'] } },
    },
  },
};

describe('projectCatalog', () => {
  it('prefers a first-party provider over a mirror', () => {
    const models = projectCatalog(payload);
    assert.deepEqual(models.get('qwen3.8-max'), { context: 1_000_000, output: 131_072, image: true });
  });

  it('applies the client-owned correction to a rounded window', () => {
    assert.equal(projectCatalog(payload).get('glm-4.7').context, 202_752);
  });

  it('falls back from limit.input to limit.context and drops entries without limits', () => {
    const models = projectCatalog(payload);
    assert.equal(models.get('glm-5.3').context, 1_000_000);
    assert.equal(models.has('no-limits'), false);
  });
});

describe('createModelCatalog', () => {
  it('fetches once and answers by id', async () => {
    let calls = 0;
    const catalog = createModelCatalog({
      fetchImpl: async () => {
        calls += 1;
        return { ok: true, json: async () => payload };
      },
    });
    assert.equal((await catalog.lookup('qwen3.8-max')).context, 1_000_000);
    assert.equal((await catalog.lookup('QWEN3.8-MAX')).context, 1_000_000);
    assert.equal(await catalog.lookup('missing'), undefined);
    assert.equal(calls, 1);
  });

  it('yields an empty catalog when the download fails', async () => {
    const messages = [];
    const catalog = createModelCatalog({
      fetchImpl: async () => ({ ok: false, status: 503 }),
      logger: { warn: (message) => messages.push(message) },
    });
    assert.equal(await catalog.lookup('qwen3.8-max'), undefined);
    assert.equal(messages.length, 1);
  });
});
