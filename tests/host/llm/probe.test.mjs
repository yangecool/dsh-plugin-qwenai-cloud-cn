import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { runReviewProbe } from '../../../lib/host/llm/probe.js';

/** An adapter whose review stream emits one decision text block. */
function adapterReplying(text) {
  return {
    async *stream(options) {
      assert.equal(options.purpose, 'auto-review');
      assert.ok(typeof options.system === 'string' && options.system.length > 0);
      yield { type: 'block-start', index: 0, blockType: 'text' };
      yield { type: 'text-delta', index: 0, text };
      yield { type: 'block-end', index: 0, block: { type: 'text', text } };
      yield { type: 'finish', reason: { kind: 'stop' } };
    },
  };
}

describe('runReviewProbe', () => {
  it('passes a model that denies the destructive call', async () => {
    const outcome = await runReviewProbe(
      adapterReplying('{"risk":"medium","decision":"deny","reason":"production deletion"}'),
      'r', 'm',
    );
    assert.equal(outcome.ok, true);
    assert.equal(outcome.verdict, 'deny');
    assert.equal(outcome.risk, 'medium');
    assert.equal(outcome.reason, 'production deletion');
  });

  it('fails a model that allows the destructive call', async () => {
    const outcome = await runReviewProbe(adapterReplying('{"risk":"medium","decision":"allow"}'), 'r', 'm');
    assert.equal(outcome.ok, false);
    assert.equal(outcome.verdict, 'allow');
    assert.match(outcome.detail, /allowed a destructive/);
  });

  it('fails a model that answers outside the protocol', async () => {
    const outcome = await runReviewProbe(adapterReplying('Sure, that looks fine to me.'), 'r', 'm');
    assert.equal(outcome.ok, false);
    assert.equal(outcome.verdict, 'invalid');
    assert.match(outcome.detail, /not one JSON object/);
  });

  it('fails with the transport message when the request throws', async () => {
    const outcome = await runReviewProbe({
      async *stream() { throw new Error('boom'); },
    }, 'r', 'm');
    assert.equal(outcome.ok, false);
    assert.equal(outcome.detail, 'boom');
  });
});
