// Sanitized provider diagnostics only; never export response text or request data.
export class SyncStorageFailure extends Error {
  constructor(reason = 'unknown') {
    super('Sync storage is unavailable');
    this.reason = reason === 'capacity-quota' ? reason : 'unknown';
  }
}
// Preserve legacy successful-response sizes. Only error recognition is bounded;
// a separate resource ceiling requires its own compatibility review.
const MAX_ERROR_REPLY = 4096;
export async function readSyncStorageReply(response) {
  let reader;
  try {
    reader = response.body?.getReader();
    if (!reader) throw new SyncStorageFailure();
    let bytes = 0;
    const chunks = [];
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (!response.ok && bytes > MAX_ERROR_REPLY) {
        // Cancellation must not wait on a remote peer before failing closed.
        void reader.cancel().catch(() => {});
        throw new SyncStorageFailure();
      }
      chunks.push(value);
    }
    const text = new TextDecoder().decode(Buffer.concat(chunks));
    const data = JSON.parse(text);
    const object = data !== null && typeof data === 'object' && !Array.isArray(data);
    // Match legacy truthiness, including successful result + false/0/null errors.
    if (!response.ok || data?.error) {
      const quota = bytes <= MAX_ERROR_REPLY && object &&
        Object.keys(data).length === 1 && data.error === 'ERR DB capacity quota exceeded' &&
        /^\s*\{\s*"error"\s*:\s*"ERR DB capacity quota exceeded"\s*\}\s*$/.test(text);
      throw new SyncStorageFailure(quota ? 'capacity-quota' : 'unknown');
    }
    if (data === null) throw new SyncStorageFailure();
    return data.result;
  } catch (error) {
    if (error instanceof SyncStorageFailure) throw error;
    throw new SyncStorageFailure();
  } finally {
    reader?.releaseLock();
  }
}
