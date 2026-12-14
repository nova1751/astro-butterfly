/**
 * Wide screens (>= 1360px): Feishu / Google Docs margin cards in document coordinates.
 *
 * - Initial layout packs threads top-to-bottom in reading/creation order: each aligns
 *   with its annotated line when room permits; overlapping/same-line threads align only
 *   the first card and stack the rest below it.
 * - Clicking a later card aligns it level with its own text and pushes earlier cards
 *   upward (cards pushed past the top of `#post` are clipped cleanly instead of bleeding
 *   into the hero banner).
 * - Scrolling always scrolls the whole page natively; only once the page reaches the
 *   very top (`scrollY === 0`), scrolling further up smoothly rolls any clipped upper
 *   cards back down into view.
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
  /** How many pixels the topmost card has been pushed above `post.top` (0 when nothing is clipped). */
  let clippedTop = 0;
  /** Downward scroll offset applied to `track` when rolling clipped upper cards back at `scrollY === 0`. */
  let revealOffset = 0;
  let contentBottom = 200;
  let frame = 0;

  const ro = new ResizeObserver(() => schedule());
  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(() => ((frame = 0), layout()));
  };
  addEventListener('resize', schedule);

  const applyReveal = () => {
    track.style.transform = revealOffset ? `translateY(${Math.round(revealOffset)}px)` : '';
    el.style.height = `${Math.max(Math.ceil(contentBottom + revealOffset + 40), 200)}px`;
  };

  /**
   * Scrolling always scrolls the whole page natively. Only when the page is already at the
   * very top (`scrollY <= 1`) and earlier cards were pushed above `#post` (`clippedTop > 0`),
   * wheeling further up smoothly rolls those clipped cards back down into view.
   */
  const onWheel = (e: WheelEvent) => {
    if (el.hidden || !e.deltaY || clippedTop <= 0) return;
    const target = e.target as Element | null;
    if (target?.closest('pre, textarea, .toc-content, .anno-emoji-grid, #anno-panel')) return;
    if (scrollY <= 1 && e.deltaY < 0 && revealOffset < clippedTop) {
      e.preventDefault();
      revealOffset = Math.min(clippedTop, revealOffset - e.deltaY);
      applyReveal();
    }
  };
  addEventListener('wheel', onWheel, { passive: false });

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
    revealOffset = 0;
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
  }

  /** Update ranges without destroying DOM (preserves active reply/draft forms). */
  function syncRanges(ranges: ReadonlyMap<string, Range>, draftRange?: Range | null) {
    for (const item of items) {
      if (item.id === DRAFT_ID) item.range = draftRange ?? item.range;
      else item.range = ranges.get(item.id) ?? null;
    }
    schedule();
  }

  /** Toggle active/related cards in-place and re-align cards smoothly without rebuilding DOM. */
  function setActive(id: string | undefined, relatedIds?: readonly string[]) {
    activeId = track.querySelector('.anno-draft') ? DRAFT_ID : id;
    revealOffset = 0;
    const related = new Set(relatedIds ?? []);
    for (const card of track.querySelectorAll<HTMLElement>('.anno-thread')) {
      const tid = card.dataset.threadId!;
      card.toggleAttribute('data-active', tid === activeId);
      card.toggleAttribute('data-related', tid !== activeId && related.has(tid));
    }
    layout();
  }

  function layout() {
    if (el.hidden) return;
    const layoutBox = document.querySelector('.layout')?.getBoundingClientRect();
    const article = document.getElementById('article-container')?.getBoundingClientRect();
    const post = (document.getElementById('post') ?? document.getElementById('article-container'))?.getBoundingClientRect();
    if (!layoutBox || !article || !post) return;

    // .layout already carries 15px right padding, matching the 15px gap between aside and article.
    const railTop = Math.round(post.top + scrollY);
    el.style.left = `${Math.round(layoutBox.right + scrollX)}px`;
    el.style.top = `${railTop}px`;

    // Local Y coordinates inside `.anno-rail` (y = 0 is `post.top`)
    const placed = items
      .map((i) => ({
        i,
        want: i.range ? lineRect(i.range).top + scrollY - railTop - quoteInset(i.el) : 0,
        h: i.el.offsetHeight,
      }))
      .sort((a, b) => a.want - b.want || a.i.order - b.i.order);

    const pos: number[] = [];
    const a = placed.findIndex((p) => p.i.id === activeId);
    if (a >= 0) {
      // Pin the active card dead-level with its own annotated line; push earlier cards up freely.
      pos[a] = Math.max(placed[a].want, 0);
      for (let k = a - 1; k >= 0; k--) pos[k] = Math.min(placed[k].want, pos[k + 1] - GAP - placed[k].h);
      for (let k = a + 1; k < placed.length; k++) pos[k] = Math.max(placed[k].want, pos[k - 1] + placed[k - 1].h + GAP);
    } else {
      for (let k = 0; k < placed.length; k++) pos[k] = Math.max(placed[k].want, k ? pos[k - 1] + placed[k - 1].h + GAP : 0);
    }

    clippedTop = pos.length && pos[0] < 0 ? -pos[0] : 0;
    revealOffset = clamp(revealOffset, 0, clippedTop);

    let bottom = 0;
    placed.forEach((p, k) => {
      p.i.el.style.top = `${Math.round(pos[k])}px`;
      bottom = Math.max(bottom, pos[k] + p.h + GAP);
    });

    const tailHeight = tail.reduce((sum, t) => sum + t.offsetHeight + GAP, 0);
    let y = Math.max(bottom + GAP, 0, article.bottom + scrollY - railTop - tailHeight);
    for (const t of tail) {
      t.style.top = `${Math.round(y)}px`;
      y += t.offsetHeight + GAP;
    }
    contentBottom = Math.max(bottom, y, article.bottom + scrollY - railTop);
    applyReveal();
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
    const cardRect = item.el.getBoundingClientRect();
    const cardH = cardRect.height;
    const maxScroll = Math.max(0, document.documentElement.scrollHeight - innerHeight);
    const computeNext = (navH: number) => {
      const navBottom = navH + 16;
      const maxTop = Math.max(navBottom, innerHeight - Math.min(cardH, innerHeight - navBottom - 16) - 16);
      const top = item.range ? lineRect(item.range).top : cardRect.top;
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
      ro.disconnect();
      removeEventListener('resize', schedule);
      removeEventListener('wheel', onWheel);
      el.remove();
    },
  };
}

export type Rail = ReturnType<typeof createRail>;
