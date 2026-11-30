/**
 * Import the Token Plan credential Qwen Code already holds.
 *
 * Qwen Code writes provider keys into `settings.json`'s `env` section (or a
 * `.env` beside it). A machine that runs both tools should not be asked to
 * paste the same key twice, so the plugin seeds the DeepSeek Harness
 * credential store from that file once, at activation, and only when its own
 * reference is still unset.
 *
 * Values are never logged. A stored value wins over the import, so a user who
 * deliberately set a different key in DSH keeps it.
 */

import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

/** Accept only a Token Plan key; anything else is not what this plan uses. */
const KEY_PATTERN = /^sk-sp-\S+$/u;

/**
 * Qwen Code's configuration directory.
 * @returns the directory Qwen Code reads `settings.json` from.
 */
export function qwenHome() {
  return process.env.QWEN_HOME ?? join(homedir(), '.qwen');
}

/** Read one `KEY=VALUE` line out of a `.env` body. */
function fromEnvFile(body, ref) {
  for (const raw of body.split(/\r?\n/u)) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) continue;
    const at = line.indexOf('=');
    if (at <= 0) continue;
    if (line.slice(0, at).trim() !== ref) continue;
    const value = line.slice(at + 1).trim().replace(/^(['"])(.*)\1$/u, '$2');
    if (value !== '') return value;
  }
  return undefined;
}

/**
 * Find a Token Plan key Qwen Code configured for the same plan.
 * @param {string} ref - credential reference to import.
 * @param {object} [options] - lookup options.
 * @param {string} [options.home] - Qwen Code configuration directory.
 * @returns {Promise<string | undefined>} the usable key.
 */
export async function findQwenCodeKey(ref, { home = qwenHome() } = {}) {
  let settings;
  try {
    settings = JSON.parse(await readFile(join(home, 'settings.json'), 'utf8'));
  } catch {
    settings = undefined;
  }
  const configured = settings?.env?.[ref];
  if (typeof configured === 'string' && KEY_PATTERN.test(configured.trim())) {
    return configured.trim();
  }
  try {
    const value = fromEnvFile(await readFile(join(home, '.env'), 'utf8'), ref);
    if (value !== undefined && KEY_PATTERN.test(value)) return value;
  } catch {
    // No .env beside the settings file.
  }
  return undefined;
}

/**
 * Build the one-shot credential importer.
 * @param {object} options - wiring.
 * @param {() => object | undefined} options.credentials - Host credentials service getter.
 * @param {string} options.ref - reference to seed.
 * @param {object} [options.logger] - optional logger.
 * @param {() => string} [options.home] - lazy Qwen Code configuration directory.
 * @returns {() => Promise<'seeded' | 'present' | 'absent' | 'no-seam'>} the import attempt.
 */
export function createSeeder({ credentials, ref, logger, home = qwenHome }) {
  return async function seed() {
    const service = credentials();
    if (service === undefined || service === null) return 'no-seam';
    const existing = await service.resolve(ref).catch(() => undefined);
    if (existing !== undefined && existing.value !== '') return 'present';
    const value = await findQwenCodeKey(ref, { home: home() });
    if (value === undefined) return 'absent';
    await service.set(ref, value);
    logger?.info?.(`imported ${ref} from Qwen Code`);
    return 'seeded';
  };
}