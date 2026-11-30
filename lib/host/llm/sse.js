/**
 * Minimal SSE framing for the OpenAI-compatible stream.
 *
 * DashScope delivers request-level failures on an HTTP 200 stream as
 * `event: error` with a `{code, message, request_id}` payload rather than a
 * `choices` array; the parser keeps the event name so the translator can tell
 * the two apart.
 */

/**
 * Read one response body as SSE frames.
 * @param {ReadableStream<Uint8Array>} stream - response body.
 * @returns {AsyncGenerator<{ event: string, data: string }>} frames in order.
 */
export async function* parseSse(stream) {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let event = '';
  let data = [];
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
        for (const line of frame.split(/\r?\n/u)) {
          if (line.startsWith('event:')) {
            event = line.slice(6).trim();
          } else if (line.startsWith('data:')) {
            data.push(line.slice(5).trimStart());
          }
        }
        if (data.length > 0) {
          const payload = data.join('\n');
          data = [];
          yield { event: event === '' ? 'message' : event, data: payload };
          event = '';
        } else if (event !== '') {
          yield { event, data: '' };
          event = '';
        }
      }
    }
    buffer += decoder.decode();
    for (const line of buffer.split(/\r?\n/u)) {
      if (line.startsWith('data:')) data.push(line.slice(5).trimStart());
    }
    if (data.length > 0) yield { event: event === '' ? 'message' : event, data: data.join('\n') };
  } finally {
    reader.releaseLock();
  }
}