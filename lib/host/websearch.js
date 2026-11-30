/**
 * Subscription web search for Qwen AI Cloud (China) Token Plan sessions.
 *
 * The plan serves the server-side `web_search` tool on the Responses API with
 * the same `sk-sp-` key, so a search is one side request that never touches
 * the conversation: no tool declaration enters the main chat request, and no
 * hosted-tool prompt is needed. Citations come from `url_citation`
 * annotations and opened/candidate URLs reported by `web_search_call` items.
 *
 * The provider yields inside a live session on another route, so a second
 * search-capable subscription keeps its own search provider and the seam does
 * not report `WEB_PROVIDER_AMBIGUOUS`.
 */

/** Stable id this provider registers under. */
export const SEARCH_PROVIDER_ID = 'qwenai-cloud-cn';

/** Prefix Qwen Code uses for the side request. */
const QUERY_INSTRUCTION = 'Perform a web search for the query: ';

/** Give up on one search after this long. */
const SEARCH_TIMEOUT_MS = 60_000;

/** True for a non-array object. */
function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Collect sources and answer text from one Responses reply.
 * @param {object | undefined} response - terminal `response` object.
 * @param {readonly object[]} items - output items seen on the stream.
 * @param {string} text - streamed answer text.
 * @returns {{ content: string, sources: Array<{url: string, title?: string}> }} the result.
 */
export function collectSearchResult(response, items, text) {
  const output = Array.isArray(response?.output) ? response.output : items;
  const seen = new Set();
  const sources = [];
  const add = (url, title) => {
    if (typeof url !== 'string' || url === '' || seen.has(url)) return;
    seen.add(url);
    const clean = typeof title === 'string' ? title.trim() : '';
    sources.push({ url, ...(clean !== '' && clean !== url ? { title: clean } : {}) });
  };
  for (const item of output) {
    if (!isRecord(item)) continue;
    if (item.type === 'web_search_call') {
      const action = isRecord(item.action) ? item.action : {};
      for (const source of Array.isArray(action.sources) ? action.sources : []) {
        if (isRecord(source)) add(source.url, source.title);
      }
      for (const url of Array.isArray(item.urls) ? item.urls : []) add(url);
    }
    for (const block of Array.isArray(item.content) ? item.content : []) {
      if (!isRecord(block)) continue;
      for (const annotation of Array.isArray(block.annotations) ? block.annotations : []) {
        if (isRecord(annotation) && annotation.type === 'url_citation') add(annotation.url, annotation.title);
      }
    }
  }
  const streamed = typeof response?.output_text === 'string' && response.output_text !== ''
    ? response.output_text
    : text;
  return { content: streamed, sources };
}

/**
 * Read one Responses SSE stream to its terminal object.
 * @param {ReadableStream<Uint8Array>} stream - response body.
 * @returns {Promise<{ response?: object, items: object[], text: string }>} collected state.
 */
async function readResponsesStream(stream) {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let response;
  let text = '';
  const items = [];
  const consume = (frame) => {
    for (const line of frame.split(/\r?\n/u)) {
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (data === '' || data === '[DONE]') continue;
      let payload;
      try {
        payload = JSON.parse(data);
      } catch {
        continue;
      }
      if (!isRecord(payload)) continue;
      if (payload.error !== undefined) {
        const detail = isRecord(payload.error) ? payload.error : payload;
        throw new Error(`qwenai-cloud-cn search: ${detail.message ?? 'provider error'}`);
      }
      if (payload.type === 'response.output_text.delta' && typeof payload.delta === 'string') {
        text += payload.delta;
      } else if (payload.type === 'response.output_item.done' && isRecord(payload.item)) {
        items.push(payload.item);
      } else if (payload.type === 'response.completed' && isRecord(payload.response)) {
        response = payload.response;
      } else if (isRecord(payload.response) && payload.response.object === 'response') {
        response = payload.response;
      }
    }
  };
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      for (;;) {
        const match = /\r?\n\r?\n/u.exec(buffer);
        if (match === null) break;
        const frame = buffer.slice(0, match.index);
        buffer = buffer.slice(match.index + match[0].length);
        consume(frame);
      }
    }
    buffer += decoder.decode();
    if (buffer.trim() !== '') consume(buffer);
  } finally {
    reader.releaseLock();
  }
  return { response, items, text };
}

/**
 * Build the web-search provider for one plugin instance.
 * @param {object} options - wiring.
 * @param {() => Map<string, object>} options.profiles - resolved provider profiles.
 * @param {(route: string, profile: object) => Promise<{apiKey: string, baseURL: string}>} options.resolveCredential - credential and endpoint resolution.
 * @param {() => { enabled?: boolean, model?: string } | undefined} options.settings - live search settings.
 * @param {() => string | undefined} options.sessionRoute - current session's provider route.
 * @param {typeof globalThis.fetch} options.requestFetch - request transport.
 * @param {object} [options.logger] - optional logger.
 * @returns {object} the DSH web-seam search provider.
 */
export function createWebSearch({ profiles, resolveCredential, settings, sessionRoute, requestFetch, logger }) {
  /** The route this search speaks to: the session's own route when it is ours. */
  function routeFor() {
    const configured = profiles();
    const route = sessionRoute();
    if (route !== undefined && configured.has(route)) return route;
    return configured.keys().next().value;
  }

  return {
    id: SEARCH_PROVIDER_ID,
    title: 'Qwen AI Cloud (China)',

    /** Usable when enabled, configured, and not inside another route's session. */
    available() {
      if (settings()?.enabled === false) return false;
      if (profiles().size === 0) return false;
      const route = sessionRoute();
      return route === undefined || profiles().has(route);
    },

    /** Whether a search for the given model route can authenticate. */
    async ready() {
      const route = routeFor();
      if (route === undefined) return false;
      try {
        await resolveCredential(route, profiles().get(route));
        return true;
      } catch {
        return false;
      }
    },

    /**
     * Session ownership: conversations on one of our routes search here.
     * @param {string} routeId - provider route id of the requesting session.
     * @returns true for a configured route.
     */
    ownsSessionProvider(routeId) {
      return profiles().has(routeId);
    },

    /**
     * Run one search through the plan's Responses endpoint.
     * @param {{ query: string }} request - the seam's query.
     * @param {AbortSignal} [signal] - caller cancellation.
     * @returns {Promise<{ content?: string, sources: object[], truncated: boolean }>} citeable sources.
     */
    async search(request, signal) {
      const query = typeof request?.query === 'string' ? request.query.trim() : '';
      if (query === '') throw new Error('qwenai-cloud-cn search: the query is empty');
      const route = routeFor();
      if (route === undefined) throw new Error('qwenai-cloud-cn search: no provider route is configured');
      const profile = profiles().get(route);
      const credential = await resolveCredential(route, profile);
      const model = settings()?.model ?? 'qwen3.8-flash';
      const timeout = AbortSignal.timeout(SEARCH_TIMEOUT_MS);
      const combined = signal === undefined ? timeout : AbortSignal.any([signal, timeout]);
      let response;
      try {
        response = await requestFetch(`${credential.baseURL}/responses`, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${credential.apiKey}`,
            'content-type': 'application/json',
            accept: 'text/event-stream',
            'x-dashscope-cachecontrol': 'enable',
          },
          body: JSON.stringify({
            model,
            input: `${QUERY_INSTRUCTION}${query}`,
            stream: true,
            store: false,
            tools: [{ type: 'web_search' }],
          }),
          signal: combined,
        });
      } catch (error) {
        throw new Error(`qwenai-cloud-cn search: the request failed: ${error?.message ?? error}`);
      }
      if (!response.ok || response.body === null) {
        const text = await response.text().catch(() => '');
        logger?.warn?.(`qwenai-cloud-cn search: HTTP ${response.status}`);
        throw new Error(`qwenai-cloud-cn search: HTTP ${response.status} ${text.slice(0, 200)}`);
      }
      const collected = await readResponsesStream(response.body);
      const result = collectSearchResult(collected.response, collected.items, collected.text);
      if (result.sources.length === 0 && result.content === '') {
        throw new Error('qwenai-cloud-cn search: the response carried no result');
      }
      return {
        ...(result.content === '' ? {} : { content: result.content }),
        sources: result.sources,
        truncated: false,
      };
    },
  };
}