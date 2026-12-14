/**
 * Floating "批注" button for a text selection inside the article.
 * Centered above the selection with a mouse (flipping below near the navbar);
 * below it on touch, where the system copy/paste callout already sits above.
 */
import { icon } from './icons';
import { h } from './render';

export function createSelectionTrigger(article: Element, onPick: (range: Range) => void, signal: AbortSignal) {
  const btn = h('button', { type: 'button', class: 'anno-trigger', title: '批注选中的文字', hidden: true }, icon('annotate'), '批注');
  document.body.append(btn);
  const coarse = matchMedia('(pointer: coarse), (hover: none)');
  /** How the selection was made: touch puts the button below, clear of the system menu */
  let lastPointer: string | undefined;
  document.addEventListener('pointerdown', (e) => (lastPointer = e.pointerType), { capture: true, passive: true, signal });
  let range: Range | undefined;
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
    const navH = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--nav-height')) || 60;
    const below = touch || first.top - hgt - 10 < navH + 6;
    const anchorRect = below ? last : first;
    const centerX = anchorRect.left + anchorRect.width / 2;
    const left = Math.min(Math.max(8, centerX - w / 2), innerWidth - w - 8);
    const rawTop = below ? last.bottom + 10 : first.top - hgt - 8;
    const top = Math.min(Math.max(8, rawTop), innerHeight - hgt - 8);
    btn.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
  };
  const check = () => {
    const sel = getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return hide();
    const r = sel.getRangeAt(0);
    if (!article.contains(r.commonAncestorContainer) || !r.toString().trim()) return hide();
    range = r.cloneRange();
    place();
  };

  document.addEventListener(
    'selectionchange',
    () => {
      clearTimeout(timer);
      timer = window.setTimeout(check, 160);
    },
    { signal },
  );
  addEventListener('scroll', place, { passive: true, signal });
  addEventListener('resize', place, { passive: true, signal });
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
    btn.remove();
  });
  return { hide };
}
