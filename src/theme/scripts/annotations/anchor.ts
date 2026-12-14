/**
 * Text anchors for inline annotations (W3C Web Annotation TextQuote + TextPosition).
 *
 * A static page has no stable block ids, so an annotation remembers the quoted
 * text, a little context on each side, and where it was. When the post changes,
 * the quote is searched again and the context picks the right occurrence; a
 * quote that no longer exists becomes an orphan instead of pointing somewhere wrong.
 *
 * Pure string functions — offsets are into the article's indexed text (text-index.ts).
 */
export interface TextAnchor {
  /** The selected text, exactly as indexed */
  exact: string;
  /** Up to CONTEXT chars right before it */
  prefix: string;
  /** Up to CONTEXT chars right after it */
  suffix: string;
  /** Offset when it was created; breaks ties between equally good matches */
  start: number;
}

export interface TextSpan {
  start: number;
  end: number;
}

export const CONTEXT = 16;
export const MAX_QUOTE = 200;
const MAX_CANDIDATES = 500;

export function createAnchor(text: string, start: number, end: number): TextAnchor {
  return {
    exact: text.slice(start, end),
    prefix: text.slice(Math.max(0, start - CONTEXT), start),
    suffix: text.slice(end, end + CONTEXT),
    start,
  };
}

/** Characters matching from the end of `a` backwards against the end of `b`. */
function commonTail(a: string, b: string) {
  let n = 0;
  while (n < a.length && n < b.length && a[a.length - 1 - n] === b[b.length - 1 - n]) n++;
  return n;
}

function commonHead(a: string, b: string) {
  let n = 0;
  while (n < a.length && n < b.length && a[n] === b[n]) n++;
  return n;
}

/**
 * Find the anchor in `text`. `fold` maps both sides to a comparable form of the
 * same length (e.g. Traditional → Simplified), so offsets stay valid.
 * Returns null when the quote is gone (an orphan).
 */
export function locateAnchor(text: string, anchor: TextAnchor, fold: (s: string) => string = (s) => s): TextSpan | null {
  const exact = fold(anchor.exact);
  if (!exact) return null;
  const hay = fold(text);
  const prefix = fold(anchor.prefix);
  const suffix = fold(anchor.suffix);
  let best: { start: number; score: number; distance: number } | undefined;
  for (let i = hay.indexOf(exact), seen = 0; i !== -1 && seen < MAX_CANDIDATES; i = hay.indexOf(exact, i + 1), seen++) {
    const before = hay.slice(Math.max(0, i - prefix.length), i);
    const after = hay.slice(i + exact.length, i + exact.length + suffix.length);
    const score = commonTail(before, prefix) + commonHead(after, suffix);
    const distance = Math.abs(i - anchor.start);
    if (!best || score > best.score || (score === best.score && distance < best.distance)) {
      best = { start: i, score, distance };
    }
  }
  return best ? { start: best.start, end: best.start + exact.length } : null;
}

/** Trim whitespace off a span so a sloppy drag doesn't quote blank lines. */
export function trimSpan(text: string, span: TextSpan): TextSpan {
  let { start, end } = span;
  while (start < end && /\s/.test(text[start])) start++;
  while (end > start && /\s/.test(text[end - 1])) end--;
  return { start, end };
}

/**
 * Text fragment link (`#:~:text=`) so the e-mail notification and the Twikoo
 * admin open the post scrolled to the quote. Long quotes use the start,end form.
 */
export function textFragment(exact: string) {
  const enc = (s: string) => encodeURIComponent(s.replace(/\s+/g, ' ').trim()).replace(/-/g, '%2D');
  const flat = exact.replace(/\s+/g, ' ').trim();
  if (flat.length <= 60) return `:~:text=${enc(flat)}`;
  return `:~:text=${enc(flat.slice(0, 20))},${enc(flat.slice(-20))}`;
}
