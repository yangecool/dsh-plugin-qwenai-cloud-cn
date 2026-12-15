/**
 * Provider-neutral request to OpenAI-compatible Chat Completions body.
 *
 * This route is stateless: every turn resends the whole history, so there is
 * no response id to carry and no continuation path. The only per-family
 * decisions are the thinking knob and the assistant-history reasoning field.
 */

import { LlmError } from '@deepseek-ai/dsh-llm';
import { canDisable } from './catalog.js';

/** Auxiliary requests that must stay text-only: no tools, no provider extras. */
const AUXILIARY_PURPOSES = new Set(['auto-review', 'session-title', 'compaction']);

/** Join visible text blocks. */
function textOf(blocks) {
  return blocks.map((block) => (block.type === 'text' ? block.text : '')).join('');
}

/** Join reasoning blocks. */
function reasoningOf(blocks) {
  return blocks.map((block) => (block.type === 'reasoning' ? block.text : '')).join('');
}

/** True for a non-array object. */
function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Resolve the thinking fields for one request.
 *
 * Disabling is expressed in the knob the family actually reads: tiered
 * DashScope models take `reasoning_effort: "none"`, the `enable_thinking`
 * families take the boolean, and a toggle-only model has nothing else.
 * @param {object} model - resolved model with an optional `reasoning` declaration.
 * @param {string | undefined} effort - requested effort, if any.
 * @returns {Record<string, unknown>} wire fields, possibly empty.
 * @throws {import('@deepseek-ai/dsh-llm').LlmError} `UNSUPPORTED_REASONING_EFFORT` for an unknown level.
 */
export function thinkingFields(model, effort) {
  const declaration = model.reasoning;
  if (declaration === undefined) {
    if (effort !== undefined) {
      throw new LlmError(
        `Qwen AI Cloud model "${model.id}" declares no reasoning levels`,
        'UNSUPPORTED_REASONING_EFFORT',
      );
    }
    return {};
  }
  const requested = aliasEffort(declaration, effort ?? declaration.defaultEffort);
  const disabled = requested === 'off' || requested === 'none';
  if (!disabled && requested !== undefined) {
    const offered = declaration.efforts ?? [];
    if (declaration.toggleOnly !== true && !offered.includes(requested)) {
      throw new LlmError(
        `Qwen AI Cloud model "${model.id}" does not support reasoning effort "${requested}"`,
        'UNSUPPORTED_REASONING_EFFORT',
      );
    }
  }
  if (disabled && !canDisable(model)) {
    throw new LlmError(
      `Qwen AI Cloud model "${model.id}" cannot disable reasoning`,
      'UNSUPPORTED_REASONING_EFFORT',
    );
  }
  if (declaration.toggleOnly === true) {
    return { enable_thinking: !disabled };
  }
  if (declaration.disableField === 'enable_thinking') {
    return disabled
      ? { enable_thinking: false }
      : { enable_thinking: true, ...(requested === undefined ? {} : { reasoning_effort: requested }) };
  }
  return { reasoning_effort: disabled ? 'none' : (requested ?? 'none') };
}

/**
 * Map a retired level onto the one the endpoint still honors, such as a
 * session saved with `max` after Qwen4 dropped it in favor of `xhigh`.
 * @param {object} declaration - the model's reasoning declaration.
 * @param {string | undefined} effort - requested level.
 * @returns {string | undefined} the level to send.
 */
function aliasEffort(declaration, effort) {
  if (effort === undefined) return undefined;
  const aliases = declaration.aliases;
  return aliases !== undefined && aliases[effort] !== undefined ? aliases[effort] : effort;
}

/**
 * Whether a request leaves thinking on. Sampling parameters are omitted in
 * that case: DashScope reasoning models do not accept them, and a rejected
 * `temperature` would fail an Auto review before it could answer.
 * @param {object} model - resolved model.
 * @param {string | undefined} effort - requested effort, if any.
 * @returns true when `temperature` may be sent.
 */
export function acceptsTemperature(model, effort) {
  const declaration = model.reasoning;
  if (declaration === undefined) return true;
  const requested = effort ?? declaration.defaultEffort;
  return requested === 'off' || requested === 'none';
}

/**
 * Serialize user-visible content, including images when the attachment store
 * is reachable. Images travel as data URLs, which the compatible-mode API
 * accepts for every image-capable model in the catalog.
 * @param {readonly object[]} blocks - message content blocks.
 * @param {object | undefined} attachments - durable attachment reader.
 * @returns a plain string, or a multimodal content array.
 * @throws {import('@deepseek-ai/dsh-llm').LlmError} `UNSUPPORTED_CONTENT` without an attachment reader.
 */
async function contentOf(blocks, attachments) {
  const hasImage = blocks.some((block) => block.type === 'image');
  if (!hasImage) return textOf(blocks);
  if (attachments === undefined) {
    throw new LlmError(
      'Qwen AI Cloud image input requires the attachment service',
      'UNSUPPORTED_CONTENT',
    );
  }
  const content = [];
  for (const block of blocks) {
    if (block.type === 'text') {
      if (block.text.length > 0) content.push({ type: 'text', text: block.text });
    } else if (block.type === 'image') {
      if (block.offloaded === true) {
        content.push({ type: 'text', text: '[image omitted from this request]' });
        continue;
      }
      const image = await attachments.readImage(block.attachment);
      content.push({
        type: 'image_url',
        image_url: {
          url: `data:${image.ref.mediaType};base64,${Buffer.from(image.data).toString('base64')}`,
        },
      });
    }
  }
  return content;
}

/**
 * Serialize one assistant turn, replaying reasoning in the field this family
 * reads.
 * @param {object} message - assistant message.
 * @param {object} model - resolved model.
 * @returns the Chat Completions assistant message.
 */
function assistantMessage(message, model) {
  const text = textOf(message.content);
  const reasoning = reasoningOf(message.content);
  const calls = message.content.filter((block) => block.type === 'tool-call');
  const wire = {
    role: 'assistant',
    content: text,
    ...(calls.length === 0
      ? {}
      : {
        tool_calls: calls.map((call) => ({
          id: String(call.id),
          type: 'function',
          function: { name: call.name, arguments: call.arguments },
        })),
      }),
  };
  if (reasoning.length > 0) {
    wire[model.replayField] = reasoning;
  } else if (model.requiresReasoningContent === true) {
    // DeepSeek and GLM reject a replayed assistant turn that lacks the field
    // while thinking is on; the empty string is the accepted shape.
    wire[model.replayField] = '';
  }
  return wire;
}

/**
 * Serialize the conversation.
 * @param {readonly object[]} messages - provider-neutral messages.
 * @param {object} model - resolved model.
 * @param {object | undefined} attachments - durable attachment reader.
 * @returns the `messages` array.
 */
export async function serializeMessages(messages, model, attachments) {
  const wire = [];
  for (const message of messages) {
    switch (message.role) {
      case 'system':
        wire.push({ role: 'system', content: textOf(message.content) });
        break;
      case 'developer': {
        // Tool add/remove markers have no Chat Completions equivalent: this
        // adapter declares no `toolUpdate`, so every request already carries
        // the complete declaration list.
        const text = textOf(message.content);
        if (text.length > 0) wire.push({ role: 'system', content: text });
        break;
      }
      case 'user':
        wire.push({ role: 'user', content: await contentOf(message.content, attachments) });
        break;
      case 'assistant':
        wire.push(assistantMessage(message, model));
        break;
      case 'tool': {
        const content = await contentOf(message.content, attachments);
        wire.push({
          role: 'tool',
          tool_call_id: String(message.toolCallId),
          content: typeof content === 'string' ? (content || '(no output)') : content,
        });
        break;
      }
      default:
        break;
    }
  }
  return wire;
}

/**
 * Serialize one tool declaration.
 * @param {object} tool - provider-neutral tool schema.
 * @returns the OpenAI function tool.
 */
function toolOf(tool) {
  return {
    type: 'function',
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters,
    },
  };
}

/**
 * Build the complete Chat Completions body for one call.
 * @param {object} options - the assembled model request.
 * @param {object} model - resolved model.
 * @param {object | undefined} attachments - durable attachment reader.
 * @returns {Promise<object>} the JSON body.
 */
export async function serializeRequest(options, model, attachments) {
  const effort = options.reasoningEffort === undefined ? undefined : String(options.reasoningEffort);
  const auxiliary = options.purpose !== undefined && AUXILIARY_PURPOSES.has(options.purpose);
  // An auxiliary request never gets tools: Auto review accepts reasoning plus
  // one JSON text block, and a tool call or a second block fails the review
  // before the reviewed command runs.
  const tools = auxiliary ? [] : (options.tools ?? []);
  const messages = await serializeMessages(options.messages, model, attachments);
  // One-shot callers (Auto review, session title, compaction) carry their
  // instructions in `system`; Chat Completions needs them as the leading
  // system message, and dropping them turns a reviewer into a chat model.
  const system = typeof options.system === 'string' && options.system.trim() !== ''
    ? [{ role: 'system', content: options.system }, ...messages]
    : messages;
  return {
    model: model.id,
    messages: system,
    stream: true,
    stream_options: { include_usage: true },
    ...thinkingFields(model, effort),
    ...(tools.length === 0 ? {} : { tools: tools.map(toolOf) }),
    ...(options.temperature === undefined || !acceptsTemperature(model, effort)
      ? {}
      : { temperature: options.temperature }),
    ...(options.maxTokens === undefined ? {} : { max_tokens: options.maxTokens }),
    ...(options.stop === undefined ? {} : { stop: options.stop }),
  };
}