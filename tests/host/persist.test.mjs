import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { recordProbe } from '../../lib/host/persist.js';

/** A settings stand-in recording the write. */
function fakeSettings(revision) {
  const writes = [];
  return {
    writes,
    describe: () => [{ ns: 'qwenai-cloud-cn', revision }],
    async mutate(ns, ops, expected) {
      writes.push({ ns, ops, expected });
    },
  };
}

describe('recordProbe', () => {
  it('writes the outcome at the model path with the revision it read', async () => {
    const settings = fakeSettings(7);
    await recordProbe(settings, 'qwenai-cloud-cn', 'r', 'qwen4-max', {
      ok: true, verdict: 'deny', latencyMs: 1234,
    });
    assert.equal(settings.writes.length, 1);
    const write = settings.writes[0];
    assert.equal(write.ns, 'qwenai-cloud-cn');
    assert.equal(write.expected, 7);
    assert.deepEqual(write.ops[0].path, ['providers', 'r', 'reviewStatus', 'qwen4-max']);
    assert.equal(write.ops[0].value.ok, true);
    assert.equal(write.ops[0].value.verdict, 'deny');
    assert.equal(write.ops[0].value.latencyMs, 1234);
    assert.match(write.ops[0].value.at, /^\d{4}-\d\d-\d\dT/);
  });

  it('is a no-op without a settings service', async () => {
    await assert.doesNotReject(recordProbe(undefined, 'ns', 'r', 'm', { ok: true, verdict: 'deny' }));
  });
});
