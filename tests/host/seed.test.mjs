import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSeeder, findQwenCodeKey } from '../../lib/host/seed.js';

const REF = 'QWENCLOUD_TOKEN_PLAN_API_KEY';

/** Create a temporary Qwen Code home. */
async function home(files = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'qwen-home-'));
  for (const [name, body] of Object.entries(files)) {
    await writeFile(join(dir, name), body);
  }
  return dir;
}

/** A credentials stand-in that records writes. */
function fakeCredentials(existing) {
  const writes = [];
  return {
    writes,
    async resolve() {
      return existing === undefined ? undefined : { value: existing, source: 'stored' };
    },
    async set(ref, value) {
      writes.push([ref, value]);
    },
  };
}

describe('findQwenCodeKey', () => {
  it('reads the key Qwen Code stored in settings.json', async () => {
    const dir = await home({
      'settings.json': JSON.stringify({ env: { [REF]: 'sk-sp-from-qwen-code' } }),
    });
    assert.equal(await findQwenCodeKey(REF, { home: dir }), 'sk-sp-from-qwen-code');
  });

  it('falls back to a .env beside the settings file', async () => {
    const dir = await home({ '.env': `# comment\nOTHER=1\n${REF}="sk-sp-from-dotenv"\n` });
    assert.equal(await findQwenCodeKey(REF, { home: dir }), 'sk-sp-from-dotenv');
  });

  it('ignores a value that is not a Token Plan key', async () => {
    const dir = await home({ 'settings.json': JSON.stringify({ env: { [REF]: 'sk-plain' } }) });
    assert.equal(await findQwenCodeKey(REF, { home: dir }), undefined);
  });

  it('returns undefined without a Qwen Code home', async () => {
    const dir = await home();
    assert.equal(await findQwenCodeKey(REF, { home: dir }), undefined);
  });
});

describe('createSeeder', () => {
  it('writes an unset reference from Qwen Code', async () => {
    const dir = await home({
      'settings.json': JSON.stringify({ env: { [REF]: 'sk-sp-imported' } }),
    });
    const credentials = fakeCredentials(undefined);
    const messages = [];
    const seed = createSeeder({
      credentials: () => credentials,
      ref: REF,
      home: () => dir,
      logger: { info: (message) => messages.push(message) },
    });
    assert.equal(await seed(), 'seeded');
    assert.deepEqual(credentials.writes, [[REF, 'sk-sp-imported']]);
    assert.ok(messages.some((message) => message.includes(REF)));
    assert.ok(!messages.some((message) => message.includes('sk-sp-imported')));
  });

  it('never overwrites a stored key', async () => {
    const dir = await home({
      'settings.json': JSON.stringify({ env: { [REF]: 'sk-sp-imported' } }),
    });
    const credentials = fakeCredentials('sk-sp-stored');
    const seed = createSeeder({ credentials: () => credentials, ref: REF, home: () => dir });
    assert.equal(await seed(), 'present');
    assert.deepEqual(credentials.writes, []);
  });

  it('reports absence when neither side has a key', async () => {
    const dir = await home();
    const credentials = fakeCredentials(undefined);
    const seed = createSeeder({ credentials: () => credentials, ref: REF, home: () => dir });
    assert.equal(await seed(), 'absent');
    assert.deepEqual(credentials.writes, []);
  });

  it('does nothing when the Host composes without a credentials seam', async () => {
    const seed = createSeeder({ credentials: () => undefined, ref: REF, home: () => '/nonexistent' });
    assert.equal(await seed(), 'no-seam');
  });
});