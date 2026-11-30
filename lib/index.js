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
  const llm = createLlmModule({ logger, settingsNs });

  // The picker needs the unfiltered offer: the session catalog is already
  // narrowed to the saved subset, so it cannot show what is available to add
  // back. Same-origin only, behind the connection carrier's browser gate.
  ctx.inject(['webServer'], (webCtx) => {
    webCtx.effect(() => webCtx.webServer.register({
      kind: 'exact',
      path: '/qwenai-cloud-cn/api/models',
      handler: async (request, response) => {
        const rejection = webCtx.get('connection')?.requestRejection?.(request);
        if (rejection !== undefined) {
          response.writeHead(rejection, { 'content-type': 'text/plain; charset=utf-8' });
          response.end(rejection === 401 ? 'unauthorized\n' : 'forbidden\n');
          return;
        }
        const route = [...llm.profiles().keys()][0];
        const models = route === undefined ? [] : await llm.offeredModels(route);
        const visible = route === undefined ? [] : llm.profiles().get(route).visibleModels;
        response.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
        response.end(JSON.stringify({ models, visible }));
      },
    }), 'qwenai-cloud-cn: model route');
  });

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