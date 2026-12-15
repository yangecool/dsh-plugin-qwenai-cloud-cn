/**
 * Configuration for the Qwen AI Cloud (China) Token Plan route.
 *
 * One plugin instance may own several routes; each route is an independent
 * profile because the plan is sold per platform region and a deployment may
 * hold more than one subscription.
 */

import z from '@deepseek-ai/schemastery';
import { credentialRef } from '@deepseek-ai/dsh-credentials';
import { resolveRetryPolicy, RetryPolicySchema } from '@deepseek-ai/dsh-llm';
import { MAX_TIMER_DELAY_MS } from '@deepseek-ai/dsh-timeout';
import {
  BAILIAN_CN_BASE_URL,
  BAILIAN_CN_ENV,
  DERIVED_API_KEY_ENV,
  BAILIAN_INTL_BASE_URL,
  BAILIAN_INTL_ENV,
  DEFAULT_API_KEY_ENV,
  DEFAULT_BASE_URL,
  DEFAULT_CONTEXT_WINDOW,
  MODEL_MODALITIES,
} from './constants.js';
import { BUILT_IN_MODELS, fallbackModel } from './catalog.js';

const modelProfile = z.object({
  id: z.string().required(),
  name: z.string(),
  contextWindow: z.number().step(1).min(1),
  maxTokens: z.number().step(1).min(1),
  input: z.array(z.union([...MODEL_MODALITIES])),
  reasoningEfforts: z.array(z.string()),
  defaultEffort: z.string(),
  toggleOnly: z.boolean(),
  canDisable: z.boolean(),
  disableField: z.union(['reasoning_effort', 'enable_thinking']),
  replayField: z.union(['reasoning', 'reasoning_content']),
  release: z.string(),
});

const credentialSource = z.object({
  apiKeyEnv: z.string().required().role('credential-ref'),
  baseURL: z.string().required(),
});

const providerProfile = z.object({
  displayName: z.string(),
  baseURL: z.string(),
  apiKeyEnv: z.string().role('credential-ref'),
  credentialSources: z.array(credentialSource),
  visibleModels: z.array(z.string()),
  // Latest live probe per model id; the badge follows this over the seed flag.
  reviewStatus: z.dict(z.object({
    ok: z.boolean().required(),
    verdict: z.string().required(),
    latencyMs: z.number(),
    at: z.string(),
  })),
  models: z.array(modelProfile),
  defaultContextWindow: z.number().step(1).min(1).default(DEFAULT_CONTEXT_WINDOW),
  defaultInput: z.array(z.union([...MODEL_MODALITIES])).default(['text', 'image']),
  headers: z.dict(z.string()),
  timeoutMs: z.number().min(Number.MIN_VALUE).max(MAX_TIMER_DELAY_MS),
  retryPolicy: RetryPolicySchema,
});

export const Config = z.object({
  providers: z.dict(providerProfile).default({}).volatile(),
  webSearch: z.object({
    enabled: z.boolean().default(true),
    model: z.string().default('qwen3.8-flash'),
  }).default({}).volatile(),
});

/** Reject a non-positive-integer capability field. */
function positiveInteger(value, field, label) {
  if (!Number.isInteger(value) || value <= 0) throw new Error(`${label}: ${field} must be a positive integer`);
}

/** Reject a timer field outside Node's scheduling range. */
function timer(value, field, label) {
  if (value === undefined) return;
  if (!Number.isFinite(value) || value <= 0 || value > MAX_TIMER_DELAY_MS) {
    throw new Error(`${label}: ${field} must be positive and no greater than ${MAX_TIMER_DELAY_MS}`);
  }
}

/** Normalize and validate one absolute HTTP(S) base URL. */
function endpoint(value, label) {
  const normalized = value.replace(/\/+$/u, '');
  let parsed;
  try {
    parsed = new URL(normalized);
  } catch {
    throw new Error(`${label}: baseURL must be an absolute HTTP(S) URL`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`${label}: baseURL must use HTTP or HTTPS`);
  }
  return normalized;
}

/**
 * Merge one declared model over the built-in table.
 * Declared fields win; undeclared ones keep the seed shape, which is what
 * keeps `qwen3.8-max` a tiered Qwen model when a deployment only corrects its
 * context window.
 * @param {object} declared - configured model entry.
 * @param {object | undefined} base - built-in or fallback entry with the same id.
 * @returns {object} the resolved model.
 */
function mergeModel(declared, base) {
  // Schemastery materializes an omitted nested array as `[]`; at model level
  // that means "inherit", not "declare nothing", so an empty list must fall
  // back instead of winning.
  const declaredEfforts = declared.reasoningEfforts ?? [];
  const declaresReasoning = declaredEfforts.length > 0
    || declared.defaultEffort !== undefined
    || declared.toggleOnly === true;
  const reasoning = declaresReasoning
    ? {
      ...(declaredEfforts.length === 0 ? {} : { efforts: declaredEfforts }),
      ...(declared.defaultEffort === undefined ? {} : { defaultEffort: declared.defaultEffort }),
      ...(declared.toggleOnly === true ? { toggleOnly: true } : {}),
      ...(declared.canDisable === undefined ? {} : { canDisable: declared.canDisable }),
      ...(declared.disableField === undefined ? {} : { disableField: declared.disableField }),
    }
    : base?.reasoning;
  const declaredInput = declared.input ?? [];
  const release = declared.release ?? base?.release;
  return Object.freeze({
    id: declared.id,
    name: declared.name ?? base?.name ?? declared.id,
    contextWindow: declared.contextWindow ?? base?.contextWindow ?? DEFAULT_CONTEXT_WINDOW,
    input: Object.freeze([...(declaredInput.length > 0 ? declaredInput : (base?.input ?? ['text', 'image']))]),
    ...(reasoning === undefined ? {} : { reasoning: Object.freeze(reasoning) }),
    replayField: declared.replayField ?? base?.replayField ?? 'reasoning_content',
    ...(base?.requiresReasoningContent === true ? { requiresReasoningContent: true } : {}),
    // A declared entry overrides a seed field it names; review readiness is
    // not a field a deployment can assess, so it stays inherited.
    ...(declared.reviewVerified === true || base?.reviewVerified === true ? { reviewVerified: true } : {}),
    ...(release === undefined ? {} : { release }),
    ...(declared.maxTokens === undefined ? {} : { maxTokens: declared.maxTokens }),
  });
}

/**
 * Resolve one route's model catalog.
 * @param {object} source - configured provider profile.
 * @param {string} label - diagnostic owner.
 * @returns {readonly object[]} resolved models in picker order.
 */
function resolveModels(source, label) {
  const models = [...BUILT_IN_MODELS];
  const index = new Map(models.map((model) => [model.id, models.indexOf(model)]));
  for (const declared of source.models ?? []) {
    if (typeof declared.id !== 'string' || declared.id.trim().length === 0) {
      throw new Error(`${label}: a model entry has an empty id`);
    }
    const at = index.get(declared.id);
    if (at === undefined) {
      index.set(declared.id, models.length);
      models.push(mergeModel(declared, undefined));
    } else {
      models[at] = mergeModel(declared, models[at]);
    }
  }
  for (const model of models) {
    positiveInteger(model.contextWindow, 'contextWindow', `${label}: model "${model.id}"`);
    if (model.maxTokens !== undefined) {
      positiveInteger(model.maxTokens, 'maxTokens', `${label}: model "${model.id}"`);
    }
    if (model.input.length === 0) throw new Error(`${label}: model "${model.id}" has an empty input list`);
  }
  return Object.freeze(models);
}

/**
 * Resolve every configured route.
 * @param {Record<string, object> | undefined} providers - route-keyed profiles.
 * @param {string} [label] - diagnostic owner.
 * @returns {Map<string, object>} resolved profiles by route id.
 */
export function resolveProfiles(providers, label = 'qwenai-cloud-cn') {
  if (Array.isArray(providers)) throw new Error(`${label}: providers must be a route-keyed object`);
  const resolved = new Map();
  for (const [provider, source] of Object.entries(providers ?? {})) {
    const routeLabel = `${label}: provider "${provider}"`;
    if (provider.trim().length === 0) throw new Error(`${label}: a provider route has an empty id`);
    if (source.displayName !== undefined && source.displayName.trim().length === 0) {
      throw new Error(`${routeLabel} has an empty displayName`);
    }
    timer(source.timeoutMs, 'timeoutMs', routeLabel);
    const pinned = source.baseURL === undefined ? undefined : endpoint(source.baseURL, routeLabel);
    const defaultContextWindow = source.defaultContextWindow ?? DEFAULT_CONTEXT_WINDOW;
    positiveInteger(defaultContextWindow, 'defaultContextWindow', routeLabel);
    const defaultInput = source.defaultInput ?? ['text', 'image'];
    if (defaultInput.length === 0) throw new Error(`${routeLabel}: defaultInput must not be empty`);
    const sources = credentialSourcesOf(source, pinned, routeLabel);
    resolved.set(provider, Object.freeze({
      provider,
      displayName: source.displayName ?? 'Qwen AI Cloud (China)',
      // The effective endpoint starts at the first source and moves only when
      // that source has no credential; `baseURL` pins it instead.
      baseURL: pinned ?? sources[0].baseURL,
      ...(pinned === undefined ? {} : { pinnedBaseURL: pinned }),
      apiKeyEnv: sources[0].apiKeyEnv,
      sources: Object.freeze(sources),
      models: resolveModels(source, routeLabel),
      // Ids the deployment declared itself; the picker offers these even when
      // the endpoint listing omits them.
      declaredModelIds: Object.freeze((source.models ?? []).map((model) => model.id)),
      // An explicit chat-selector subset; empty means every offered model.
      visibleModels: Object.freeze([...(source.visibleModels ?? [])]),
      reviewStatus: Object.freeze({ ...source.reviewStatus }),
      defaultContextWindow,
      defaultInput: Object.freeze([...defaultInput]),
      headers: Object.freeze({ ...source.headers }),
      ...(source.timeoutMs === undefined ? {} : { timeoutMs: source.timeoutMs }),
      retryPolicy: resolveRetryPolicy(source.retryPolicy, `${routeLabel} retryPolicy`),
    }));
  }
  return resolved;
}

/**
 * Resolve the credential/endpoint pairs a route tries, in order.
 *
 * Without an explicit `baseURL`, the route adopts the first Token Plan
 * credential it finds — its own plan host first, then the other China
 * Token Plan host, then the international one. A key only ever travels to the
 * host it was issued for; that pairing is the reason this is a list rather
 * than one endpoint with several key names.
 * @param {object} source - configured provider profile.
 * @param {string | undefined} pinned - explicit base URL, when set.
 * @param {string} label - diagnostic owner.
 * @returns {Array<{apiKeyEnv: string, baseURL: string, requiresTokenPlanKey: boolean}>} sources in order.
 */
function credentialSourcesOf(source, pinned, label) {
  if (pinned !== undefined) {
    return [{
      apiKeyEnv: credentialRef(source.apiKeyEnv ?? DEFAULT_API_KEY_ENV),
      baseURL: pinned,
      requiresTokenPlanKey: pinned === DEFAULT_BASE_URL,
    }];
  }
  const declared = source.credentialSources ?? [];
  const entries = declared.length > 0
    ? declared.slice()
    : [
      { apiKeyEnv: source.apiKeyEnv ?? DEFAULT_API_KEY_ENV, baseURL: DEFAULT_BASE_URL },
      // What Settings → Models stores when a profile names no reference.
      { apiKeyEnv: DERIVED_API_KEY_ENV, baseURL: DEFAULT_BASE_URL },
      { apiKeyEnv: BAILIAN_CN_ENV, baseURL: BAILIAN_CN_BASE_URL },
      { apiKeyEnv: BAILIAN_INTL_ENV, baseURL: BAILIAN_INTL_BASE_URL },
    ];
  const seen = new Set();
  const sources = [];
  for (const entry of entries) {
    const baseURL = endpoint(entry.baseURL, label);
    // One host may be reached through several references, in order; only an
    // exact repeat of the same pair is redundant.
    const key = `${baseURL}\u0000${entry.apiKeyEnv}`;
    if (seen.has(key)) continue;
    seen.add(key);
    sources.push({
      apiKeyEnv: credentialRef(entry.apiKeyEnv),
      baseURL,
      requiresTokenPlanKey: baseURL === DEFAULT_BASE_URL,
    });
  }
  if (sources.length === 0) throw new Error(`${label}: credentialSources must not be empty`);
  return sources;
}

/**
 * Resolve and validate every configured route without side effects.
 * @param {{providers: {get(): object}}} config - plugin configuration.
 * @param {string} [label] - diagnostic owner.
 */
export function assertServiceable(config, label = 'qwenai-cloud-cn') {
  resolveProfiles(structuredClone(config.providers.get()), label);
}

/**
 * Resolve one model against a route profile, falling back to a conservative
 * view for an id only discovery knows.
 * @param {object} profile - resolved provider profile.
 * @param {string} model - model id.
 * @returns {object} the resolved model.
 */
export function modelOf(profile, model) {
  return profile.models.find((candidate) => candidate.id === model) ?? fallbackModel(model, profile);
}