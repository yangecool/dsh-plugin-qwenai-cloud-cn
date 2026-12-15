import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { resolveProfiles, modelOf } from '../../../lib/host/llm/config.js';
import {
  acceptsTemperature,
  serializeRequest,
  thinkingFields,
} from '../../../lib/host/llm/serialize.js';

const profile = resolveProfiles({ route: {} }).get('route');
const model = (id) => modelOf(profile, id);

describe('thinkingFields', () => {
  it('sends reasoning_effort for tiered Qwen models', () => {
    assert.deepEqual(thinkingFields(model('qwen3.8-max'), 'low'), { reasoning_effort: 'low' });
    assert.deepEqual(thinkingFields(model('qwen3.8-max'), undefined), { reasoning_effort: 'xhigh' });
    assert.deepEqual(thinkingFields(model('qwen3.8-max'), 'off'), { reasoning_effort: 'none' });
  });

  it('sends the boolean plus the effort for DeepSeek-on-DashScope', () => {
    assert.deepEqual(
      thinkingFields(model('deepseek-v4-pro-0813'), 'max'),
      { enable_thinking: true, reasoning_effort: 'max' },
    );
    assert.deepEqual(thinkingFields(model('deepseek-v4-pro-0813'), 'off'), { enable_thinking: false });
  });

  it('sends only the toggle for toggle-only models', () => {
    assert.deepEqual(thinkingFields(model('qwen3.7-plus'), undefined), { enable_thinking: true });
    assert.deepEqual(thinkingFields(model('glm-5.2'), 'off'), { enable_thinking: false });
  });

  it('rejects a level the model does not offer', () => {
    assert.throws(() => thinkingFields(model('deepseek-v4-flash-0731'), 'xhigh'), /does not support reasoning effort/);
    assert.throws(() => thinkingFields(model('deepseek-v4-pro'), 'low'), /does not support reasoning effort/);
  });

  it('offers the full top end on the Qwen3.8 models', () => {
    for (const id of ['qwen3.8-max', 'qwen3.8-flash']) {
      assert.deepEqual(thinkingFields(model(id), 'max'), { reasoning_effort: 'max' }, id);
    }
  });

  it('maps Qwen4\'s retired max onto xhigh and no longer offers it', () => {
    assert.deepEqual(thinkingFields(model('qwen4-max'), 'max'), { reasoning_effort: 'xhigh' });
    assert.deepEqual(thinkingFields(model('qwen4-max'), 'xhigh'), { reasoning_effort: 'xhigh' });
    assert.equal(model('qwen4-max').reasoning.efforts.includes('max'), false);
    assert.equal(model('qwen3.8-max').reasoning.efforts.includes('max'), true);
  });

  it('never disables thinking on a mandatory-thinking model', () => {
    assert.throws(() => thinkingFields(model('glm-5.3'), 'off'), /cannot disable reasoning/);
    assert.deepEqual(thinkingFields(model('glm-5.3'), undefined), { reasoning_effort: 'max' });
    assert.deepEqual(thinkingFields(model('glm-5.3'), 'low'), { reasoning_effort: 'low' });
  });

  it('rejects effort on a model with no reasoning declaration', () => {
    const plain = { id: 'plain', replayField: 'reasoning_content' };
    assert.throws(() => thinkingFields(plain, 'high'), /declares no reasoning levels/);
    assert.deepEqual(thinkingFields(plain, undefined), {});
  });
});

describe('acceptsTemperature', () => {
  it('refuses sampling parameters while thinking is on', () => {
    assert.equal(acceptsTemperature(model('qwen3.8-max'), undefined), false);
    assert.equal(acceptsTemperature(model('qwen3.8-max'), 'off'), true);
    assert.equal(acceptsTemperature({ id: 'plain', replayField: 'reasoning_content' }, undefined), true);
  });
});

describe('serializeRequest', () => {
  const baseOptions = {
    provider: 'route',
    model: 'qwen3.8-max',
    messages: [
      { role: 'system', content: [{ type: 'text', text: 'policy' }] },
      { role: 'user', content: [{ type: 'text', text: 'hello' }] },
    ],
    tools: [{
      name: 'bash',
      description: 'run a command',
      parameters: { type: 'object', properties: {} },
    }],
    temperature: 0,
  };

  it('declares tools and streams with usage on an ordinary turn', async () => {
    const body = await serializeRequest(baseOptions, model('qwen3.8-max'), undefined);
    assert.equal(body.stream, true);
    assert.deepEqual(body.stream_options, { include_usage: true });
    assert.equal(body.tools.length, 1);
    assert.equal(body.tools[0].function.name, 'bash');
    assert.equal(body.reasoning_effort, 'xhigh');
    assert.equal('temperature' in body, false);
  });

  it('leads with the system prompt a one-shot caller supplied', async () => {
    const body = await serializeRequest(
      { ...baseOptions, system: 'review policy' },
      model('qwen3.8-max'),
      undefined,
    );
    assert.deepEqual(body.messages[0], { role: 'system', content: 'review policy' });
    assert.equal(body.messages[1].content, 'policy');
  });

  it('never declares tools for Auto review, session title, or compaction', async () => {
    for (const purpose of ['auto-review', 'session-title', 'compaction']) {
      const body = await serializeRequest({ ...baseOptions, purpose }, model('qwen3.8-max'), undefined);
      assert.equal('tools' in body, false, purpose);
    }
  });

  it('keeps temperature for a model with no thinking mode', async () => {
    const plain = { id: 'plain', name: 'plain', contextWindow: 1000, input: ['text'], replayField: 'reasoning_content' };
    const body = await serializeRequest(baseOptions, plain, undefined);
    assert.equal(body.temperature, 0);
  });

  it('omits temperature while a toggle model thinks', async () => {
    const body = await serializeRequest(baseOptions, model('qwen3.7-plus'), undefined);
    assert.equal('temperature' in body, false);
    assert.equal(body.enable_thinking, true);
  });

  it('replays reasoning in the field the model family reads', async () => {
    const withReasoning = {
      ...baseOptions,
      messages: [{
        role: 'assistant',
        content: [
          { type: 'reasoning', text: 'why' },
          { type: 'text', text: 'answer' },
        ],
      }],
    };
    const qwen = await serializeRequest(withReasoning, model('qwen3.8-max'), undefined);
    assert.equal(qwen.messages[0].reasoning, 'why');
    assert.equal('reasoning_content' in qwen.messages[0], false);

    const deepseek = await serializeRequest(withReasoning, model('deepseek-v4-pro-0813'), undefined);
    assert.equal(deepseek.messages[0].reasoning_content, 'why');
    assert.equal('reasoning' in deepseek.messages[0], false);
  });

  it('keeps an empty reasoning_content for a tool-calling DeepSeek turn', async () => {
    const body = await serializeRequest({
      ...baseOptions,
      messages: [{
        role: 'assistant',
        content: [{ type: 'tool-call', id: 'c1', name: 'bash', arguments: '{}' }],
      }],
    }, model('deepseek-v4-pro-0813'), undefined);
    assert.equal(body.messages[0].reasoning_content, '');
    assert.equal(body.messages[0].tool_calls[0].function.name, 'bash');
  });

  it('maps a tool result to the tool role', async () => {
    const body = await serializeRequest({
      ...baseOptions,
      messages: [{
        role: 'tool',
        toolCallId: 'c1',
        content: [{ type: 'text', text: 'done' }],
      }],
    }, model('qwen3.8-max'), undefined);
    assert.deepEqual(body.messages[0], { role: 'tool', tool_call_id: 'c1', content: 'done' });
  });

  it('keeps a tool-result image in the tool message', async () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
    const body = await serializeRequest({
      ...baseOptions,
      messages: [{
        role: 'tool',
        toolCallId: 'c1',
        content: [
          { type: 'text', text: '<path>x.png</path>' },
          { type: 'image', attachment: { attachmentId: 'sha256:abc', mediaType: 'image/png', bytes: png.length, width: 1, height: 1 } },
        ],
      }],
    }, model('deepseek-v4.1-flash-1214'), {
      readImage: async (ref) => ({ ref, data: png }),
    });
    assert.equal(body.messages[0].role, 'tool');
    assert.equal(body.messages[0].tool_call_id, 'c1');
    assert.deepEqual(body.messages[0].content, [
      { type: 'text', text: '<path>x.png</path>' },
      { type: 'image_url', image_url: { url: `data:image/png;base64,${png.toString('base64')}` } },
    ]);
  });
});