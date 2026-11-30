import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createLlmModule } from '../../../lib/host/llm/module.js';

/**
 * A minimal Host context: the llm registrations the module needs, plus a
 * credentials stand-in holding the given references.
 */
function hostContext(values) {
  const noop = () => {};
  const handle = Object.assign(() => {}, { replace: noop });
  const llm = {
    registerAdapter: () => handle,
    registerConfigurableProviders: () => handle,
    registerModelDiscovery: () => noop,
  };
  const credentials = {
    async resolve(ref) {
      const value = values[ref];
      return value === undefined ? undefined : { value, source: 'stored' };
    },
    async set() {},
    async unset() {},
  };
  return {
    get(name) {
      if (name === 'llm') return llm;
      if (name === 'credentials') return credentials;
      return undefined;
    },
    on() {},
    effect(callback) {
      return callback();
    },
    settings: { configure() {} },
    inject(_names, callback) {
      callback(this);
    },
  };
}

/** Apply the module to a one-route configuration. */
function boot(values) {
  const module = createLlmModule({});
  module.apply(hostContext(values), { providers: { get: () => ({ 'qwenai-cloud-cn': {} }) } });
  return module;
}

describe('credential adoption', () => {
  it('uses the plan host when its own key is present', async () => {
    const module = boot({ QWENCLOUD_TOKEN_PLAN_API_KEY: 'sk-sp-plan' });
    const profile = module.profiles().get('qwenai-cloud-cn');
    const credential = await module.resolveCredential('qwenai-cloud-cn', profile);
    assert.equal(credential.baseURL, 'https://token-plan.maas.qianwenai.com/compatible-mode/v1');
    assert.equal(credential.apiKey, 'sk-sp-plan');
  });

  it('adopts the China Bailian Token Plan key and its host when the plan key is absent', async () => {
    const module = boot({ QWEN_TOKEN_PLAN_CN_API_KEY: 'sk-sp-bailian' });
    const profile = module.profiles().get('qwenai-cloud-cn');
    const credential = await module.resolveCredential('qwenai-cloud-cn', profile);
    assert.equal(credential.baseURL, 'https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1');
    assert.equal(credential.apiKey, 'sk-sp-bailian');
  });

  it('prefers the plan host over an adopted host when both keys exist', async () => {
    const module = boot({
      QWENCLOUD_TOKEN_PLAN_API_KEY: 'sk-sp-plan',
      QWEN_TOKEN_PLAN_CN_API_KEY: 'sk-sp-bailian',
    });
    const profile = module.profiles().get('qwenai-cloud-cn');
    const credential = await module.resolveCredential('qwenai-cloud-cn', profile);
    assert.equal(credential.baseURL, 'https://token-plan.maas.qianwenai.com/compatible-mode/v1');
  });

  it('refuses a non Token Plan key on the plan host instead of falling through', async () => {
    const module = boot({ QWENCLOUD_TOKEN_PLAN_API_KEY: 'sk-plain', QWEN_TOKEN_PLAN_CN_API_KEY: 'sk-sp-bailian' });
    const profile = module.profiles().get('qwenai-cloud-cn');
    await assert.rejects(
      module.resolveCredential('qwenai-cloud-cn', profile),
      (error) => error.code === 'INVALID_CREDENTIAL',
    );
  });

  it('names every reference it tried when nothing is configured', async () => {
    const module = boot({});
    const profile = module.profiles().get('qwenai-cloud-cn');
    await assert.rejects(
      module.resolveCredential('qwenai-cloud-cn', profile),
      (error) => error.code === 'MISSING_CREDENTIAL'
        && error.message.includes('QWENCLOUD_TOKEN_PLAN_API_KEY')
        && error.message.includes('QWEN_TOKEN_PLAN_CN_API_KEY'),
    );
  });
});