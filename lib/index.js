/**
 * Host entry of dsh-plugin-qwenai-cloud-cn.
 *
 * Mounts the Qwen AI Cloud (China) Token Plan route on the `llm` seam and its
 * subscription search on the `web` seam. There is no Client half: the route
 * appears in the existing Models page and picker, and its credential comes
 * from the credentials service or the launch environment.
 */

import { DEFAULT_API_KEY_ENV } from './host/llm/constants.js';
import { Config } from './host/llm/config.js';
import { createLlmModule } from './host/llm/module.js';
import { createSeeder } from './host/seed.js';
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
  const llm = createLlmModule({ logger });

  // Import the key Qwen Code already configured, so a machine running both
  // tools does not ask for the same credential twice. The import only fills an
  // unset reference; a stored key always wins.
  const seed = createSeeder({
    credentials: () => ctx.get('credentials'),
    ref: DEFAULT_API_KEY_ENV,
    logger,
  });
  void seed().catch((error) => logger.warn(`credential import failed: ${error?.message ?? error}`));

  ctx.inject(['llm'], (llmCtx) => {
    llmCtx.effect(() => {
      llm.apply(llmCtx, config);
      return () => llm.handle.dispose();
    }, 'qwenai-cloud-cn: llm adapter');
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