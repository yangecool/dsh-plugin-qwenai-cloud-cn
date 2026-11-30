/**
 * Lifecycle wiring for the Qwen AI Cloud (China) Token Plan adapter.
 *
 * Registrations are effects of the injected fiber: the route appears once the
 * `llm` seam exists and disappears with the plugin. The credential is a
 * credential reference (default `QWENCLOUD_TOKEN_PLAN_API_KEY`) resolved
 * through the credentials service with the launch environment as fallback.
 */

import { launchEnvironmentOf } from '@deepseek-ai/dsh-launch-environment';
import { assertUsableApiKey, LlmError } from '@deepseek-ai/dsh-llm';
import { createAdapter } from './adapter.js';
import { assertServiceable, resolveProfiles } from './config.js';
import { TOKEN_PLAN_KEY_PREFIX } from './constants.js';
import { discoverModels } from './discovery.js';

/** Stable JSON-equality check for registration-fact memoization. */
function sameJson(left, right) {
  return JSON.stringify(left) === JSON.stringify(right);
}

/**
 * Build the LLM module bound to its lifecycle dependencies.
 * @param {object} options - module wiring.
 * @param {object} [options.logger] - optional `{info,warn,debug}` logger.
 * @param {typeof globalThis.fetch} [options.fetch] - request transport; defaults to global fetch.
 * @param {string} [options.settingsNs] - settings namespace owning these routes.
 * @param {string} [options.name] - plugin and diagnostic label.
 * @returns {{apply(ctx: object, config: object): void, handle: {replace(config: object): void, dispose(): void}}} the module and its registration handle.
 */
export function createLlmModule({
  logger,
  fetch: requestFetch,
  settingsNs = 'qwenai-cloud-cn',
  name = 'qwenai-cloud-cn',
} = {}) {
  let ctx;
  let config;
  let lastRaw;
  let memoized;
  let directory;
  let directoryFacts;
  let registration;
  let registeredFacts;
  let disposeDiscovery;
  let disposed = false;
  /** Adoption notices already logged, one per route and reference. */
  const announced = new Set();

  const warn = (message, error) => {
    logger?.warn?.(message);
    if (error !== undefined) logger?.warn?.(error);
  };

  /** Resolve (and memoize by raw identity) the immutable profile map. */
  function profiles() {
    const raw = config.providers.get();
    if (raw === lastRaw && memoized !== undefined) return memoized;
    const next = resolveProfiles(structuredClone(raw), name);
    lastRaw = raw;
    memoized = next;
    return next;
  }

  /**
   * Read one credential reference from the credentials seam, or the launch
   * environment when the Host composes without that seam.
   * @param {string} ref - credential reference.
   * @returns {Promise<string | undefined>} the non-empty value.
   */
  async function readRef(ref) {
    const credentials = ctx.get('credentials');
    const hit = credentials !== undefined
      ? (await credentials.resolve(ref))?.value
      : launchEnvironmentOf(ctx).get(ref)?.value;
    return hit === undefined || hit.length === 0 ? undefined : hit;
  }

  /**
   * Resolve one route's credential and the endpoint it belongs to.
   *
   * Sources are tried in order, so the plugin works with whichever Token Plan
   * credential the profile already holds — no paste step. A key that is present
   * but wrong for its host fails loudly instead of silently falling through:
   * that shape means the user meant the plan host and mistyped the key.
   * @param {string} route - provider route id.
   * @param {object} profile - resolved profile.
   * @returns {Promise<{apiKey: string, baseURL: string, ref: string}>} the resolved source.
   * @throws {import('@deepseek-ai/dsh-llm').LlmError} `MISSING_CREDENTIAL` when no source has a value.
   */
  async function resolveCredential(route, profile) {
    const tried = [];
    for (const source of profile.sources) {
      const hit = await readRef(source.apiKeyEnv);
      if (hit === undefined) {
        tried.push(source.apiKeyEnv);
        continue;
      }
      const key = assertUsableApiKey(hit, name, source.apiKeyEnv);
      if (source.requiresTokenPlanKey && !key.startsWith(TOKEN_PLAN_KEY_PREFIX)) {
        throw new LlmError(
          `${name}: the key resolved from ${source.apiKeyEnv} is not a Token Plan key;`
          + ` ${source.baseURL} accepts "${TOKEN_PLAN_KEY_PREFIX}" keys — a pay-as-you-go key cannot`
          + ' draw down the subscription',
          'INVALID_CREDENTIAL',
        );
      }
      if (source.baseURL !== profile.baseURL && !announced.has(`${route}:${source.apiKeyEnv}`)) {
        announced.add(`${route}:${source.apiKeyEnv}`);
        logger?.info?.(`${route}: adopting ${source.apiKeyEnv} on ${source.baseURL}`);
      }
      return { apiKey: key, baseURL: source.baseURL, ref: source.apiKeyEnv };
    }
    throw new LlmError(
      `${name}: no Token Plan credential for provider route "${route}"; tried ${tried.join(', ')}.`
      + ' Store one through the credentials service, export it before launch, or let the plugin'
      + ` import it from Qwen Code (${process.env.QWEN_HOME ?? '~/.qwen'}/settings.json env)`,
      'MISSING_CREDENTIAL',
    );
  }

  /** Directory entries keeping configured routes visible before a credential arrives. */
  function directoryEntries() {
    return [...profiles().values()].map((profile) => ({
      provider: profile.provider,
      displayName: profile.displayName,
      settingsNs,
      settingsPath: ['providers', profile.provider],
      declared: false,
      defaultBaseURL: profile.baseURL,
    }));
  }

  function ensureDirectory() {
    const entries = directoryEntries();
    if (sameJson(entries, directoryFacts)) return;
    const llm = ctx.get('llm');
    if (directory === undefined) {
      if (entries.length === 0) {
        directoryFacts = entries;
        return;
      }
      directory = llm.registerConfigurableProviders(entries);
    } else {
      directory.replace(entries);
    }
    directoryFacts = entries;
  }

  function ensureRegistrationFacts() {
    const facts = [...profiles().values()]
      .map((profile) => ({
        provider: profile.provider,
        displayName: profile.displayName,
        retryPolicy: profile.retryPolicy,
      }))
      .sort((left, right) => left.provider.localeCompare(right.provider));
    if (sameJson(facts, registeredFacts)) return;
    const routes = [...profiles().keys()];
    if (registration === undefined) {
      if (routes.length === 0) {
        registeredFacts = facts;
        return;
      }
      registration = ctx.get('llm').registerAdapter(routes, adapter);
    } else {
      registration.replace(routes);
    }
    registeredFacts = facts;
  }

  /** Resolve and swap registrations against the current config, keeping the previous set on a refused update. */
  function refresh() {
    try {
      assertServiceable(config, name);
      ensureRegistrationFacts();
    } catch (error) {
      warn(`${name}: keeping the previously registered routes after a refused update`, error);
    }
    try {
      ensureDirectory();
    } catch (error) {
      warn(`${name}: keeping the previous configurable-provider directory after a refused update`, error);
    }
  }

  const adapter = createAdapter({
    profiles,
    resolveCredential,
    resolveAttachments: () => ctx.get('attachments'),
    requestFetch: requestFetch ?? globalThis.fetch,
    timeoutMs: undefined,
    catalog: {
      // Discovery follows the adopted credential's host: asking the plan host
      // with another host's key would only fail.
      list: async (provider, profile) => {
        const credential = await resolveCredential(provider, profile).catch(() => undefined);
        return discoverModels(
          { provider, baseURL: credential?.baseURL ?? profile.baseURL },
          async () => credential?.apiKey,
          name,
          requestFetch ?? globalThis.fetch,
        );
      },
    },
  });

  const storedApiKey = async (route) => {
    if (route === undefined) return undefined;
    const profile = profiles().get(route);
    if (profile === undefined) return undefined;
    try {
      return (await resolveCredential(route, profile)).apiKey;
    } catch {
      return undefined;
    }
  };

  return {
    /** Resolved provider profiles, keyed by route id; empty before `apply()`. */
    profiles() {
      return config === undefined ? new Map() : profiles();
    },
    /** Resolve one route's credential and endpoint; used by the web-search provider. */
    resolveCredential,

    /**
     * Register the adapter, its directory entries, and model discovery.
     * @param {object} pluginCtx - plugin context owning the registrations.
     * @param {{providers: {get(): object}}} pluginConfig - resolved plugin configuration.
     */
    apply(pluginCtx, pluginConfig) {
      if (disposed) throw new Error(`${name}: this module instance was disposed`);
      if (ctx !== undefined) throw new Error(`${name}: this module instance is already applied`);
      if (pluginCtx.get('llm') === undefined) {
        throw new Error(`${name}: the llm service is not mounted; inject 'llm' before applying this module`);
      }
      ctx = pluginCtx;
      config = pluginConfig;
      profiles();

      ensureDirectory();
      disposeDiscovery = pluginCtx.get('llm').registerModelDiscovery(settingsNs, (request, signal) => discoverModels(
        { ...request, ...(signal === undefined ? {} : { signal }) },
        () => storedApiKey(request.provider),
        name,
        requestFetch ?? globalThis.fetch,
      ));
      ensureRegistrationFacts();

      pluginCtx.on('loader/volatile-update', refresh);
    },

    handle: {
      /**
       * Hot-swap to a new plugin configuration.
       * @param {{providers: {get(): object}}} nextConfig - replacement configuration.
       */
      replace(nextConfig) {
        if (disposed) {
          throw new LlmError(`${name}: a disposed module cannot replace its configuration`, 'REGISTRATION_DISPOSED');
        }
        if (ctx === undefined) throw new Error(`${name}: apply() must run before replace()`);
        config = nextConfig;
        refresh();
      },

      /** Withdraw the directory entries, model discovery, and adapter routes. */
      dispose() {
        if (disposed) return;
        disposed = true;
        directory?.();
        disposeDiscovery?.();
        registration?.();
      },
    },
  };
}