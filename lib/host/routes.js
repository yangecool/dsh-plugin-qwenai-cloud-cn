/**
 * Same-origin routes of the Host half.
 *
 * The picker needs three things the settings API cannot give it: the route's
 * unfiltered offer, a forced refetch, and an auto-review probe. Every route
 * answers `{ data }` or `{ error }`, and every route sits behind the
 * connection carrier's browser gate, because the raw Web server bypasses it.
 */

/** Stable prefix for every route this plugin owns. */
const ROUTE_PREFIX = '/qwenai-cloud-cn';

/** Answer one JSON payload. */
function sendJson(response, status, body) {
  response.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  response.end(JSON.stringify(body));
}

/** Read one JSON request body, or undefined when it is empty or malformed. */
async function readBody(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  if (chunks.length === 0) return undefined;
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    return undefined;
  }
}

/** True when the request method equals `expected`. */
function isMethod(request, expected) {
  return (request.method ?? 'GET').toUpperCase() === expected;
}

/**
 * Register the plugin's routes.
 * @param {object} options - wiring.
 * @param {object} options.webServer - Host web server service.
 * @param {() => object | undefined} options.connection - connection carrier getter.
 * @param {object} options.llm - plugin LLM module.
 * @param {string} [options.route] - provider route id.
 * @returns {() => void} disposer removing every route.
 */
export function registerRoutes({ webServer, connection, llm, route = 'qwenai-cloud-cn' }) {
  const disposers = [];
  const guard = handler => async (request, response) => {
    const rejection = connection?.()?.requestRejection?.(request);
    if (rejection !== undefined) {
      response.writeHead(rejection, { 'content-type': 'text/plain; charset=utf-8' });
      response.end(rejection === 401 ? 'unauthorized\n' : 'forbidden\n');
      return;
    }
    await handler(request, response);
  };
  const route4 = (path, handler) => {
    disposers.push(webServer.register({ kind: 'exact', path: `${ROUTE_PREFIX}${path}`, handler: guard(handler) }));
  };

  route4('/api/models', async (request, response) => {
    if (!isMethod(request, 'GET')) {
      sendJson(response, 405, { error: { code: 'method_not_allowed', message: 'GET only' } });
      return;
    }
    const url = new URL(request.url ?? '/', 'http://localhost');
    const refresh = url.searchParams.get('refresh') === '1';
    const configured = llm.profiles();
    if (!configured.has(route)) {
      sendJson(response, 200, { models: [], visible: [], configured: false });
      return;
    }
    try {
      const models = refresh ? await llm.refreshOffered(route) : await llm.offeredModels(route);
      const visible = configured.get(route).visibleModels;
      sendJson(response, 200, { models, visible: [...visible], configured: true });
    } catch (error) {
      sendJson(response, 502, { error: { code: 'listing_failed', message: String(error?.message ?? error) } });
    }
  });

  route4('/api/review-check', async (request, response) => {
    if (!isMethod(request, 'POST')) {
      sendJson(response, 405, { error: { code: 'method_not_allowed', message: 'POST only' } });
      return;
    }
    const body = await readBody(request);
    const model = typeof body?.model === 'string' ? body.model : '';
    if (model === '') {
      sendJson(response, 400, { error: { code: 'invalid_request', message: 'model is required' } });
      return;
    }
    if (!llm.profiles().has(route)) {
      sendJson(response, 409, { error: { code: 'not_configured', message: 'the provider route is not configured' } });
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 120_000);
    try {
      const outcome = await llm.reviewProbe(route, model, controller.signal);
      sendJson(response, 200, outcome);
    } catch (error) {
      sendJson(response, 502, { error: { code: 'probe_failed', message: String(error?.message ?? error) } });
    } finally {
      clearTimeout(timer);
    }
  });

  return () => {
    for (const dispose of disposers.reverse()) dispose();
  };
}