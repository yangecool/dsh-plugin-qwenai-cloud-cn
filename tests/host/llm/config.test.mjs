import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DEFAULT_BASE_URL,
  DEFAULT_API_KEY_ENV,
} from '../../../lib/host/llm/constants.js';
import { assertServiceable, resolveProfiles, modelOf } from '../../../lib/host/llm/config.js';

describe('resolveProfiles', () => {
  it('defaults one route to the plan host and its documented env key', () => {
    const profiles = resolveProfiles({ 'qwenai-cloud-cn': {} });
    const profile = profiles.get('qwenai-cloud-cn');
    assert.equal(profile.baseURL, DEFAULT_BASE_URL);
    assert.equal(profile.apiKeyEnv, DEFAULT_API_KEY_ENV);
    assert.equal(profile.sources[0].requiresTokenPlanKey, true);
    assert.equal(profile.displayName, 'Qwen AI Cloud (China)');
  });

  it('seeds the plan catalog without kimi-k3', () => {
    const profile = resolveProfiles({ route: {} }).get('route');
    const ids = profile.models.map((model) => model.id);
    assert.ok(ids.includes('qwen3.8-max'));
    assert.ok(!ids.includes('kimi-k3'));
    assert.equal(profile.models.length, 15);
    assert.equal(modelOf(profile, 'deepseek-v4.1-flash-1214').name, 'DeepSeek-V4.1-Flash');
    assert.equal(modelOf(profile, 'deepseek-v4.1-flash-1214').release, '1214');
    assert.deepEqual([...modelOf(profile, 'qwen3.6-flash').input], ['text', 'image']);
  });

  it('keeps the seed thinking shape when a deployment corrects one field', () => {
    const profile = resolveProfiles({
      route: {
        models: [{ id: 'qwen3.8-max', name: 'Qwen3.8 Max (long)', contextWindow: 2_000_000 }],
      },
    }).get('route');
    const model = modelOf(profile, 'qwen3.8-max');
    assert.equal(model.name, 'Qwen3.8 Max (long)');
    assert.equal(model.contextWindow, 2_000_000);
    assert.deepEqual(model.reasoning.efforts, ['low', 'medium', 'high', 'xhigh', 'max']);
    assert.equal(model.reasoning.defaultEffort, 'xhigh');
  });

  it('inherits the seed shape when a declared model omits input and levels', () => {
    const profile = resolveProfiles({
      route: {
        models: [
          { id: 'qwen3.8-max', name: 'Qwen3.8 Max' },
          { id: 'deepseek-v4.1-flash-1017', name: 'Flash 1017', reasoningEfforts: ['low', 'high', 'max'], defaultEffort: 'high', disableField: 'enable_thinking' },
        ],
      },
    }).get('route');
    const qwen = modelOf(profile, 'qwen3.8-max');
    assert.deepEqual([...qwen.input], ['text', 'image']);
    assert.deepEqual(qwen.reasoning.efforts, ['low', 'medium', 'high', 'xhigh', 'max']);
    assert.equal(qwen.reasoning.defaultEffort, 'xhigh');
    const deepseek = modelOf(profile, 'deepseek-v4.1-flash-1017');
    assert.deepEqual([...deepseek.input], ['text', 'image']);
    assert.deepEqual(deepseek.reasoning.efforts, ['low', 'high', 'max']);
    assert.equal(deepseek.reasoning.disableField, 'enable_thinking');
    assert.equal(deepseek.requiresReasoningContent, true);
    assert.equal(deepseek.reviewVerified, true);
    assert.equal(deepseek.release, '1017');
  });

  it('appends a model the seed does not know', () => {
    const profile = resolveProfiles({
      route: {
        models: [{
          id: 'qwen5-max',
          reasoningEfforts: ['low', 'high'],
          defaultEffort: 'high',
          disableField: 'reasoning_effort',
        }],
      },
    }).get('route');
    const model = modelOf(profile, 'qwen5-max');
    assert.deepEqual(model.reasoning.efforts, ['low', 'high']);
    assert.equal(model.replayField, 'reasoning_content');
  });

  it('rejects a relative base URL', () => {
    assert.throws(
      () => resolveProfiles({ route: { baseURL: 'token-plan.example.com' } }),
      /absolute HTTP\(S\) URL/,
    );
  });

  it('adopts the other Token Plan hosts after its own, each with its own key', () => {
    const profile = resolveProfiles({ route: {} }).get('route');
    assert.deepEqual(
      profile.sources.map((source) => [source.apiKeyEnv, source.baseURL]),
      [
        ['QWENCLOUD_TOKEN_PLAN_API_KEY', 'https://token-plan.maas.qianwenai.com/compatible-mode/v1'],
        ['QWENAI_CLOUD_CN_API_KEY', 'https://token-plan.maas.qianwenai.com/compatible-mode/v1'],
        ['QWEN_TOKEN_PLAN_CN_API_KEY', 'https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1'],
        ['QWEN_TOKEN_PLAN_API_KEY', 'https://token-plan.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1'],
      ],
    );
    assert.deepEqual(profile.sources.map((source) => source.requiresTokenPlanKey), [true, true, false, false]);
  });

  it('pins one endpoint when baseURL is set, dropping the chain', () => {
    const profile = resolveProfiles({
      route: { baseURL: 'https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1' },
    }).get('route');
    assert.equal(profile.sources.length, 1);
    assert.equal(profile.sources[0].requiresTokenPlanKey, false);
    assert.equal(profile.pinnedBaseURL, profile.baseURL);
  });

  it('reports an unserviceable configuration through assertServiceable', () => {
    const config = { providers: { get: () => ({ route: { baseURL: 'not a url' } }) } };
    assert.throws(() => assertServiceable(config), /absolute HTTP\(S\) URL/);
  });
});