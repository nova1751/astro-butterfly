/**
 * The full LXGW font ('LXGW WenKai Screen Fallback', scripts/build-font.mjs)
 * covers text the site's own font chunks don't: comments, the weather city,
 * search input, traditional Chinese. None of it is part of the first paint, and
 * applying 97 extra @font-face rules re-matches fonts for the whole document —
 * a long style/layout task on big posts. So nothing loads it up front; each
 * feature that is about to show such text calls this first.
 *
 * The <link> is added once; persist-styles.ts carries it across navigations.
 */
let added = false;

const isEmojiOrControl = (ch: string, cp: number) =>
  cp <= 0x20 ||
  cp === 0x200d ||
  (cp >= 0xfe00 && cp <= 0xfe0f) ||
  (cp >= 0xe0100 && cp <= 0xe01ef) ||
  (cp >= 0x2600 && /\p{Extended_Pictographic}/u.test(ch));

/** Do the site's own faces already have every character of this text? */
function covered(text: string) {
  const ranges: [number, number][] = [];
  for (const face of document.fonts) {
    if (face.family.replace(/['"]/g, '') !== 'LXGW WenKai Screen') continue;
    for (const r of face.unicodeRange.split(',')) {
      const [from, to] = r.trim().replace(/^U\+/i, '').split('-').map((n) => parseInt(n, 16));
      ranges.push([from, to ?? from]);
    }
  }
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    if (!isEmojiOrControl(ch, cp) && !ranges.some(([from, to]) => cp >= from && cp <= to)) return false;
  }
  return true;
}

/** With `text`, the full font is only loaded if that text needs it. */
export function useFallbackFont(text?: string) {
  if (text !== undefined && covered(text)) return;
  if (added) return;
  added = true;
  const href = document.documentElement.dataset.fallbackFont;
  if (!href || document.head.querySelector(`link[href="${CSS.escape(href)}"]`)) return;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = href;
  document.head.append(link);
}
