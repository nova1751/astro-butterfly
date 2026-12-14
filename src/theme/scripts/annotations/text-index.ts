/**
 * Flat text view of the article: every visible text node concatenated, with a
 * map back to DOM positions. Anchors are offsets into this string, so creating
 * and re-locating an annotation always agree on what "the text" is.
 */
import type { TextSpan } from './anchor';

/** Not part of the prose: line numbers, MathML twins of KaTeX, buttons, code titles. */
const SKIP = 'script, style, template, noscript, button, .gutter, .katex-mathml, .expressive-code figcaption, .headerlink';

export interface TextIndex {
  text: string;
  nodes: Text[];
  /** starts[i] = offset of nodes[i] in text */
  starts: number[];
}

export function buildIndex(root: Element): TextIndex {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (n.parentElement?.closest(SKIP) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  const nodes: Text[] = [];
  const starts: number[] = [];
  let text = '';
  for (let n = walker.nextNode() as Text | null; n; n = walker.nextNode() as Text | null) {
    nodes.push(n);
    starts.push(text.length);
    text += n.data;
  }
  return { text, nodes, starts };
}

/** Index of the last node starting at or before `offset`. */
function nodeAt(index: TextIndex, offset: number) {
  let lo = 0;
  let hi = index.starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (index.starts[mid] <= offset) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** DOM boundary point → text offset. Points inside skipped nodes snap to the next indexed text. */
export function offsetOf(index: TextIndex, container: Node, offset: number): number {
  if (container.nodeType === Node.TEXT_NODE) {
    const i = index.nodes.indexOf(container as Text);
    if (i !== -1) return index.starts[i] + Math.min(offset, (container as Text).length);
  }
  const point = document.createRange();
  point.setStart(container, offset);
  // first indexed node that starts at or after the point
  let lo = 0;
  let hi = index.nodes.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (point.comparePoint(index.nodes[mid], 0) < 0) lo = mid + 1;
    else hi = mid;
  }
  return lo < index.nodes.length ? index.starts[lo] : index.text.length;
}

export function spanToRange(index: TextIndex, span: TextSpan): Range | null {
  if (!index.nodes.length || span.end <= span.start) return null;
  const a = nodeAt(index, span.start);
  // the end belongs to the node holding its last character
  const b = nodeAt(index, span.end - 1);
  const range = document.createRange();
  range.setStart(index.nodes[a], span.start - index.starts[a]);
  range.setEnd(index.nodes[b], span.end - index.starts[b]);
  return range;
}
