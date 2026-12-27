/**
 * lib/providers/read-limited.ts — read a reply from another computer up to a
 * limit, so an endless one cannot fill memory. Used by every hosted writer.
 */
export const MAX_REPLY_BYTES = 1024 * 1024;

/** The whole text, or null when it is longer than the limit. */
export async function readLimited(res: Response): Promise<string | null> {
  if (!res.body) return "";
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let bytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    bytes += value.byteLength;
    if (bytes > MAX_REPLY_BYTES) {
      void reader.cancel().catch(() => undefined);
      return null;
    }
    text += decoder.decode(value, { stream: true });
  }
}
