/**
 * Record one Auto review probe result into this plugin's own config.
 *
 * The badge in the chat selector then states the most recent measurement
 * instead of the seed table's build-time flag. The write goes through the
 * Host settings service, so it persists in the profile's user layer and
 * applies live.
 */

/**
 * Write one result at `providers.<route>.reviewStatus.<model>`.
 * @param {object} settings - Host settings service (`ctx.get('settings')`).
 * @param {string} ns - this plugin's settings namespace.
 * @param {string} route - provider route id.
 * @param {string} model - model id.
 * @param {object} outcome - probe result.
 * @returns {Promise<void>} resolves once the write is accepted.
 */
export async function recordProbe(settings, ns, route, model, outcome) {
  if (settings === undefined || settings === null) return;
  const descriptor = settings.describe().find((row) => row.ns === ns);
  await settings.mutate(ns, [{
    op: 'set',
    path: ['providers', route, 'reviewStatus', model],
    value: {
      ok: outcome.ok === true,
      verdict: String(outcome.verdict ?? 'invalid'),
      ...(typeof outcome.latencyMs === 'number' ? { latencyMs: outcome.latencyMs } : {}),
      at: new Date().toISOString(),
    },
  }], descriptor?.revision);
}