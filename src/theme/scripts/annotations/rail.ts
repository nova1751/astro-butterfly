/**
 * Wide screens (>= 1360px): Feishu / Google Docs margin cards in document coordinates.
 *
 * - Cards are placed once in reading/creation order from top to bottom: each aligns
 *   with its annotated line when room permits; overlapping/same-line threads align only
 *   the first card and stack the rest below it with fixed spacing.
 * - Clicking a highlight, collapsed marker, or card body never rearranges cards or
 *   scrolls the outer page — `.anno-rail` simply scrolls natively to align that card
 *   with its text (cleanly clipping earlier cards above `#post`).
 * - Clicking a card's quote ("定位到原文") aligns the inner rail and only scrolls the
 *   outer page when the annotated text is currently outside the viewport.
 * - Scrolling uses 100% browser-native `overflow-y: auto` + `overscroll-behavior: auto`
 *   (no `wheel` listener): pointer over the rail scrolls inner first and chains to the
 *   outer page at the boundary; pointer over the article scrolls the page directly.
 */
import type { TextAnchor } from './anchor';
import type { Thread } from './api';
import { draftCard, threadCard, type CardHandlers } from './cards';
import { h, navHeightAfterScroll, visibleNavHeight } from './render';
import { visibleRect } from './text-index';

export interface RailDraft {
  anchor: TextAnchor;
  range: Range | null;
}

export interface RailView {
  threads: Thread[];
  ranges: ReadonlyMap<string, Range>;
  activeId?: string;
  relatedIds?: readonly string[];
  draft?: RailDraft;
}

export interface RailHandlers extends CardHandlers {
  onHover: (id: string | undefined) => void;
}

const GAP = 10;
const BOTTOM_SLACK = 16;
const DRAFT_ID = '__draft';

interface Item {
  id: string;
  el: HTMLElement;
  range: Range | null;
  order: number;
}

const lineRect = (r: Range) => visibleRect(r);
/** Distance from a card's top edge to its quote's top edge. */
const quoteInset = (card: HTMLElement) => {
  const quote = card.querySelector<HTMLElement>('.anno-quote');
  return quote ? quote.getBoundingClientRect().top - card.getBoundingClientRect().top : 10;
};
const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), Math.max(lo, hi));
const setPx = (node: HTMLElement, prop: 'left' | 'top' | 'height', value: number) => {
  const next = `${value}px`;
  if (node.style[prop] !== next) node.style[prop] = next;
};

export function createRail(handlers: RailHandlers) {
  const track = h('div', { class: 'anno-rail-track' });
  const el = h('div', { class: 'anno-rail', role: 'complementary', 'aria-label': '划词批注', hidden: true }, track);
  document.body.append(el);

  let items: Item[] = [];
  let tail: HTMLElement[] = [];
  let activeId: string | undefined;
  /** Scroll offset inside `.anno-rail` that aligns each card dead-level with its text. */
  const alignScroll = new Map<string, number>();
  let railHeight = 200;
  let naturalBottom = 200;
  let frame = 0;
  let settleTimer = 0;
  /** Non-zero only while a programmatic `scrollToActive` animation is in flight. */
  let pendingTarget = 0;

  const ro = new ResizeObserver(() => schedule());
  const postRo = new ResizeObserver(() => schedule());
  const postEl = document.getElementById('post') ?? document.getElementById('article-container');
  if (postEl) postRo.observe(postEl);

  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(() => ((frame = 0), layout()));
  };
  addEventListener('resize', schedule);

  /**
   * Keep `.anno-rail-track` only as tall as currently scrolled (plus any in-flight
   * programmatic alignment target). At rest (`scrollTop === 0`), normal posts have
   * `scrollHeight === clientHeight` so the rail cannot be scrolled accidentally.
   */
  const syncTrackHeight = () => {
    const needed = Math.max(pendingTarget, Math.ceil(el.scrollTop));
    setPx(track, 'height', Math.max(naturalBottom, railHeight + needed));
  };

  const settleScroll = () => {
    clearTimeout(settleTimer);
    pendingTarget = 0;
    syncTrackHeight();
  };

  const hasScrollEnd = 'onscrollend' in el;
  const scrollToActive = (behavior: ScrollBehavior) => {
    clearTimeout(settleTimer);
    const target = activeId ? (alignScroll.get(activeId) ?? 0) : 0;
    pendingTarget = target;
    syncTrackHeight();
    if (Math.abs(el.scrollTop - target) > 1) {
      el.scrollTo({ top: target, behavior });
      if (behavior === 'smooth') {
        if (!hasScrollEnd) settleTimer = window.setTimeout(settleScroll, 700);
        return;
      }
    }
    settleScroll();
  };

  el.addEventListener('scrollend', settleScroll);
  el.addEventListener(
    'scroll',
    () => {
      if (!pendingTarget && el.scrollTop <= 1) {
        syncTrackHeight();
      } else if (!hasScrollEnd) {
        clearTimeout(settleTimer);
        settleTimer = window.setTimeout(settleScroll, 150);
      }
    },
    { passive: true },
  );

  track.addEventListener('click', (e) => {
    const card = (e.target as Element).closest<HTMLElement>('.anno-thread');
    if (!card || card.hasAttribute('data-orphan') || !getSelection()?.isCollapsed) return;
    const target = e.target as Element;
    if (target.closest('a, button, input, textarea, form')) return;
    handlers.onSelectThread(card.dataset.threadId!);
  });
  track.addEventListener('pointerover', (e) => {
    const card = (e.target as Element).closest<HTMLElement>('.anno-thread');
    handlers.onHover(card && !card.hasAttribute('data-orphan') ? card.dataset.threadId : undefined);
  });
  track.addEventListener('pointerleave', () => handlers.onHover(undefined));

  const hasOpenForm = () => Boolean(track.querySelector('.anno-form'));
  const hasUnsavedInput = () =>
    [...track.querySelectorAll<HTMLTextAreaElement>('.anno-form textarea')].some((t) => t.value.trim().length > 0);

  function render(view: RailView) {
    activeId = view.draft ? DRAFT_ID : view.activeId;
    const related = new Set(view.relatedIds ?? []);
    ro.disconnect();
    items = [];
    const gone: Thread[] = [];
    let order = 0;

    if (view.draft) {
      items.push({ id: DRAFT_ID, el: draftCard(view.draft.anchor, handlers).el, range: view.draft.range, order: order++ });
    }
    for (const t of view.threads) {
      const range = view.ranges.get(t.root.id);
      if (!range) gone.push(t);
      else {
        const card = threadCard(t, { orphan: false, active: t.root.id === activeId }, handlers);
        card.toggleAttribute('data-related', related.has(t.root.id));
        items.push({ id: t.root.id, el: card, range, order: order++ });
      }
    }
    tail = gone.length
      ? [
          h('h3', { class: 'anno-orphans-title' }, '原文已修改'),
          ...gone.map((t) => threadCard(t, { orphan: true, active: t.root.id === activeId }, handlers)),
        ]
      : [];

    const parts = [...items.map((i) => i.el), ...tail];
    track.replaceChildren(...parts);
    for (const p of parts) ro.observe(p);
    layout();
    if (activeId) scrollToActive('instant');
  }

  /** Update ranges without destroying DOM (preserves active reply/draft forms). */
  function syncRanges(ranges: ReadonlyMap<string, Range>, draftRange?: Range | null) {
    for (const item of items) {
      if (item.id === DRAFT_ID) item.range = draftRange ?? item.range;
      else item.range = ranges.get(item.id) ?? null;
    }
    schedule();
  }

  /** Toggle active/related cards in-place and natively scroll `.anno-rail` to align without altering card spacing. */
  function setActive(id: string | undefined, relatedIds?: readonly string[], behavior: ScrollBehavior = 'smooth') {
    activeId = track.querySelector('.anno-draft') ? DRAFT_ID : id;
    const related = new Set(relatedIds ?? []);
    for (const card of track.querySelectorAll<HTMLElement>('.anno-thread')) {
      const tid = card.dataset.threadId!;
      card.toggleAttribute('data-active', tid === activeId);
      card.toggleAttribute('data-related', tid !== activeId && related.has(tid));
    }
    if (activeId) scrollToActive(behavior);
  }

  function layout() {
    if (el.hidden) return;
    // Read phase: batch every DOM measurement before mutating any style to avoid forced reflows.
    const layoutBox = document.querySelector('.layout')?.getBoundingClientRect();
    const article = document.getElementById('article-container')?.getBoundingClientRect();
    const post = (document.getElementById('post') ?? document.getElementById('article-container'))?.getBoundingClientRect();
    const copyright = document.querySelector('#post .post-copyright')?.getBoundingClientRect();
    if (!layoutBox || !article || !post) return;

    const railLeft = Math.round(layoutBox.right + scrollX);
    const railTop = Math.round(post.top + scrollY);
    const postHeight = Math.max(Math.round(post.height), 200);
    const tailAnchor = copyright ? copyright.top + scrollY - railTop : article.bottom + scrollY - railTop + 24;

    const placed = items
      .map((i) => ({
        i,
        want: i.range ? lineRect(i.range).top + scrollY - railTop - quoteInset(i.el) : 0,
        h: i.el.offsetHeight,
      }))
      .sort((a, b) => a.want - b.want || a.i.order - b.i.order);
    const tailHeights = tail.map((t) => t.offsetHeight);

    // Pure top-to-bottom coordinates in local `.anno-rail` space (y = 0 is `post.top`).
    // Card positions stay rigid across focus changes so vertical gaps never shift.
    alignScroll.clear();
    const itemTops: number[] = [];
    let bottom = 0;
    for (let k = 0; k < placed.length; k++) {
      const top = Math.max(placed[k].want, k ? itemTops[k - 1] + placed[k - 1].h + GAP : 0);
      itemTops.push(top);
      alignScroll.set(placed[k].i.id, Math.max(0, Math.round(top - Math.max(placed[k].want, 0))));
      bottom = Math.max(bottom, top + placed[k].h + GAP);
    }

    // Start orphan ("原文已修改") group level with the post copyright block right after the article
    // (or directly below normal cards if those already extend further down).
    let y = tailHeights.length ? Math.max(bottom + GAP, 0, Math.round(tailAnchor)) : bottom;
    const tailTops: number[] = [];
    for (const h of tailHeights) {
      tailTops.push(y);
      y += h + GAP;
    }
    const tailBottom = tailHeights.length ? y - GAP : 0;

    // Write phase: apply computed geometry in one pass (+BOTTOM_SLACK preserves bottom card shadow without creating scroll).
    railHeight = postHeight + BOTTOM_SLACK;
    naturalBottom = Math.max(bottom, tailBottom, 200) + BOTTOM_SLACK;
    setPx(el, 'left', railLeft);
    setPx(el, 'top', railTop);
    setPx(el, 'height', railHeight);
    for (let k = 0; k < placed.length; k++) setPx(placed[k].i.el, 'top', Math.round(itemTops[k]));
    for (let k = 0; k < tail.length; k++) setPx(tail[k], 'top', Math.round(tailTops[k]));
    syncTrackHeight();
  }

  /**
   * Ensure both the annotated text and its aligned card sit comfortably in view:
   * - If both the text line and the card (or a generous 65%-viewport portion of a very
   *   tall card) are already unobstructed on screen, leave the outer page steady (0px).
   * - If either the text is off-screen / behind the navbar or the card would be cut off,
   *   smoothly scroll the outer page so the pair lands centered in the visible viewport.
   */
  function bringTextToCard(id: string): boolean {
    const item = items.find((i) => i.id === id);
    if (el.hidden || !item || !item.range) return false;
    const rect = lineRect(item.range);
    const inset = quoteInset(item.el);
    const cardH = item.el.offsetHeight;
    const maxScroll = Math.max(0, document.documentElement.scrollHeight - innerHeight);
    const computeNext = (navH: number) => {
      const navBottom = navH + 16;
      const avail = Math.max(0, innerHeight - navBottom);
      const visibleCard = Math.min(cardH, Math.round(avail * 0.65));
      const cardTop = rect.top - inset;
      const textOk = rect.top >= navBottom && rect.bottom <= innerHeight - 24;
      const cardOk = cardTop >= navBottom && cardTop + visibleCard <= innerHeight - 16;
      if (textOk && cardOk) return scrollY;
      const desired = navBottom + Math.max(0, avail - visibleCard) / 2;
      return clamp(scrollY + rect.top - desired, 0, maxScroll);
    };
    const currentNav = visibleNavHeight();
    let next = computeNext(currentNav);
    const futureNav = navHeightAfterScroll(next);
    if (futureNav !== currentNav) next = computeNext(futureNav);
    if (Math.abs(next - scrollY) > 2) {
      scrollTo({ top: next, behavior: 'smooth' });
      return true;
    }
    return false;
  }

  /** Keep a newly opened draft card in view without jumping if it already fits on screen. */
  function ensureVisible(id: string) {
    const item = items.find((i) => i.id === id);
    if (el.hidden || !item) return;
    item.el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  return {
    el,
    render,
    syncRanges,
    setActive,
    bringTextToCard,
    ensureVisible,
    hasOpenForm,
    hasUnsavedInput,
    layout(immediate = false) {
      if (immediate) layout();
      else schedule();
    },
    get visible() {
      return !el.hidden;
    },
    show(on: boolean) {
      if (el.hidden === !on) return;
      el.hidden = !on;
      if (on) schedule();
    },
    draftTextarea: () => track.querySelector<HTMLTextAreaElement>('.anno-draft textarea'),
    destroy() {
      cancelAnimationFrame(frame);
      clearTimeout(settleTimer);
      ro.disconnect();
      postRo.disconnect();
      removeEventListener('resize', schedule);
      el.remove();
    },
  };
}

export type Rail = ReturnType<typeof createRail>;
