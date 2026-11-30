/**
 * Chat Completions stream → Harness `StreamChunk`s, plus the Auto review fold.
 *
 * Two shapes matter here beyond plain translation:
 * - DashScope reasoning arrives as `reasoning_content` (Qwen3, DeepSeek, GLM)
 *   or `reasoning`; either becomes a `reasoning` block, never text.
 * - Auto review accepts zero or more reasoning blocks followed by exactly one
 *   JSON text block and a `stop` finish. The fold enforces that contract even
 *   when the model answers with a fenced block or extra prose, and lets a
 *   malformed answer fail the review rather than silently pass it.
 */

import { BlockAssembler, LlmError } from '@deepseek-ai/dsh-llm';
import { parseSse } from './sse.js';

/** Terminal stream marker shared by compatible servers. */
const DONE = '[DONE]';

/**
 * Map one DashScope/OpenAI error payload to a stable Harness failure code.
 * @param {number | undefined} status - HTTP status, when the failure was not in-band.
 * @param {object} detail - `{ message, code, type }` from the provider.
 * @returns {string} the failure code retry policy routes on.
 */
export function errorCode(status, detail) {
  const text = [detail?.code, detail?.type, detail?.message].filter(Boolean).join(' ');
  if (/quota/iu.test(text) && /(exhaust|exceed|insufficient|depleted)/iu.test(text)) return 'QUOTA';
  if (status === 401 || status === 403) return 'AUTH';
  if (status === 404) return 'UNKNOWN_MODEL';
  if (status === 429) return 'RATE_LIMIT';
  if (status === 400) {
    return /context length|context window|too many tokens|maximum context/iu.test(text)
      ? 'CONTEXT_WINDOW_EXCEEDED'
      : 'INVALID_REQUEST';
  }
  if (status !== undefined && status >= 500) return 'SERVER';
  return 'UNKNOWN';
}

/**
 * Build one `LlmError` from a provider payload.
 * @param {number | undefined} status - HTTP status when known.
 * @param {object} detail - provider error body fields.
 * @returns {import('@deepseek-ai/dsh-llm').LlmError} the typed failure.
 */
export function providerError(status, detail) {
  const message = typeof detail?.message === 'string' && detail.message !== ''
    ? detail.message
    : 'The Qwen AI Cloud request failed';
  return new LlmError(`qwenai-cloud-cn: ${message}`, errorCode(status, detail), {
    ...(status === undefined ? {} : { status }),
    ...(typeof detail?.request_id === 'string' ? { requestId: detail.request_id } : {}),
  });
}

/**
 * Parse one SSE payload.
 * @param {string} data - raw frame data.
 * @returns {object | undefined} the JSON payload, or undefined for `[DONE]`.
 */
function payloadOf(data) {
  if (data === DONE) return undefined;
  try {
    return JSON.parse(data);
  } catch {
    throw new LlmError('qwenai-cloud-cn: the stream carried a malformed JSON frame', 'PROTOCOL');
  }
}

/**
 * Access `payload` only when it is a non-array object.
 * @param {unknown} value - candidate.
 * @returns {Record<string, unknown> | undefined} the record.
 */
function recordOf(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value : undefined;
}

/**
 * Translate an SSE byte stream into Harness chunks.
 * @param {ReadableStream<Uint8Array>} stream - the response body.
 * @param {number | undefined} status - HTTP status, for in-band error mapping.
 * @returns {AsyncGenerator<object>} the chunk stream.
 */
export async function* translateChatStream(stream, status) {
  /** @type {{ index: number, kind: 'reasoning' | 'text', text: string } | undefined} */
  let current;
  /** @type {Map<number, { index: number, id: string, name: string, arguments: string }>} */
  const tools = new Map();
  let nextIndex = 0;
  let finishReason;
  /** @type {object | undefined} */
  let usage;

  function* closeCurrent() {
    if (current === undefined) return;
    const { index, kind, text } = current;
    yield { type: 'block-end', index, block: { type: kind, text } };
    current = undefined;
  }

  function* open(kind) {
    if (current !== undefined && current.kind === kind) return;
    yield* closeCurrent();
    current = { index: nextIndex, kind, text: '' };
    nextIndex += 1;
    yield { type: 'block-start', index: current.index, blockType: kind };
  }

  for await (const frame of parseSse(stream)) {
    if (frame.data === '') continue;
    const payload = payloadOf(frame.data);
    if (payload === undefined) break;
    if (frame.event === 'error' || (payload.error !== undefined && payload.choices === undefined)) {
      const detail = recordOf(payload.error) ?? payload;
      throw providerError(status, detail);
    }
    if (payload.usage !== undefined) usage = payload.usage;
    const choice = Array.isArray(payload.choices) ? payload.choices[0] : undefined;
    if (choice === undefined) continue;
    const delta = recordOf(choice.delta) ?? {};
    const reasoning = typeof delta.reasoning_content === 'string'
      ? delta.reasoning_content
      : (typeof delta.reasoning === 'string' ? delta.reasoning : undefined);
    if (reasoning !== undefined && reasoning !== '') {
      yield* open('reasoning');
      current.text += reasoning;
      yield { type: 'reasoning-delta', index: current.index, text: reasoning };
    }
    const content = typeof delta.content === 'string' ? delta.content : '';
    if (content !== '') {
      yield* open('text');
      current.text += content;
      yield { type: 'text-delta', index: current.index, text: content };
    }
    const calls = Array.isArray(delta.tool_calls) ? delta.tool_calls : [];
    for (const call of calls) {
      const slot = typeof call.index === 'number' ? call.index : tools.size;
      let entry = tools.get(slot);
      if (entry === undefined) {
        yield* closeCurrent();
        const fn = recordOf(call.function) ?? {};
        entry = {
          index: nextIndex,
          id: typeof call.id === 'string' && call.id !== '' ? call.id : `call-${slot}`,
          name: typeof fn.name === 'string' ? fn.name : '',
          arguments: '',
        };
        nextIndex += 1;
        tools.set(slot, entry);
        yield { type: 'block-start', index: entry.index, blockType: 'tool-call' };
      }
      const fn = recordOf(call.function) ?? {};
      if (typeof fn.name === 'string' && fn.name !== '' && entry.name === '') entry.name = fn.name;
      const chunk = typeof fn.arguments === 'string' ? fn.arguments : '';
      if (chunk !== '') entry.arguments += chunk;
      yield {
        type: 'tool-call-delta',
        index: entry.index,
        id: entry.id,
        ...(entry.name === '' ? {} : { name: entry.name }),
        argumentsDelta: chunk,
      };
    }
    if (typeof choice.finish_reason === 'string') finishReason = choice.finish_reason;
  }

  yield* closeCurrent();
  for (const entry of [...tools.values()].sort((left, right) => left.index - right.index)) {
    yield {
      type: 'block-end',
      index: entry.index,
      block: { type: 'tool-call', id: entry.id, name: entry.name, arguments: entry.arguments },
    };
  }
  if (usage !== undefined) {
    const prompt = typeof usage.prompt_tokens === 'number' ? usage.prompt_tokens : 0;
    const cached = recordOf(usage.prompt_tokens_details)?.cached_tokens;
    const cacheReadTokens = typeof cached === 'number' ? cached : undefined;
    const reasoningTokens = recordOf(usage.completion_tokens_details)?.reasoning_tokens;
    yield {
      type: 'usage',
      usage: {
        inputTokens: cacheReadTokens === undefined ? prompt : Math.max(0, prompt - cacheReadTokens),
        outputTokens: typeof usage.completion_tokens === 'number' ? usage.completion_tokens : 0,
        ...(typeof usage.total_tokens === 'number' ? { totalTokens: usage.total_tokens } : {}),
        ...(cacheReadTokens === undefined ? {} : { cacheReadTokens }),
        ...(typeof reasoningTokens === 'number' ? { reasoningTokens } : {}),
      },
    };
  }
  const kind = finishReason === 'length'
    ? 'max-tokens'
    : finishReason === 'tool_calls' || tools.size > 0
      ? 'tool-calls'
      : 'stop';
  yield { type: 'finish', reason: { kind } };
}

/**
 * The first JSON object in `text` that carries a review `risk` and `decision`.
 * Fences and surrounding prose are stripped by retrying the braced slice.
 * @param {string} text - one assistant text block.
 * @returns {string | undefined} the decision object text.
 */
export function decisionJson(text) {
  const trimmed = text.trim();
  const fenced = trimmed.replace(/^```[a-zA-Z]*\s*/u, '').replace(/```$/u, '').trim();
  const candidates = [trimmed, fenced];
  const start = fenced.indexOf('{');
  const end = fenced.lastIndexOf('}');
  if (start !== -1 && end > start) candidates.push(fenced.slice(start, end + 1));
  for (const candidate of candidates) {
    try {
      const value = JSON.parse(candidate);
      if (recordOf(value) !== undefined
        && typeof value.risk === 'string'
        && typeof value.decision === 'string') {
        return candidate;
      }
    } catch {
      // Prose and narration are not the decision object.
    }
  }
  return undefined;
}

/**
 * Collapse one translated response into the Auto review block contract:
 * zero or more reasoning blocks, exactly one text block, then `stop`.
 * A terminal error or abort is forwarded unchanged so the host fails closed.
 * @param {AsyncIterable<object>} chunks - translated chunks.
 * @returns {AsyncGenerator<object>} the reviewer's decision stream.
 */
export async function* foldReviewStream(chunks) {
  const assembler = new BlockAssembler();
  let finish;
  for await (const chunk of chunks) {
    if (chunk.type === 'finish') finish = chunk;
    try {
      assembler.push(chunk);
    } catch {
      // Usage and other non-block markers are not assembled.
    }
  }
  const reason = finish?.reason;
  if (reason?.kind === 'error' || reason?.kind === 'aborted') {
    if (finish !== undefined) yield finish;
    return;
  }
  const blocks = assembler.blocks();
  const texts = blocks.filter((block) => block.type === 'text').map((block) => block.text);
  let text = '';
  for (const candidate of [...texts].reverse()) {
    const decision = decisionJson(candidate);
    if (decision !== undefined) {
      text = decision;
      break;
    }
  }
  if (text === '') text = texts.findLast((candidate) => candidate.trim() !== '') ?? '';
  let index = 0;
  for (const block of blocks) {
    if (block.type !== 'reasoning' || block.text.trim() === '') continue;
    yield { type: 'block-start', index, blockType: 'reasoning' };
    yield { type: 'reasoning-delta', index, text: block.text };
    yield { type: 'block-end', index, block: { type: 'reasoning', text: block.text } };
    index += 1;
  }
  yield { type: 'block-start', index, blockType: 'text' };
  yield { type: 'text-delta', index, text };
  yield { type: 'block-end', index, block: { type: 'text', text } };
  yield { type: 'finish', reason: { kind: 'stop' } };
}