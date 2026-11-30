/**
 * Built-in model catalog and per-family wire behavior.
 *
 * The table mirrors Qwen Code's `qwencloud-token-plan` preset, which filters
 * `kimi-k3` out of the standard QwenCloud catalog because that id answers
 * `model_not_found` on this plan. Everything else about the plan is
 * discovered from `GET /models`; the seed table only supplies the reasoning
 * shapes discovery cannot report.
 *
 * `replayField` is the assistant-history field each family reads back:
 * Qwen chat templates read `reasoning`, DeepSeek and GLM read
 * `reasoning_content`. Wrong field: the second tool-calling turn is rejected
 * with HTTP 400.
 */

/** @typedef {'reasoning' | 'reasoning_content'} ReplayField */

/**
 * @typedef {object} BuiltinModel
 * @property {string} id
 * @property {string} name
 * @property {number} contextWindow
 * @property {readonly string[]} input
 * @property {{ efforts?: readonly string[], defaultEffort?: string, toggleOnly?: boolean, canDisable?: boolean, disableField?: 'reasoning_effort' | 'enable_thinking' }} [reasoning]
 * @property {ReplayField} replayField
 * @property {boolean} [requiresReasoningContent] - send `''` on assistant turns that carry no reasoning.
 */

/** Tiered Qwen family: `reasoning_effort` carries the level, `none` disables. */
const QWEN_TIERED = Object.freeze({
  efforts: Object.freeze(['low', 'medium', 'xhigh']),
  defaultEffort: 'xhigh',
  disableField: 'reasoning_effort',
});

/** Qwen4 family drops `medium`. */
const QWEN4_TIERED = Object.freeze({
  efforts: Object.freeze(['low', 'high', 'xhigh']),
  defaultEffort: 'high',
  disableField: 'reasoning_effort',
});

/** DeepSeek on DashScope: the boolean switches thinking, the effort picks the level. */
const DEEPSEEK_TIERED = Object.freeze({
  efforts: Object.freeze(['low', 'high', 'max']),
  defaultEffort: 'high',
  disableField: 'enable_thinking',
});

/** @type {readonly BuiltinModel[]} */
export const BUILT_IN_MODELS = Object.freeze([
  Object.freeze({
    id: 'qwen3.8-max',
    name: 'Qwen3.8 Max',
    contextWindow: 1_000_000,
    input: Object.freeze(['text', 'image']),
    reasoning: QWEN_TIERED,
    replayField: 'reasoning',
  }),
  Object.freeze({
    id: 'qwen4-max',
    name: 'Qwen4 Max',
    contextWindow: 1_000_000,
    input: Object.freeze(['text', 'image']),
    reasoning: QWEN4_TIERED,
    replayField: 'reasoning',
  }),
  Object.freeze({
    id: 'qwen3.7-plus',
    name: 'Qwen3.7 Plus',
    contextWindow: 1_000_000,
    input: Object.freeze(['text', 'image']),
    reasoning: Object.freeze({ toggleOnly: true }),
    replayField: 'reasoning',
  }),
  Object.freeze({
    id: 'qwen3.8-flash',
    name: 'Qwen3.8 Flash',
    contextWindow: 1_000_000,
    input: Object.freeze(['text', 'image']),
    reasoning: QWEN_TIERED,
    replayField: 'reasoning',
  }),
  Object.freeze({
    id: 'deepseek-v4-pro-0813',
    name: 'DeepSeek V4 Pro 0813',
    contextWindow: 1_000_000,
    input: Object.freeze(['text']),
    reasoning: DEEPSEEK_TIERED,
    replayField: 'reasoning_content',
    requiresReasoningContent: true,
  }),
  Object.freeze({
    id: 'deepseek-v4.1-flash',
    name: 'DeepSeek V4.1 Flash',
    contextWindow: 1_000_000,
    input: Object.freeze(['text', 'image']),
    reasoning: DEEPSEEK_TIERED,
    replayField: 'reasoning_content',
    requiresReasoningContent: true,
  }),
  // The platform documents three effort levels for glm-5.3 without naming
  // them, so the seed offers the toggle only rather than inventing tiers.
  Object.freeze({
    id: 'glm-5.3',
    name: 'GLM-5.3',
    contextWindow: 1_000_000,
    input: Object.freeze(['text']),
    reasoning: Object.freeze({ toggleOnly: true }),
    replayField: 'reasoning_content',
    requiresReasoningContent: true,
  }),
]);

/**
 * Conservative capability view for an id only the live listing serves.
 * It declares no thinking shape: guessing a field for an unknown model is how
 * a working turn becomes an HTTP 400.
 * @param {string} id - model id the endpoint advertised.
 * @param {{ defaultContextWindow: number, defaultInput: readonly string[] }} profile - route fallbacks.
 * @returns {BuiltinModel} the resolved model view.
 */
export function fallbackModel(id, profile) {
  return Object.freeze({
    id,
    name: id,
    contextWindow: profile.defaultContextWindow,
    input: profile.defaultInput,
    replayField: 'reasoning_content',
  });
}

/**
 * Resolve the approved efforts for one model, least to greatest.
 * @param {BuiltinModel} model - resolved model.
 * @returns {readonly string[]} empty when the model only toggles thinking.
 */
export function effortsOf(model) {
  return model.reasoning?.efforts ?? [];
}

/**
 * Whether this model can turn thinking off at all.
 * @param {BuiltinModel} model - resolved model.
 * @returns true when a disable shape exists.
 */
export function canDisable(model) {
  return model.reasoning !== undefined && model.reasoning.canDisable !== false;
}