/**
 * Host entry of dsh-plugin-qwenai-cloud-cn.
 *
 * Mounts the Qwen AI Cloud (China) Token Plan route on the `llm` seam and its
 * subscription search on the `web` seam. There is no Client half: the route
 * appears in the existing Models page and picker, and its credential comes
 * from the credentials service or the launch environment.
 */

import { Config } from './host/llm/config.js';
import { createLlmModule } from './host/llm/module.js';
import { recordProbe } from './host/persist.js';
import { registerRoutes } from './host/routes.js';
import { createWebSearch } from './host/websearch.js';

export { Config };

/** The plugin cannot serve a route without the LLM seam. */
export const inject = ['llm'];

/**
 * Activate the Host half.
 * @param {object} ctx - Host Cordis context.
 * @param {object} config - resolved plugin configuration.
 */
export function apply(ctx, config) {
  const logger = {
    info: (message) => ctx.logger?.info?.(`qwenai-cloud-cn: ${message}`),
    warn: (message) => ctx.logger?.warn?.(`qwenai-cloud-cn: ${message}`),
    debug: (message) => ctx.logger?.debug?.(`qwenai-cloud-cn: ${message}`),
  };
  // Expose this plugin's config as a user-settings namespace, keyed by its
  // loader entry id, so Settings → Models can read the credential reference
  // and edit the model list. Registered from the entry context, where the
  // settings service expects the owning fiber.
  const settingsNs = ctx.fiber?.entry?.options?.id ?? 'qwenai-cloud-cn';

  ctx.inject(['settings'], (settingsCtx) => {
    settingsCtx.effect(
      () => settingsCtx.settings.configure({ auto: false }, ctx.fiber),
      'qwenai-cloud-cn: settings namespace',
    );
  });
  const llm = createLlmModule({
    logger,
    settingsNs,
    // A probe result becomes the badge: the most recent measurement wins over
    // the seed table's build-time flag.
    onProbeResult: (route, model, outcome) => recordProbe(ctx.get('settings'), settingsNs, route, model, outcome),
  });

  // The route itself: adapter registration, the configurable-provider entry the
  // Models page lists, and model discovery.
  ctx.inject(['llm'], (llmCtx) => {
    llmCtx.effect(() => {
      llm.apply(llmCtx, config);
      return () => llm.handle.dispose();
    }, 'qwenai-cloud-cn: llm adapter');
  });

  // The picker needs the unfiltered offer, a forced refetch, and an Auto
  // review probe; all three sit behind the connection carrier's browser gate.
  ctx.inject(['webServer'], (webCtx) => {
    webCtx.effect(
      () => registerRoutes({
        webServer: webCtx.webServer,
        connection: () => webCtx.get('connection'),
        llm,
      }),
      'qwenai-cloud-cn: model routes',
    );
  });

  // Search is registered once the web seam exists. The settings gate lives in
  // `available()`, which the seam consults per search, so a settings save
  // applies to the next search without re-registration.
  ctx.inject(['web'], (webCtx) => {
    const search = createWebSearch({
      profiles: () => llm.profiles(),
      resolveCredential: (route, profile) => llm.resolveCredential(route, profile),
      settings: () => config.webSearch,
      sessionRoute: () => webCtx.get('agents')?.currentInitiator()?.session.requestContext()?.provider,
      requestFetch: globalThis.fetch,
      logger,
    });
    webCtx.effect(
      () => webCtx.web.registerSearchProvider(search),
      'qwenai-cloud-cn: web search provider',
    );
  });
}