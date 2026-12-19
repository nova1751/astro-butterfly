/**
 * Floating "批注" button for a text selection inside the article.
 *
 * With a mouse it appears once the button is released, next to where the drag
 * ended (Hypothesis-style): below the last line for a forward selection, above
 * the first line for a backward one, flipping to the other side when there is no
 * room. It never covers the selected text and stays a short move from the pointer,
 * even for selections longer than the screen. On touch it sits below the
 * selection, clear of the system copy/paste callout above it. Keyboard selections
 * (Shift+arrows) show it after a short pause, like touch.
 */
import { icon } from './icons';
import { h, visibleNavHeight } from './render';

const GAP = 8;
const EDGE = 8;

/** True when the selection was made from the end back to the start. */
function isBackward(sel: Selection) {
  if (!sel.anchorNode || !sel.focusNode) return false;
  if (sel.anchorNode === sel.focusNode) return sel.focusOffset < sel.anchorOffset;
  return Boolean(sel.anchorNode.compareDocumentPosition(sel.focusNode) & Node.DOCUMENT_POSITION_PRECEDING);
}

export function createSelectionTrigger(article: Element, onPick: (range: Range) => void, signal: AbortSignal) {
  const btn = h('button', { type: 'button', class: 'anno-trigger', title: '批注选中的文字', hidden: true }, icon('annotate'), '批注');
  document.body.append(btn);
  const coarse = matchMedia('(pointer: coarse), (hover: none)');
  /** How the selection was made: touch puts the button below, clear of the system menu */
  let lastPointer: string | undefined;
  /** A mouse drag is in progress: wait for the release instead of chasing the selection */
  let dragging = false;
  let range: Range | undefined;
  let backward = false;
  let timer = 0;

  const hide = () => {
    btn.hidden = true;
    range = undefined;
  };
  const place = () => {
    if (!range) return;
    const rects = range.getClientRects();
    if (!rects.length) return hide();
    const touch = lastPointer ? lastPointer !== 'mouse' : coarse.matches;
    const first = rects[0];
    const last = rects[rects.length - 1];
    btn.hidden = false;
    const w = btn.offsetWidth;
    const hgt = btn.offsetHeight;
    const minTop = visibleNavHeight() + EDGE;
    const maxTop = innerHeight - hgt - EDGE;
    const aboveTop = first.top - hgt - GAP;
    const belowTop = last.bottom + GAP;

    let top: number;
    let x: number;
    if (touch) {
      top = belowTop;
      x = last.left + last.width / 2;
    } else {
      // the end the pointer was released at; the button goes on the side away from the text
      const preferAbove = backward;
      const above = preferAbove ? aboveTop >= minTop || belowTop > maxTop : belowTop > maxTop && aboveTop >= minTop;
      top = above ? aboveTop : belowTop;
      x = backward ? first.left : last.right;
    }
    const left = Math.min(Math.max(EDGE, x - w / 2), innerWidth - w - EDGE);
    top = Math.min(Math.max(EDGE, top), maxTop);
    btn.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
  };
  const check = () => {
    if (dragging) return;
    const sel = getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return hide();
    const r = sel.getRangeAt(0);
    if (!article.contains(r.commonAncestorContainer) || !r.toString().trim()) return hide();
    const commonEl = r.commonAncestorContainer.nodeType === Node.ELEMENT_NODE
      ? (r.commonAncestorContainer as Element)
      : r.commonAncestorContainer.parentElement;
    if (commonEl?.closest('.mermaid-modal, .bubble-item')) return hide();
    range = r.cloneRange();
    backward = isBackward(sel);
    place();
  };

  document.addEventListener(
    'pointerdown',
    (e) => {
      lastPointer = e.pointerType;
      if (e.pointerType !== 'mouse' || e.button !== 0 || e.target === btn || btn.contains(e.target as Node)) return;
      dragging = true;
      clearTimeout(timer); // a check queued by the previous release must not land mid-drag
      hide();
    },
    { capture: true, passive: true, signal },
  );
  const release = () => {
    if (!dragging) return;
    dragging = false;
    clearTimeout(timer);
    // let a double/triple click finish extending the selection first
    timer = window.setTimeout(check, 0);
  };
  document.addEventListener('pointerup', release, { capture: true, passive: true, signal });
  document.addEventListener('pointercancel', release, { capture: true, passive: true, signal });
  // released outside the window: no pointerup may arrive
  addEventListener('blur', release, { signal });
  document.addEventListener(
    'selectionchange',
    () => {
      if (dragging) return;
      clearTimeout(timer);
      timer = window.setTimeout(check, 160);
    },
    { signal },
  );
  addEventListener('scroll', place, { passive: true, signal });
  addEventListener('resize', place, { passive: true, signal });
  // content loading above or inside the article moves the text under a visible button
  const resized = new ResizeObserver(() => place());
  resized.observe(article);
  // keep the selection alive while pressing the button
  btn.addEventListener('pointerdown', (e) => e.preventDefault(), { signal });
  btn.addEventListener(
    'click',
    () => {
      const picked = range;
      hide();
      if (picked) onPick(picked);
    },
    { signal },
  );
  signal.addEventListener('abort', () => {
    clearTimeout(timer);
    resized.disconnect();
    btn.remove();
  });
  return { hide };
}
