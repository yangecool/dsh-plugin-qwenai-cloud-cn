/**
 * Direct Chat Completions adapter for the Qwen AI Cloud (China) Token Plan.
 *
 * The route is stateless and OpenAI-compatible. What is not generic:
 * - per-family thinking knobs and assistant-history reasoning fields;
 * - the Auto review fold, so a review answer is exactly one JSON text block;
 * - auxiliary requests never carry tools.
 */

import { LlmAdapter, LlmError, ReasoningEffortId } from '@deepseek-ai/dsh-llm';
import { canDisable, effortsOf } from './catalog.js';
import { modelOf } from './config.js';
import { serializeRequest } from './serialize.js';
import { foldReviewStream, providerError, translateChatStream } from './stream.js';

/** Diagnostic owner prefixed to every failure this adapter raises. */
const LABEL = 'qwenai-cloud-cn';

/** How long one `/models` listing answers later catalog reads. */
const CATALOG_TTL_MS = 5 * 60_000;

/**
 * Live ids that are not chat models. The plan's listing also advertises image,
 * video and audio models plus an internal router; offering them in the chat
 * picker only sends the user into a failed turn.
 */
const NON_CHAT = /(?:^|[-.])(?:image|video|audio|tts|asr|realtime)(?:[-.]|$)/iu;

/** Live ids that are not models a conversation can address. */
const NON_CHAT_IDS = new Set(['auto', 'decision-model-preview']);

/** The plugin's own version, sent as a deployment fact. */
const CLIENT_VERSION = '0.1.0';

/** True when any message carries an image block. */
function containsImage(messages) {
  return messages.some((message) => message.content.some((block) => block.type === 'image'));
}

/** Read one id's catalog limits, tolerating the catalog's lowercase keys. */
function limitsOf(table, id) {
  return table.get(id) ?? table.get(id.toLowerCase());
}

/**
 * Auto review readiness, kept for the plugin's own settings picker. It is not
 * the model selector badge: snapshots spend that slot on their release tag.
 */
const REVIEW_BADGES = Object.freeze({
  verified: { text: { en: 'auto-review ready', zh: '可自动审查' }, tone: 'success' },
  unverified: { text: { en: 'auto-review unverified', zh: '未适配自动审查' }, tone: 'warning' },
});

/**
 * Whether a model is a verified reviewer: a live probe result wins over the
 * seed table's flag, so the badge always states the most recent measurement.
 */
function reviewReady(profile, model) {
  const measured = profile.reviewStatus?.[model.id];
  if (measured !== undefined) return measured.ok === true;
  return model.reviewVerified === true;
}

/** Build the `LlmModelInfo` view of one resolved model. */
function modelInfo(provider, model, profile) {
  return {
    provider,
    id: model.id,
    name: model.name,
    inputModalities: [...model.input],
    ...(model.release === undefined
      ? {}
      : { badge: { text: { en: model.release, zh: model.release }, tone: 'info' } }),
    reviewBadge: reviewReady(profile, model) ? REVIEW_BADGES.verified : REVIEW_BADGES.unverified,
  };
}

/**
 * The selectable effort list: the model's own levels, plus `off` when the
 * family can turn thinking off and the caller may want to.
 * @param {object} model - resolved model.
 * @returns {readonly string[]} effort ids, least to greatest.
 */
function offeredEfforts(model) {
  const declared = effortsOf(model);
  return canDisable(model) ? ['off', ...declared] : declared;
}

/** Direct Chat Completions adapter. */
class QwenAiCloudAdapter extends LlmAdapter {
  /** @param {object} config - adapter wiring. */
  constructor(config) {
    super();
    this.#config = config;
  }

  #config;

  /** @type {Map<string, { at: number, models: readonly object[] }>} */
  #catalog = new Map();

  /** Resolve the profile owning one route, or fail with `NO_ADAPTER`. */
  #profileOf(provider) {
    const profile = this.#config.profiles().get(provider);
    if (profile === undefined) throw new LlmError(`${LABEL} does not own provider "${provider}"`, 'NO_ADAPTER');
    return profile;
  }

  /**
   * List the endpoint's models, cached briefly. A route without a resolvable
   * credential keeps the built-in table instead of failing the picker.
   */
  async #liveModels(provider, profile) {
    const cached = this.#catalog.get(provider);
    if (cached !== undefined && Date.now() - cached.at < CATALOG_TTL_MS) return cached.models;
    const models = await this.#config.catalog.list(provider, profile).catch(() => []);
    this.#catalog.set(provider, { at: Date.now(), models });
    return models;
  }

  /**
   * Drop one route's cached listing so the next read refetches the endpoint.
   * @param {string} provider - provider route id.
   */
  invalidateCatalog(provider) {
    this.#catalog.delete(provider);
  }

  /**
   * Build the capability view of a model the seed table does not declare.
   * The route default covers an id no catalog knows; a catalog entry narrows
   * it to the window and modalities that source reports.
   * @param {object} profile - resolved provider profile.
   * @param {{ id: string, name?: string }} entry - listing entry or a bare id.
   * @param {{ context?: number, image?: boolean } | undefined} limits - models.dev limits.
   */
  #liveModel(profile, entry, limits) {
    return {
      id: entry.id,
      name: entry.name ?? entry.id,
      contextWindow: limits?.context ?? profile.defaultContextWindow,
      input: limits === undefined ? profile.defaultInput : limits.image === true ? ['text', 'image'] : ['text'],
      replayField: 'reasoning_content',
    };
  }

  /** @override */
  providerInfo(provider) {
    return { id: provider, name: this.#config.profiles().get(provider)?.displayName ?? provider };
  }

  /** @override */
  providerRetryPolicy(provider) {
    return this.#config.profiles().get(provider)?.retryPolicy;
  }

  /**
   * Offer what the endpoint actually serves, plus ids the deployment declared
   * itself. The seed table is a capability reference, not a menu: listing a
   * model the plan does not serve only sends the user into a failed turn.
   * @override
   */
  async listModels(provider) {
    const profile = this.#profileOf(provider);
    const offered = await this.listOffered(provider);
    if (profile.visibleModels.length === 0) return offered;
    const byId = new Map(offered.map((model) => [model.id, model]));
    return profile.visibleModels.flatMap((id) => {
      const model = byId.get(id);
      return model === undefined ? [] : [model];
    });
  }

  /**
   * Every model this route can offer, ignoring the chat-selector subset. The
   * picker needs this: filtering by the saved subset first would hide the very
   * models the user wants to add back.
   * @param {string} provider - provider route id.
   * @returns {Promise<readonly object[]>} offered models.
   */
  async listOffered(provider) {
    const profile = this.#profileOf(provider);
    const live = await this.#liveModels(provider, profile);
    // The catalog is a 7 MB download; only pay for it when the listing carries
    // an id the seed table cannot describe.
    const needsCatalog = live.some((entry) => !profile.models.some((model) => model.id === entry.id));
    const table = needsCatalog ? await this.#config.modelsDev.load() : new Map();
    const offered = [];
    const seen = new Set();
    const declared = new Set(profile.declaredModelIds);
    for (const entry of live) {
      if (seen.has(entry.id)) continue;
      if (!declared.has(entry.id) && (NON_CHAT_IDS.has(entry.id) || NON_CHAT.test(entry.id))) continue;
      seen.add(entry.id);
      const known = profile.models.find((model) => model.id === entry.id);
      offered.push(modelInfo(provider, known ?? this.#liveModel(profile, entry, limitsOf(table, entry.id)), profile));
    }
    for (const id of profile.declaredModelIds) {
      if (seen.has(id)) continue;
      seen.add(id);
      offered.push(modelInfo(provider, modelOf(profile, id), profile));
    }
    return offered;
  }

  /** @override */
  async resolveModel(provider, model) {
    const profile = this.#profileOf(provider);
    let resolved = profile.models.find((candidate) => candidate.id === model);
    if (resolved === undefined) {
      const table = await this.#config.modelsDev.load();
      resolved = this.#liveModel(profile, { id: model }, limitsOf(table, model));
    }
    const efforts = offeredEfforts(resolved);
    const defaultEffort = resolved.reasoning?.defaultEffort;
    return {
      ...modelInfo(provider, resolved, profile),
      context: { contextWindow: resolved.contextWindow },
      ...(resolved.maxTokens === undefined ? {} : { defaultMaxTokens: resolved.maxTokens }),
      ...(efforts.length === 0
        ? {}
        : {
          reasoning: {
            efforts: efforts.map((effort) => ({
              id: ReasoningEffortId(effort),
              name: effort === 'off' ? 'Off' : `${effort[0]?.toUpperCase()}${effort.slice(1)}`,
            })),
            ...(defaultEffort === undefined ? {} : { defaultEffort: ReasoningEffortId(defaultEffort) }),
          },
        }),
    };
  }

  /** @override */
  async * stream(options) {
    const profile = this.#profileOf(options.provider);
    const model = modelOf(profile, options.model);
    const image = containsImage(options.messages);
    if (image && !model.input.includes('image')) {
      throw new LlmError(
        `${LABEL}: model "${model.id}" does not accept image input`,
        'UNSUPPORTED_CONTENT',
      );
    }
    const attachments = image ? this.#config.resolveAttachments?.() : undefined;
    if (image && attachments === undefined) {
      throw new LlmError(`${LABEL}: image input requires the attachment service`, 'UNSUPPORTED_CONTENT');
    }
    const credential = await this.#config.resolveCredential(options.provider, profile);
    const body = await serializeRequest(options, model, attachments);

    const timeout = profile.timeoutMs ?? this.#config.timeoutMs;
    const signal = timeout === undefined
      ? options.signal
      : AbortSignal.any([
        ...(options.signal === undefined ? [] : [options.signal]),
        AbortSignal.timeout(timeout),
      ]);

    let response;
    try {
      response = await this.#config.requestFetch(`${credential.baseURL}/chat/completions`, {
        method: 'POST',
        headers: {
          ...profile.headers,
          authorization: `Bearer ${credential.apiKey}`,
          'content-type': 'application/json',
          accept: 'text/event-stream',
          'user-agent': `deepseek-harness-${LABEL}/${CLIENT_VERSION}`,
          'x-dashscope-cachecontrol': 'enable',
        },
        body: JSON.stringify(body),
        ...(signal === undefined ? {} : { signal }),
      });
    } catch (error) {
      if (error?.name === 'AbortError') throw error;
      throw new LlmError(
        `${LABEL}: the request to ${credential.baseURL} failed: ${error?.message ?? error}`,
        'TRANSPORT',
        { cause: error },
      );
    }

    if (!response.ok) {
      const text = await response.text().catch(() => '');
      let detail;
      try {
        detail = JSON.parse(text);
      } catch {
        detail = { message: text.slice(0, 400) };
      }
      throw providerError(response.status, detail?.error ?? detail);
    }
    if (response.body === null) {
      throw new LlmError(`${LABEL}: the response carried no body`, 'INVALID_RESPONSE');
    }
    const chunks = translateChatStream(response.body, response.status);
    yield* options.purpose === 'auto-review' ? foldReviewStream(chunks) : chunks;
  }
}

/**
 * Create the adapter bound to one plugin instance.
 * @param {object} config - wiring: profile/resolver/catalog/transport.
 * @returns {QwenAiCloudAdapter} the adapter.
 */
export function createAdapter(config) {
  return new QwenAiCloudAdapter(config);
}