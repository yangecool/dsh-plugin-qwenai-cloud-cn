/**
 * Lifecycle wiring for the Qwen AI Cloud (China) Token Plan adapter.
 *
 * Registrations are effects of the injected fiber: the route appears once the
 * `llm` seam exists and disappears with the plugin. The credential is a
 * credential reference (default `QWENCLOUD_TOKEN_PLAN_API_KEY`) resolved
 * through the credentials service with the launch environment as fallback.
 */

import { launchEnvironmentOf } from '@deepseek-ai/dsh-launch-environment';
import { normalizeApiKey } from '@deepseek-ai/dsh-credentials';
import { LlmError } from '@deepseek-ai/dsh-llm';
import { createAdapter } from './adapter.js';
import { assertServiceable, resolveProfiles } from './config.js';
import { TOKEN_PLAN_KEY_PREFIX } from './constants.js';
import { discoverModels } from './discovery.js';
import { createModelCatalog } from './modelsdev.js';
import { runReviewProbe } from './probe.js';
import { DEFAULT_BASE_URL } from './constants.js';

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
 * @param {(route: string, model: string, outcome: object) => Promise<void>} [options.onProbeResult] - persistence hook for probe results.
 * @returns {{apply(ctx: object, config: object): void, handle: {replace(config: object): void, dispose(): void}}} the module and its registration handle.
 */
export function createLlmModule({
  logger,
  fetch: requestFetch,
  settingsNs,
  name = 'qwenai-cloud-cn',
  onProbeResult,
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
  /** Pending handover retry while another adapter still owns the route id. */
  let handoverTimer;
  /** Handover attempts so far; the wait is bounded. */
  let handoverAttempts = 0;
  /** Adoption notices already logged, one per route and reference. */
  const announced = new Set();
  /** Namespace owning this plugin's config: its own loader entry id. */
  const namespace = settingsNs ?? 'qwenai-cloud-cn';
  /** Route offered before any profile exists in the user settings layer. */
  const DEFAULT_ROUTE = 'qwenai-cloud-cn';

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
      const checked = normalizeApiKey(hit);
      if (!checked.ok) {
        throw new LlmError(
          checked.reason === 'empty'
            ? `${name}: the API key resolved from ${source.apiKeyEnv} is blank; set ${source.apiKeyEnv} to the raw key`
              + ' (the web Models page writes it) or export it in the launching environment'
            : `${name}: the API key resolved from ${source.apiKeyEnv} contains characters no HTTP header can carry;`
              + ` set ${source.apiKeyEnv} to the raw key alone (the web Models page writes it)`,
          'INVALID_CREDENTIAL',
        );
      }
      const key = checked.value;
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

  /**
   * Directory entries offered to Settings → Models. One default route is
   * always offered, so the page can add the provider and write its profile
   * into the user settings layer; a base-layer profile would make every field
   * read-only there.
   */
  function directoryEntries() {
    const entries = [...profiles().values()].map((profile) => ({
      provider: profile.provider,
      displayName: profile.displayName,
      settingsNs: namespace,
      settingsPath: ['providers', profile.provider],
      declared: false,
      defaultBaseURL: profile.baseURL,
    }));
    if (entries.length === 0) {
      entries.push({
        provider: DEFAULT_ROUTE,
        displayName: 'Qwen AI Cloud (China) Token Plan',
        settingsNs: namespace,
        settingsPath: ['providers', DEFAULT_ROUTE],
        declared: false,
        defaultBaseURL: DEFAULT_BASE_URL,
      });
    }
    return entries;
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
      try {
        directory = llm.registerConfigurableProviders(entries);
      } catch (error) {
        // Another adapter (llm-pi-ai) already declares this route id in its own
        // catalog. Its row is the one the Models page shows; this plugin only
        // supplies the live adapter behind it, so the duplicate is expected.
        if (error?.code !== 'DUPLICATE_DIRECTORY') throw error;
        logger?.debug?.(`${name}: ${error.message}`);
        directoryFacts = entries;
        return;
      }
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
      try {
        registration = ctx.get('llm').registerAdapter(routes, adapter);
        handoverAttempts = 0;
      } catch (error) {
        if (error?.code !== 'DUPLICATE_ADAPTER') throw error;
        // Handover: the previous owner of this route id (llm-pi-ai's configured
        // profile) is still registered. Keep retrying briefly so the id moves
        // over as soon as that owner drops it, instead of leaving the route
        // missing until the next reload.
        if (handoverAttempts === 0) {
          logger?.info?.(`${name}: waiting for ${routes.join(', ')} to be released`);
        }
        handoverAttempts += 1;
        if (handoverAttempts > 40) {
          warn(`${name}: ${routes.join(', ')} is still owned by another adapter; giving up the handover`);
          return;
        }
        handoverTimer ??= setInterval(() => {
          handoverTimer = undefined;
          if (!disposed) refresh();
        }, 300);
        return;
      }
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

  const modelsDev = createModelCatalog({ fetchImpl: requestFetch ?? globalThis.fetch, logger });

  const adapter = createAdapter({
    profiles,
    modelsDev,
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
    /** Every model a route offers, before the chat-selector subset applies. */
    offeredModels(route) {
      return adapter.listOffered(route);
    },
    /** Force a refetch of the endpoint listing, then answer with the fresh offer. */
    async refreshOffered(route) {
      adapter.invalidateCatalog(route);
      return adapter.listOffered(route);
    },
    /**
     * Probe one model against the auto-review protocol, then record the result
     * so the badge states the most recent measurement.
     * @param {string} route - provider route id.
     * @param {string} model - model id.
     * @param {AbortSignal} [signal] - cancellation.
     * @returns {Promise<object>} the probe outcome, with `persisted` set.
     */
    async reviewProbe(route, model, signal) {
      const outcome = await runReviewProbe(adapter, route, model, signal);
      let persisted = false;
      if (onProbeResult !== undefined) {
        try {
          await onProbeResult(route, model, outcome);
          persisted = true;
        } catch (error) {
          warn(`${name}: could not record the review probe for "${model}"`, error);
        }
      }
      return { ...outcome, persisted };
    },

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
      disposeDiscovery = pluginCtx.get('llm').registerModelDiscovery(namespace, (request, signal) => discoverModels(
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
        if (handoverTimer !== undefined) clearInterval(handoverTimer);
        directory?.();
        disposeDiscovery?.();
        registration?.();
      },
    },
  };
}