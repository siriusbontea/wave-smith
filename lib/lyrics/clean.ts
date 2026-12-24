/**
 * lib/lyrics/clean.ts — tidy what a writing model returns before it reaches
 * the lyrics box. Shared by every writer (local, Grok, API).
 */

/** Strip thinking blocks, label prefixes, code fences and wrapping whitespace. */
export function cleanLyricsOutput(raw: string): string {
  let text = raw;
  // Balanced qwen3-style reasoning blocks.
  text = text.replace(/<think>[\s\S]*?<\/think>/g, "");
  // Missing OPENING tag (some chat templates eat it): drop everything up to
  // the orphaned closing tag.
  text = text.replace(/^[\s\S]*?<\/think>/, "");
  // Unclosed block: the model hit its token budget mid-thought — there are no
  // lyrics to salvage, and returning reasoning soup as lyrics would be worse
  // than an error (the route maps this to a 502).
  if (text.trimStart().startsWith("<think>")) {
    throw new Error("The writer ran out of room before finishing — try again.");
  }
  // Hosted models sometimes wrap the whole answer in a code fence.
  text = text.replace(/^\s*```[a-z]*\s*\n([\s\S]*?)\n```\s*$/i, "$1");
  // Common label the model may prepend despite instructions.
  text = text.replace(/^\s*(?:lyrics|song lyrics)\s*:\s*/i, "");
  const cleaned = text.trim();
  if (!cleaned) {
    throw new Error("The writer returned nothing — try again.");
  }
  return cleaned;
}

/** One short line of plain text: no quotes, bullets, numbering or trailing full stop. */
export function cleanLine(raw: string): string {
  return raw
    .replace(/^\s*(?:[-*•]|\d+[.)])\s*/, "")
    .replace(/^["'“”‘’]+|["'“”‘’]+$/g, "")
    .trim();
}

/** Split a model's list answer into clean, unique lines. */
export function cleanList(raw: string, max: number): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const line of cleanLyricsOutput(raw).split("\n")) {
    const item = cleanLine(line);
    if (!item || item.length > 80) continue;
    const key = item.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
    if (out.length >= max) break;
  }
  return out;
}
