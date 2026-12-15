/**
 * Built-in model catalog and per-family wire behavior.
 *
 * The table mirrors Qwen Code's Bailian Token Plan preset
 * (`packages/core/src/providers/presets/alibaba-token-plan.ts`): the same ids,
 * the same context windows, the same reasoning shapes. Qwen Code never reads
 * capabilities from the endpoint — `/models` answers with ids only — so a chat
 * model's context window and thinking levels have to be declared here.
 *
 * `replayField` is the assistant-history field each family reads back: Qwen
 * chat templates read `reasoning`, DeepSeek and GLM read `reasoning_content`.
 * Wrong field: the second tool-calling turn is rejected with HTTP 400.
 */

/** @typedef {'reasoning' | 'reasoning_content'} ReplayField */

/**
 * @typedef {object} BuiltinModel
 * @property {string} id
 * @property {string} name
 * @property {number} contextWindow
 * @property {readonly string[]} input
 * @property {{ efforts?: readonly string[], aliases?: Record<string, string>, defaultEffort?: string, toggleOnly?: boolean, canDisable?: boolean, disableField?: 'reasoning_effort' | 'enable_thinking' }} [reasoning]
 * @property {ReplayField} replayField
 * @property {boolean} [requiresReasoningContent] - send `''` on assistant turns that carry no reasoning.
 * @property {boolean} [reviewVerified] - the model refused a destructive production call in a live Auto review probe.
 * @property {string} [release] - dated snapshot suffix shown as the selector badge, e.g. `1214`.
 */

/** Tiered Qwen family on DashScope: the level rides `reasoning_effort`, `none` disables. */
const QWEN_TIERED = Object.freeze({
  efforts: Object.freeze(['low', 'medium', 'high', 'xhigh', 'max']),
  defaultEffort: 'xhigh',
  disableField: 'reasoning_effort',
});

/**
 * Qwen4 family: the official ladder tops out at `xhigh`. The service still
 * maps a legacy `max` onto `xhigh`, so a session saved with `max` keeps
 * working through `aliases` without the level being offered again.
 */
const QWEN4_TIERED = Object.freeze({
  efforts: Object.freeze(['low', 'medium', 'high', 'xhigh']),
  aliases: Object.freeze({ max: 'xhigh' }),
  defaultEffort: 'high',
  disableField: 'reasoning_effort',
});

/** DeepSeek on DashScope: the boolean switches thinking, the effort picks the level. */
const DEEPSEEK_TIERED = Object.freeze({
  efforts: Object.freeze(['low', 'high', 'max']),
  defaultEffort: 'high',
  disableField: 'enable_thinking',
});

/** `deepseek-v4-pro` exposes only the top two levels. */
const DEEPSEEK_PRO_TIERED = Object.freeze({
  efforts: Object.freeze(['high', 'max']),
  defaultEffort: 'high',
  disableField: 'enable_thinking',
});

/**
 * GLM-5.3 and GLM-5.4 on DashScope: the level rides `reasoning_effort`, and
 * `enable_thinking` may only be true, so thinking cannot be turned off.
 * Omitting the field behaves like `max`, which stays the default.
 */
const GLM_TIERED = Object.freeze({
  efforts: Object.freeze(['low', 'high', 'max']),
  defaultEffort: 'max',
  canDisable: false,
  disableField: 'reasoning_effort',
});

/** Toggle-only models: `enable_thinking` is the whole vocabulary. */
const TOGGLE = Object.freeze({ toggleOnly: true });

/** Declare one Qwen-family model (reasoning replays as `reasoning`). */
function qwen(id, name, input, reasoning = TOGGLE, reviewVerified = false) {
  return Object.freeze({
    id,
    name,
    contextWindow: 1_000_000,
    input: Object.freeze(input),
    reasoning,
    replayField: 'reasoning',
    ...(reviewVerified ? { reviewVerified: true } : {}),
  });
}

/** Declare one DeepSeek/GLM-family model (reasoning replays as `reasoning_content`). */
function compat(id, name, input, reasoning = TOGGLE, reviewVerified = false) {
  return Object.freeze({
    id,
    name,
    contextWindow: 1_000_000,
    input: Object.freeze(input),
    reasoning,
    replayField: 'reasoning_content',
    requiresReasoningContent: true,
    ...(reviewVerified ? { reviewVerified: true } : {}),
  });
}

/** Declare one dated DeepSeek snapshot: its release suffix rides the badge. */
function snapshot(id, name, release, input, reasoning, reviewVerified = false) {
  return Object.freeze({ ...compat(id, name, input, reasoning, reviewVerified), release });
}

/** @type {readonly BuiltinModel[]} */
export const BUILT_IN_MODELS = Object.freeze([
  // Qwen family.
  qwen('qwen3.8-max', 'Qwen3.8 Max', ['text', 'image'], QWEN_TIERED, true),
  qwen('qwen3.8-flash', 'Qwen3.8 Flash', ['text', 'image'], QWEN_TIERED),
  qwen('qwen4-max', 'Qwen4 Max', ['text', 'image'], QWEN4_TIERED, true),
  qwen('qwen3.7-plus', 'Qwen3.7 Plus', ['text', 'image']),
  qwen('qwen3.7-max', 'Qwen3.7 Max', ['text']),
  qwen('qwen3.6-flash', 'Qwen3.6 Flash', ['text', 'image']),
  // DeepSeek on DashScope.
  compat('deepseek-v4-pro', 'DeepSeek-V4-Pro', ['text'], DEEPSEEK_PRO_TIERED),
  snapshot('deepseek-v4-flash-0731', 'DeepSeek-V4-Flash', '0731', ['text'], DEEPSEEK_TIERED),
  compat('deepseek-v4.1-flash', 'DeepSeek-V4.1-Flash', ['text', 'image'], DEEPSEEK_TIERED, true),
  snapshot('deepseek-v4.1-flash-1017', 'DeepSeek-V4.1-Flash', '1017', ['text', 'image'], DEEPSEEK_TIERED, true),
  snapshot('deepseek-v4.1-flash-1214', 'DeepSeek-V4.1-Flash', '1214', ['text', 'image'], DEEPSEEK_TIERED, true),
  snapshot('deepseek-v4-pro-0813', 'DeepSeek-V4-Pro', '0813', ['text'], DEEPSEEK_TIERED, true),
  // GLM. GLM-5.4 documents a 1M window and a 128K output cap, which the
  // rounded 1M default would understate; its input modalities also list video,
  // which the Harness modality vocabulary cannot express.
  Object.freeze({
    ...compat('glm-5.4', 'GLM-5.4', ['text', 'image'], GLM_TIERED),
    contextWindow: 1_048_576,
    maxTokens: 131_072,
  }),
  compat('glm-5.3', 'GLM-5.3', ['text'], GLM_TIERED, true),
  compat('glm-5.2', 'GLM-5.2', ['text']),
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