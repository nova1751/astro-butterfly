/**
 * Flat text view of the article: every visible text node concatenated, with a
 * map back to DOM positions. Anchors are offsets into this string, so creating
 * and re-locating an annotation always agree on what "the text" is.
 */
import type { TextSpan } from './anchor';

/** Not part of the prose: line numbers, MathML twins of KaTeX, buttons, code titles, hover tooltips, unrendered Mermaid source. */
const SKIP = 'script, style, template, noscript, button, .gutter, .katex-mathml, .expressive-code figcaption, .headerlink, .bubble-item, .mermaid-diagram:not([data-rendered]), .mermaid-zoom-btn';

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

const startElement = (range: Range): Element | null =>
  range.startContainer.nodeType === Node.ELEMENT_NODE
    ? (range.startContainer as Element)
    : range.startContainer.parentElement;

/**
 * First visible line rect of `range`. When `range` sits inside a collapsed
 * `<details>`, inactive `.tab-panel`, or folded `.expressive-code`, falls back
 * to the outermost hidden container's visible header so cards and markers stay
 * anchored beside it instead of jumping to y = 0. For height-limited code blocks
 * (`.is-limited`), clamps below-the-fold lines to the visible bottom of `<pre>`.
 */
export function visibleRect(range: Range): DOMRect {
  const el = startElement(range);
  let fallback: Element | null = null;
  for (let cur = el; cur; cur = cur.parentElement) {
    if (cur.tagName === 'DETAILS' && !(cur as HTMLDetailsElement).open) {
      const summary = cur.querySelector(':scope > summary');
      if (!summary || !summary.contains(el)) fallback = summary ?? cur;
    } else if (cur.classList.contains('tab-panel') && (cur as HTMLElement).hidden) {
      const tabs = cur.closest('[data-tabs], .tabs');
      fallback = tabs?.querySelector(':scope > .tab-list') ?? tabs ?? cur;
    } else if (cur.classList.contains('expressive-code') && cur.classList.contains('is-folded')) {
      fallback = cur.querySelector('.frame .header') ?? cur;
    }
  }
  if (fallback) return fallback.getBoundingClientRect();

  const rect = range.getClientRects()[0] ?? range.getBoundingClientRect();
  if (rect.width === 0 && rect.height === 0) {
    const diagram = el?.closest('.mermaid-diagram');
    if (diagram) return diagram.getBoundingClientRect();
  }
  const limitedPre = el?.closest('.expressive-code.is-limited')?.querySelector('pre');
  if (limitedPre && rect.height > 0) {
    const preBox = limitedPre.getBoundingClientRect();
    if (rect.top > preBox.bottom - 20) {
      return new DOMRect(preBox.left, Math.max(preBox.top, preBox.bottom - 24), preBox.width, 20);
    }
  }
  return rect;
}

/**
 * Expand any collapsed ancestors hiding `range` (nested `<details>`, inactive
 * `.tab-panel`, folded or height-limited `.expressive-code`). Returns true if
 * any container changed state so callers can re-measure before scrolling.
 */
export function revealRange(range: Range): boolean {
  const el = startElement(range);
  if (!el) return false;
  let changed = false;

  const chain: Element[] = [];
  for (let cur: Element | null = el; cur; cur = cur.parentElement) chain.push(cur);
  chain.reverse();

  for (const cur of chain) {
    if (cur.tagName === 'DETAILS' && !(cur as HTMLDetailsElement).open) {
      const summary = cur.querySelector(':scope > summary');
      if (!summary || !summary.contains(el)) {
        (cur as HTMLDetailsElement).open = true;
        changed = true;
      }
    } else if (cur.classList.contains('tab-panel') && (cur as HTMLElement).hidden) {
      const tabs = cur.closest('[data-tabs], .tabs');
      const btn = cur.id
        ? tabs?.querySelector<HTMLButtonElement>(`:scope > .tab-list > [role="tab"][aria-controls="${CSS.escape(cur.id)}"]`)
        : null;
      if (btn) btn.click();
      else (cur as HTMLElement).hidden = false;
      changed = true;
    } else if (cur.classList.contains('expressive-code')) {
      if (cur.classList.contains('is-folded')) {
        const foldBtn = cur.querySelector<HTMLButtonElement>('.code-actions .code-fold');
        if (foldBtn) foldBtn.click();
        else cur.classList.remove('is-folded');
        changed = true;
      }
      if (cur.classList.contains('is-limited')) {
        const expandBtn = cur.querySelector<HTMLButtonElement>('.code-expand');
        const pre = cur.querySelector('pre');
        const rect = range.getClientRects()[0] ?? range.getBoundingClientRect();
        const clipped = pre ? rect.top > pre.getBoundingClientRect().bottom - 8 || rect.bottom > pre.getBoundingClientRect().bottom : true;
        if (clipped) {
          if (expandBtn) expandBtn.click();
          else cur.classList.remove('is-limited');
          changed = true;
        }
      }
    }
  }
  return changed;
}
