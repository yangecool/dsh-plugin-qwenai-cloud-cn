/**
 * Model discovery against one compatible-mode endpoint.
 */

import { LlmError } from '@deepseek-ai/dsh-llm';

/** Strip trailing slashes from one base URL. */
function trimBase(baseURL) {
  return baseURL.replace(/\/+$/u, '');
}

/**
 * Interrogate `GET {baseURL}/models`.
 * @param {import('@deepseek-ai/dsh-llm').LlmModelDiscoveryRequest & { signal?: AbortSignal }} request - endpoint, optional draft key, cancellation.
 * @param {() => Promise<string | undefined>} storedApiKey - stored credential for the draft's route.
 * @param {string} label - diagnostic owner.
 * @param {typeof globalThis.fetch} fetchImpl - request transport.
 * @returns {Promise<import('@deepseek-ai/dsh-llm').LlmDiscoveredModel[]>} advertised models.
 */
export async function discoverModels(request, storedApiKey, label, fetchImpl) {
  const baseURL = typeof request.baseURL === 'string' ? trimBase(request.baseURL) : '';
  if (baseURL === '') {
    throw new LlmError(`${label}: model discovery needs a baseURL`, 'DISCOVERY_UNSUPPORTED');
  }
  const apiKey = typeof request.apiKey === 'string' && request.apiKey !== ''
    ? request.apiKey
    : await storedApiKey();
  if (apiKey === undefined || apiKey === '') {
    throw new LlmError(
      `${label}: model discovery needs a credential for ${baseURL}`,
      'MISSING_CREDENTIAL',
    );
  }
  let response;
  try {
    response = await fetchImpl(`${baseURL}/models`, {
      method: 'GET',
      headers: { authorization: `Bearer ${apiKey}`, accept: 'application/json' },
      ...(request.signal === undefined ? {} : { signal: request.signal }),
    });
  } catch (error) {
    throw new LlmError(`${label}: model discovery request failed: ${error?.message ?? error}`, 'DISCOVERY_FAILED');
  }
  if (!response.ok) {
    throw new LlmError(
      `${label}: model discovery was rejected with HTTP ${response.status}`,
      'DISCOVERY_FAILED',
      { status: response.status },
    );
  }
  let body;
  try {
    body = await response.json();
  } catch {
    throw new LlmError(`${label}: model discovery returned malformed JSON`, 'DISCOVERY_FAILED');
  }
  const entries = Array.isArray(body?.data) ? body.data : [];
  const seen = new Set();
  const models = [];
  for (const entry of entries) {
    const id = typeof entry?.id === 'string' ? entry.id : undefined;
    if (id === undefined || id === '' || seen.has(id)) continue;
    seen.add(id);
    const name = typeof entry?.name === 'string' && entry.name !== '' ? entry.name : undefined;
    models.push({ id, ...(name === undefined ? {} : { name }) });
  }
  return models;
}