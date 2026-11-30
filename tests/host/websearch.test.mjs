import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { collectSearchResult } from '../../lib/host/websearch.js';

describe('collectSearchResult', () => {
  it('reads citations from message annotations and searched urls', () => {
    const result = collectSearchResult({
      output_text: 'answer',
      output: [
        {
          type: 'web_search_call',
          action: { sources: [{ type: 'url', url: 'https://example.com/a', title: 'A' }] },
          urls: ['https://example.com/b'],
        },
        {
          type: 'message',
          content: [{
            annotations: [
              { type: 'url_citation', url: 'https://example.com/a', title: 'A' },
              { type: 'url_citation', url: 'https://example.com/c', title: 'c' },
            ],
          }],
        },
      ],
    }, [], '');
    assert.equal(result.content, 'answer');
    assert.deepEqual(result.sources, [
      { url: 'https://example.com/a', title: 'A' },
      { url: 'https://example.com/b' },
      { url: 'https://example.com/c', title: 'c' },
    ]);
  });

  it('falls back to streamed text and deduplicates a title equal to its URL', () => {
    const result = collectSearchResult(undefined, [{
      type: 'message',
      content: [{ annotations: [{ type: 'url_citation', url: 'https://example.com/x', title: 'https://example.com/x' }] }],
    }], 'streamed');
    assert.equal(result.content, 'streamed');
    assert.deepEqual(result.sources, [{ url: 'https://example.com/x' }]);
  });
});