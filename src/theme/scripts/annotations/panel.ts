/**
 * Unified annotation drawer:
 * - Desktop (> 768px): overlay side drawer on the right (zero page layout shift).
 * - Mobile (<= 768px): bottom sheet with swipe-down-to-dismiss handle, backdrop,
 *   and visualViewport keyboard adaptation.
 */
import type { TextAnchor } from './anchor';
import type { Thread } from './api';
import { draftCard, threadCard, type CardHandlers } from './cards';
import { icon } from './icons';
import { h } from './render';

export interface PanelView {
  /** Located threads in reading order, followed by orphans */
  threads: Thread[];
  /** Located thread ids (those not in this set are orphans) */
  located: ReadonlySet<string>;
  activeId?: string;
  /** Show only these threads (opened from a highlight or a gutter marker) */
  focusIds?: readonly string[];
  /** Active draft composer for a new selection */
  draft?: TextAnchor;
  loading?: boolean;
  error?: string;
}

export interface PanelHandlers extends CardHandlers {
  onClose: () => void;
  onRetry: () => void;
  /** "全部 N 条" button in a focused view */
  onShowAll: () => void;
  /** Hovering a thread card highlights its exact passage in the article */
  onHover: (id: string | undefined) => void;
}

export function createPanel(handlers: PanelHandlers) {
  const backdrop = h('div', { class: 'anno-backdrop', hidden: true });
  const count = h('span', { class: 'anno-count' });
  const close = h('button', { type: 'button', class: 'anno-close', 'aria-label': '关闭批注' }, '×');
  const all = h('button', { type: 'button', class: 'anno-all-btn', hidden: true });
  all.addEventListener('click', handlers.onShowAll);

  const handle = h('div', { class: 'anno-sheet-handle', 'aria-hidden': 'true' }, h('span', { class: 'anno-sheet-bar' }));
  const header = h(
    'header',
    { class: 'anno-header' },
    h('h2', { id: 'anno-title', tabindex: '-1' }, icon('annotate'), '批注 ', count),
    all,
    close,
  );
  const body = h('div', { class: 'anno-body' });
  const el = h(
    'aside',
    { id: 'anno-panel', class: 'anno-panel', role: 'dialog', 'aria-labelledby': 'anno-title', hidden: true },
    handle,
    header,
    body,
  );

  let returnFocus: Element | null = null;
  const phone = matchMedia('(max-width: 768px)');

  /** Hovering a card previews its exact highlight in the article */
  body.addEventListener('pointerover', (e) => {
    const card = (e.target as Element).closest<HTMLElement>('.anno-thread');
    handlers.onHover(card && !card.hasAttribute('data-orphan') ? card.dataset.threadId : undefined);
  });
  body.addEventListener('pointerleave', () => handlers.onHover(undefined));
  body.addEventListener('click', (e) => {
    const card = (e.target as Element).closest<HTMLElement>('.anno-thread');
    if (!card || card.hasAttribute('data-orphan')) return;
    const target = e.target as Element;
    if (target.closest('a, button, input, textarea, form')) return;
    handlers.onSelectThread(card.dataset.threadId!);
  });

  /**
   * Phones: keep the bottom sheet above the on-screen keyboard. Neither iOS
   * Safari nor Android Chrome (resizes-visual) move fixed elements out of its way.
   */
  const vv = window.visualViewport;
  const fitKeyboard = () => {
    if (!vv) return;
    el.style.setProperty('--anno-kb', `${Math.max(0, Math.round(innerHeight - vv.height - vv.offsetTop))}px`);
    el.style.setProperty('--anno-vvh', `${Math.round(vv.height)}px`);
  };
  const trackKeyboard = (on: boolean) => {
    if (!vv) return;
    const method = on ? 'addEventListener' : 'removeEventListener';
    vv[method]('resize', fitKeyboard);
    vv[method]('scroll', fitKeyboard);
    if (on) fitKeyboard();
  };

  /** Mobile swipe-down-to-dismiss on the sheet handle / header (or top of body). */
  let dragY0 = 0;
  let dragT0 = 0;
  let dragging = false;
  let dragDelta = 0;
  const resetDrag = () => {
    dragging = false;
    dragDelta = 0;
    el.classList.remove('anno-dragging');
    el.style.removeProperty('--anno-drag-y');
  };
  const onTouchStart = (e: TouchEvent) => {
    if (!phone.matches || e.touches.length !== 1) return;
    const target = e.target as Element;
    const onHeader = Boolean(target.closest('.anno-sheet-handle, .anno-header'));
    const atTop = body.scrollTop <= 0 && !target.closest('textarea, input');
    if (!onHeader && !atTop) return;
    dragY0 = e.touches[0].clientY;
    dragT0 = e.timeStamp;
    dragDelta = 0;
    dragging = true;
  };
  const onTouchMove = (e: TouchEvent) => {
    if (!dragging) return;
    const dy = e.touches[0].clientY - dragY0;
    if (dy <= 0) {
      if (dragDelta > 0) {
        dragDelta = 0;
        el.style.setProperty('--anno-drag-y', '0px');
      }
      return;
    }
    if (body.scrollTop > 0) return resetDrag();
    dragDelta = dy;
    el.classList.add('anno-dragging');
    el.style.setProperty('--anno-drag-y', `${Math.round(dy)}px`);
    if (e.cancelable) e.preventDefault();
  };
  const onTouchEnd = (e: TouchEvent) => {
    if (!dragging) return;
    const dy = dragDelta;
    const dt = Math.max(1, e.timeStamp - dragT0);
    resetDrag();
    if (dy > 80 || (dy > 35 && dt < 250)) hide();
  };
  el.addEventListener('touchstart', onTouchStart, { passive: true });
  el.addEventListener('touchmove', onTouchMove, { passive: false });
  el.addEventListener('touchend', onTouchEnd, { passive: true });
  el.addEventListener('touchcancel', resetDrag, { passive: true });

  const hide = () => {
    if (el.hidden) return;
    resetDrag();
    trackKeyboard(false);
    el.hidden = true;
    backdrop.hidden = true;
    document.documentElement.classList.remove('anno-open');
    handlers.onClose();
    if (returnFocus instanceof HTMLElement && returnFocus.isConnected) returnFocus.focus({ preventScroll: true });
  };
  close.addEventListener('click', hide);
  backdrop.addEventListener('click', () => {
    if (!hasUnsavedInput()) hide();
  });

  const hasOpenForm = () => Boolean(body.querySelector('.anno-form'));
  const hasUnsavedInput = () =>
    [...body.querySelectorAll<HTMLTextAreaElement>('.anno-form textarea')].some((t) => t.value.trim().length > 0);

  function render(view: PanelView) {
    const { threads, located, draft } = view;
    count.textContent = threads.length ? String(threads.length) : '';
    const byId = new Map(threads.map((t) => [t.root.id, t]));
    const focus = view.focusIds?.length ? view.focusIds.map((id) => byId.get(id)).filter((t): t is Thread => Boolean(t)) : [];
    const focused = focus.length > 0 && !draft;
    el.toggleAttribute('data-focus', focused);
    backdrop.toggleAttribute('data-focus', focused);
    all.hidden = !focused || threads.length <= focus.length;
    all.textContent = `全部 ${threads.length} 条`;

    const card = (t: Thread) =>
      threadCard(t, { orphan: !located.has(t.root.id), active: view.activeId === t.root.id }, handlers);

    const parts: Node[] = [];
    if (draft) parts.push(draftCard(draft, handlers).el);
    if (focused) {
      parts.push(...focus.map(card));
    } else if (!draft) {
      if (view.error) {
        const retry = h('button', { type: 'button', class: 'anno-link-btn' }, '重试');
        retry.addEventListener('click', handlers.onRetry);
        parts.push(h('p', { class: 'anno-status' }, view.error, ' ', retry));
      } else if (view.loading) {
        parts.push(h('p', { class: 'anno-status' }, '批注加载中…'));
      } else if (!threads.length) {
        parts.push(h('p', { class: 'anno-status' }, '还没有批注。选中正文里的任意文字，点击「批注」即可针对该句发表看法。'));
      }
      const live = threads.filter((t) => located.has(t.root.id));
      const gone = threads.filter((t) => !located.has(t.root.id));
      parts.push(...live.map(card));
      if (gone.length) parts.push(h('h3', { class: 'anno-orphans-title' }, '原文已修改'), ...gone.map(card));
    }
    body.replaceChildren(...parts);
  }

  return {
    el,
    backdrop,
    get isOpen() {
      return !el.hidden;
    },
    hasOpenForm,
    hasUnsavedInput,
    render,
    setActive(id: string | undefined) {
      for (const s of body.querySelectorAll<HTMLElement>('.anno-thread')) {
        s.toggleAttribute('data-active', s.dataset.threadId === id);
      }
    },
    open(focus?: 'draft' | 'title') {
      if (el.hidden) returnFocus = document.activeElement;
      el.hidden = false;
      backdrop.hidden = false;
      document.documentElement.classList.add('anno-open');
      trackKeyboard(true);
      const target = focus === 'draft' ? body.querySelector<HTMLElement>('.anno-draft textarea') : el.querySelector<HTMLElement>('#anno-title');
      target?.focus({ preventScroll: true });
    },
    close: hide,
    /** Mark and reveal a thread (and optionally flash one comment inside it). */
    reveal(threadId: string, commentId = threadId) {
      for (const s of body.querySelectorAll<HTMLElement>('.anno-thread')) {
        s.toggleAttribute('data-active', s.dataset.threadId === threadId);
      }
      const c = body.querySelector<HTMLElement>(`[data-comment-id="${CSS.escape(commentId)}"]`);
      const older = c?.closest<HTMLElement>('.anno-replies-older[hidden]');
      if (older) {
        older.hidden = false;
        if (older.previousElementSibling?.matches('.anno-more-replies')) older.previousElementSibling.remove();
      }
      const target = c ?? body.querySelector<HTMLElement>(`[data-thread-id="${CSS.escape(threadId)}"]`);
      target?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      if (c) flash(c);
    },
    destroy() {
      trackKeyboard(false);
      el.remove();
      backdrop.remove();
    },
  };
}

export function flash(el: HTMLElement) {
  el.classList.remove('anno-flash');
  void el.offsetWidth;
  el.classList.add('anno-flash');
}

export type Panel = ReturnType<typeof createPanel>;
