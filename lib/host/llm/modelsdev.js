/**
 * Remote capability lookup for model ids the built-in table does not declare.
 *
 * Qwen Code keeps context windows in the models.dev catalog (limits and
 * modalities), refreshed daily, because its provider presets only cover the
 * ids the vendor documents. This mirrors that for unknown ids only: a declared
 * model keeps its preset window, which is the value Qwen Code also ends up
 * using for the Token Plan ids.
 *
 * The download is 7 MB, so it is fetched at most once a day, projected to the
 * ids of first-party providers, and held in memory. Any failure is silent: an
 * unknown id simply keeps the route's conservative default.
 */

/** Canonical catalog URL; Qwen Code's own env override is not reused. */
export const MODELS_DEV_URL = 'https://models.dev/api.json';

/** Replaces the catalog URL, e.g. with a corporate mirror. */
export const MODELS_DEV_URL_ENV = 'QWENAI_CLOUD_CN_MODELS_DEV_URL';

/** `off` disables the lookup entirely. */
export const MODELS_DEV_ENV = 'QWENAI_CLOUD_CN_MODELS_DEV';

/** One download serves a day, matching Qwen Code's refresh interval. */
const TTL_MS = 24 * 60 * 60 * 1000;

/**
 * First-party providers, in preference order. Mirrors republish vendor models
 * under their own aliases and limits, so they are deliberately absent: a
 * mirror's hosted-inference numbers would veto the vendor's own.
 */
const PROVIDERS = Object.freeze([
  'alibaba-cn',
  'alibaba',
  'deepseek',
  'zhipuai',
  'zai',
  'moonshotai',
  'minimax',
  'openai',
  'google',
  'anthropic',
  'xai',
  'volcengine',
]);

/**
 * Client-owned windows for ids models.dev rounds up to the next binary size
 * (1,048,576 for a 1M model, 204,800 for a 198K one). An overstated window
 * makes compaction fire too late and the request fails at the vendor, so the
 * same corrections Qwen Code applies are applied here.
 */
const CONTEXT_CORRECTIONS = Object.freeze({
  'claude-sonnet-4-5': 200_000,
  'qwen3-coder-plus': 1_000_000,
  'k3-256k': 262_144,
  'minimax-m2.5': 196_608,
  'minimax-m2.5-highspeed': 196_608,
  'glm-4.7': 202_752,
});

/** Normalize an id the way the catalog's keys are written. */
function normalizeId(id) {
  return id.trim().toLowerCase();
}

/** True when the lookup is switched off by the environment. */
function disabled() {
  return process.env[MODELS_DEV_ENV] === 'off';
}

/**
 * Project the raw payload to `id -> { context, output, image }`.
 * @param {unknown} payload - parsed models.dev document.
 * @returns {Map<string, {context?: number, output?: number, image?: boolean}>} limits by model id.
 */
export function projectCatalog(payload) {
  const models = new Map();
  if (typeof payload !== 'object' || payload === null) return models;
  for (const provider of PROVIDERS) {
    const entry = payload[provider];
    const table = entry?.models;
    if (typeof table !== 'object' || table === null) continue;
    for (const [id, model] of Object.entries(table)) {
      if (models.has(id)) continue;
      const limit = model?.limit ?? {};
      const reported = Number.isSafeInteger(limit.input)
        ? limit.input
        : (Number.isSafeInteger(limit.context) ? limit.context : undefined);
      const context = CONTEXT_CORRECTIONS[id] ?? reported;
      const output = Number.isSafeInteger(limit.output) ? limit.output : undefined;
      const modalities = Array.isArray(model?.modalities?.input) ? model.modalities.input : [];
      const image = modalities.some((modality) => modality === 'image' || modality === 'video' || modality === 'pdf');
      if (context === undefined && output === undefined) continue;
      models.set(id, {
        ...(context === undefined ? {} : { context }),
        ...(output === undefined ? {} : { output }),
        image,
      });
    }
  }
  return models;
}

/**
 * Build the lazily loaded catalog.
 * @param {object} [options] - wiring.
 * @param {typeof globalThis.fetch} [options.fetchImpl] - transport.
 * @param {object} [options.logger] - optional logger; failures are logged once.
 * @param {() => number} [options.now] - clock.
 * @returns {{load(): Promise<Map<string, object>>, lookup(id: string): Promise<object | undefined>}} the catalog.
 */
export function createModelCatalog({ fetchImpl = globalThis.fetch, logger, now = Date.now } = {}) {
  let at = 0;
  let models = new Map();
  let inflight;
  let warned = false;

  async function fetchCatalog() {
    const url = process.env[MODELS_DEV_URL_ENV] ?? MODELS_DEV_URL;
    const response = await fetchImpl(url, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return projectCatalog(await response.json());
  }

  async function load() {
    if (disabled()) return new Map();
    if (Date.now() - at < TTL_MS) return models;
    if (inflight !== undefined) return inflight;
    inflight = fetchCatalog()
      .then((next) => {
        models = next;
        at = now();
        return next;
      })
      .catch((error) => {
        if (!warned) {
          warned = true;
          logger?.warn?.(`models.dev lookup unavailable: ${error?.message ?? error}`);
        }
        return models;
      })
      .finally(() => {
        inflight = undefined;
      });
    return inflight;
  }

  return {
    load,
    /**
     * Look one id up in the catalog.
     * @param {string} id - model id.
     * @returns {Promise<{context?: number, output?: number, image?: boolean} | undefined>} its limits.
     */
    async lookup(id) {
      const table = await load();
      return table.get(id) ?? table.get(normalizeId(id));
    },
  };
}