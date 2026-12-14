/**
 * Wide screens (>= 1360px): Feishu / Google Docs margin cards in document coordinates.
 *
 * - Cards are placed once in reading/creation order from top to bottom: each aligns
 *   with its annotated line when room permits; overlapping/same-line threads align only
 *   the first card and stack the rest below it with fixed spacing.
 * - Clicking a later card never rearranges cards or alters vertical gaps — `.anno-rail`
 *   simply scrolls natively to align that card with its text (cleanly clipping earlier
 *   cards above `#post`).
 * - Scrolling uses 100% browser-native `overflow-y: auto` + `overscroll-behavior: auto`
 *   (no `wheel` listener): pointer over the rail scrolls inner first and chains to the
 *   outer page at the boundary; pointer over the article scrolls the page directly.
 */
import type { TextAnchor } from './anchor';
import type { Thread } from './api';
import { draftCard, threadCard, type CardHandlers } from './cards';
import { h, navHeightAfterScroll, visibleNavHeight } from './render';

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
const DRAFT_ID = '__draft';

interface Item {
  id: string;
  el: HTMLElement;
  range: Range | null;
  order: number;
}

const lineRect = (r: Range) => r.getClientRects()[0] ?? r.getBoundingClientRect();
/** Distance from a card's top edge to its quote's top edge. */
const quoteInset = (card: HTMLElement) => {
  const quote = card.querySelector<HTMLElement>('.anno-quote');
  return quote ? quote.getBoundingClientRect().top - card.getBoundingClientRect().top : 10;
};
const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), Math.max(lo, hi));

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

  const ro = new ResizeObserver(() => schedule());
  const postRo = new ResizeObserver(() => schedule());
  const postEl = document.getElementById('post') ?? document.getElementById('article-container');
  if (postEl) postRo.observe(postEl);

  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(() => ((frame = 0), layout()));
  };
  addEventListener('resize', schedule);

  /** Keep `.anno-rail-track` tall enough for both natural overflow and active card alignment without dead scroll space at rest. */
  const syncTrackHeight = () => {
    const target = activeId ? (alignScroll.get(activeId) ?? 0) : 0;
    const needed = Math.max(target, Math.ceil(el.scrollTop));
    track.style.height = `${Math.max(naturalBottom, railHeight + needed)}px`;
  };

  const scrollToActive = (behavior: ScrollBehavior) => {
    clearTimeout(settleTimer);
    const target = activeId ? (alignScroll.get(activeId) ?? 0) : 0;
    syncTrackHeight();
    if (Math.abs(el.scrollTop - target) > 1) {
      el.scrollTo({ top: target, behavior });
    }
    if (behavior === 'smooth') {
      settleTimer = window.setTimeout(syncTrackHeight, 500);
    } else {
      syncTrackHeight();
    }
  };

  el.addEventListener('scrollend', () => {
    clearTimeout(settleTimer);
    syncTrackHeight();
  });

  track.addEventListener('click', (e) => {
    const card = (e.target as Element).closest<HTMLElement>('.anno-thread');
    if (!card || card.hasAttribute('data-orphan')) return;
    const target = e.target as Element;
    if (card.hasAttribute('data-active') || target.closest('a, button, input, textarea, form')) return;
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
    scrollToActive('instant');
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
  function setActive(id: string | undefined, relatedIds?: readonly string[]) {
    activeId = track.querySelector('.anno-draft') ? DRAFT_ID : id;
    const related = new Set(relatedIds ?? []);
    for (const card of track.querySelectorAll<HTMLElement>('.anno-thread')) {
      const tid = card.dataset.threadId!;
      card.toggleAttribute('data-active', tid === activeId);
      card.toggleAttribute('data-related', tid !== activeId && related.has(tid));
    }
    scrollToActive('smooth');
  }

  function layout() {
    if (el.hidden) return;
    const layoutBox = document.querySelector('.layout')?.getBoundingClientRect();
    const article = document.getElementById('article-container')?.getBoundingClientRect();
    const post = (document.getElementById('post') ?? document.getElementById('article-container'))?.getBoundingClientRect();
    if (!layoutBox || !article || !post) return;

    // .layout already carries 15px right padding, matching the 15px gap between aside and article.
    const railTop = Math.round(post.top + scrollY);
    railHeight = Math.max(Math.round(post.height), 200);
    el.style.left = `${Math.round(layoutBox.right + scrollX)}px`;
    el.style.top = `${railTop}px`;
    el.style.height = `${railHeight}px`;

    // Pure top-to-bottom layout in local `.anno-rail` coordinates (y = 0 is `post.top`).
    // Card positions stay rigid across focus changes so vertical gaps never shift.
    const placed = items
      .map((i) => ({
        i,
        want: i.range ? lineRect(i.range).top + scrollY - railTop - quoteInset(i.el) : 0,
        h: i.el.offsetHeight,
      }))
      .sort((a, b) => a.want - b.want || a.i.order - b.i.order);

    alignScroll.clear();
    const pos: number[] = [];
    let bottom = 0;
    for (let k = 0; k < placed.length; k++) {
      pos[k] = Math.max(placed[k].want, k ? pos[k - 1] + placed[k - 1].h + GAP : 0);
      placed[k].i.el.style.top = `${Math.round(pos[k])}px`;
      alignScroll.set(placed[k].i.id, Math.max(0, Math.round(pos[k] - Math.max(placed[k].want, 0))));
      bottom = Math.max(bottom, pos[k] + placed[k].h + GAP);
    }

    const tailHeight = tail.reduce((sum, t) => sum + t.offsetHeight + GAP, 0);
    let y = Math.max(bottom + GAP, 0, article.bottom + scrollY - railTop - tailHeight);
    for (const t of tail) {
      t.style.top = `${Math.round(y)}px`;
      y += t.offsetHeight + GAP;
    }
    naturalBottom = Math.max(bottom, y, 200) + 40;
    syncTrackHeight();
  }

  /**
   * Keep the annotated text and its margin card in view:
   * - If the text is already on screen, leave the page steady (nudging minimally only if
   *   the card would clip off the top or bottom of the viewport).
   * - If the text is off-screen, glide both text and card smoothly into a comfortable upper spot.
   */
  function ensureVisible(id: string) {
    const item = items.find((i) => i.id === id);
    if (el.hidden || !item) return;
    const cardH = item.el.offsetHeight;
    const maxScroll = Math.max(0, document.documentElement.scrollHeight - innerHeight);
    const computeNext = (navH: number) => {
      const navBottom = navH + 16;
      const maxTop = Math.max(navBottom, innerHeight - Math.min(cardH, innerHeight - navBottom - 16) - 16);
      const top = item.range ? lineRect(item.range).top : item.el.getBoundingClientRect().top;
      const inView = top >= navBottom && top <= innerHeight - 24;
      const target = inView ? top : navBottom + Math.max(0, innerHeight - navBottom) / 4;
      const desired = clamp(target, navBottom, maxTop);
      return clamp(scrollY + top - desired, 0, maxScroll);
    };
    const currentNav = visibleNavHeight();
    let next = computeNext(currentNav);
    const futureNav = navHeightAfterScroll(next);
    if (futureNav !== currentNav) next = computeNext(futureNav);
    if (Math.abs(next - scrollY) > 2) scrollTo({ top: next, behavior: 'smooth' });
  }

  function bringTextToCard(id: string) {
    ensureVisible(id);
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
    layout: schedule,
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
