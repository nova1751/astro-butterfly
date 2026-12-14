/**
 * Paint annotated text with the CSS Custom Highlight API: no wrapper elements,
 * so Expressive Code, KaTeX, translation and copy all see the untouched DOM.
 * Browsers without it simply show no marks; the panel still works.
 */
type HighlightName = 'anno' | 'anno-active' | 'anno-draft';

const supported = () => typeof CSS !== 'undefined' && 'highlights' in CSS && typeof Highlight === 'function';

export function paint(name: HighlightName, ranges: Range[]) {
  if (!supported()) return;
  if (ranges.length) CSS.highlights.set(name, new Highlight(...ranges));
  else CSS.highlights.delete(name);
}

export function clearAll() {
  if (!supported()) return;
  for (const name of ['anno', 'anno-active', 'anno-draft'] as const) CSS.highlights.delete(name);
}

/** Whether (x, y) falls on the painted text of `range`, not just near it. */
export function rangeHit(range: Range, x: number, y: number) {
  for (const r of range.getClientRects()) {
    if (x >= r.left - 1 && x <= r.right + 1 && y >= r.top - 1 && y <= r.bottom + 1) return true;
  }
  return false;
}
