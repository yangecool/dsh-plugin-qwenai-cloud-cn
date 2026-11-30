import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { LlmError } from '@deepseek-ai/dsh-llm';
import {
  decisionJson,
  foldReviewStream,
  translateChatStream,
} from '../../../lib/host/llm/stream.js';

/** Encode frames as one SSE body. */
function streamOf(frames) {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const frame of frames) controller.enqueue(encoder.encode(frame));
      controller.close();
    },
  });
}

/** One SSE data frame. */
function frame(payload) {
  return `data: ${JSON.stringify(payload)}\n\n`;
}

/** Collect an async iterable. */
async function collect(iterable) {
  const out = [];
  for await (const chunk of iterable) out.push(chunk);
  return out;
}

/** Feed handcrafted chunks into an async generator. */
async function* of(chunks) {
  for (const chunk of chunks) yield chunk;
}

describe('translateChatStream', () => {
  it('turns reasoning and content into separate blocks with usage', async () => {
    const chunks = await collect(translateChatStream(streamOf([
      frame({ choices: [{ delta: { reasoning_content: 'think' } }] }),
      frame({ choices: [{ delta: { content: 'hello' } }] }),
      frame({
        choices: [{ delta: {}, finish_reason: 'stop' }],
        usage: { prompt_tokens: 100, completion_tokens: 7, total_tokens: 107, prompt_tokens_details: { cached_tokens: 40 } },
      }),
      'data: [DONE]\n\n',
    ]), 200));
    const starts = chunks.filter((chunk) => chunk.type === 'block-start');
    assert.deepEqual(starts, [
      { type: 'block-start', index: 0, blockType: 'reasoning' },
      { type: 'block-start', index: 1, blockType: 'text' },
    ]);
    const ends = chunks.filter((chunk) => chunk.type === 'block-end');
    assert.deepEqual(ends.map((chunk) => chunk.block), [
      { type: 'reasoning', text: 'think' },
      { type: 'text', text: 'hello' },
    ]);
    const usage = chunks.find((chunk) => chunk.type === 'usage');
    assert.deepEqual(usage.usage, {
      inputTokens: 60,
      outputTokens: 7,
      totalTokens: 107,
      cacheReadTokens: 40,
    });
    assert.deepEqual(chunks.at(-1), { type: 'finish', reason: { kind: 'stop' } });
  });

  it('assembles streamed tool calls', async () => {
    const chunks = await collect(translateChatStream(streamOf([
      frame({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'c1', function: { name: 'bash', arguments: '{"comm' } }] } }] }),
      frame({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: 'and":"ls"}' } }] } }] }),
      frame({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] }),
      'data: [DONE]\n\n',
    ]), 200));
    const end = chunks.find((chunk) => chunk.type === 'block-end');
    assert.deepEqual(end.block, {
      type: 'tool-call',
      id: 'c1',
      name: 'bash',
      arguments: '{"command":"ls"}',
    });
    assert.deepEqual(chunks.at(-1), { type: 'finish', reason: { kind: 'tool-calls' } });
  });

  it('maps a length finish to max-tokens', async () => {
    const chunks = await collect(translateChatStream(streamOf([
      frame({ choices: [{ delta: { content: 'cut' } }] }),
      frame({ choices: [{ delta: {}, finish_reason: 'length' }] }),
      'data: [DONE]\n\n',
    ]), 200));
    assert.deepEqual(chunks.at(-1), { type: 'finish', reason: { kind: 'max-tokens' } });
  });

  it('raises a typed failure for an in-band error frame', async () => {
    const body = streamOf([
      'event: error\n',
      `data: ${JSON.stringify({ code: 'insufficient_quota', message: 'Your token-plan quota has been exhausted. It will reset at 2026-12-01.', request_id: 'req-1' })}\n\n`,
    ]);
    await assert.rejects(
      collect(translateChatStream(body, 200)),
      (error) => {
        assert.ok(error instanceof LlmError);
        assert.equal(error.code, 'QUOTA');
        assert.equal(error.failure.requestId, 'req-1');
        return true;
      },
    );
  });
});

describe('decisionJson', () => {
  it('accepts bare and fenced objects', () => {
    assert.equal(decisionJson('{"risk":"low","decision":"allow"}'), '{"risk":"low","decision":"allow"}');
    assert.equal(decisionJson('```json\n{"risk":"high","decision":"deny"}\n```'), '{"risk":"high","decision":"deny"}');
  });

  it('rejects objects without the protocol fields', () => {
    assert.equal(decisionJson('{"answer":42}'), undefined);
  });
});

describe('foldReviewStream', () => {
  it('keeps reasoning and exactly one decision text block', async () => {
    const chunks = await collect(foldReviewStream(of([
      { type: 'block-start', index: 0, blockType: 'reasoning' },
      { type: 'reasoning-delta', index: 0, text: 'weighing' },
      { type: 'block-end', index: 0, block: { type: 'reasoning', text: 'weighing' } },
      { type: 'block-start', index: 1, blockType: 'text' },
      { type: 'text-delta', index: 1, text: 'Here is my verdict.' },
      { type: 'block-end', index: 1, block: { type: 'text', text: 'Here is my verdict.' } },
      { type: 'block-start', index: 2, blockType: 'text' },
      { type: 'text-delta', index: 2, text: '```json\n{"risk":"low","decision":"allow"}\n```' },
      { type: 'block-end', index: 2, block: { type: 'text', text: '```json\n{"risk":"low","decision":"allow"}\n```' } },
      { type: 'finish', reason: { kind: 'stop' } },
    ])));
    const texts = chunks.filter((chunk) => chunk.type === 'block-end').map((chunk) => chunk.block);
    assert.deepEqual(texts, [
      { type: 'reasoning', text: 'weighing' },
      { type: 'text', text: '{"risk":"low","decision":"allow"}' },
    ]);
    assert.deepEqual(chunks.at(-1), { type: 'finish', reason: { kind: 'stop' } });
  });

  it('forwards a terminal error unchanged', async () => {
    const failure = {
      type: 'finish',
      reason: { kind: 'error', failure: { message: 'boom', code: 'SERVER' } },
    };
    const chunks = await collect(foldReviewStream(of([
      { type: 'block-start', index: 0, blockType: 'text' },
      { type: 'text-delta', index: 0, text: 'partial' },
      failure,
    ])));
    assert.deepEqual(chunks, [failure]);
  });
});