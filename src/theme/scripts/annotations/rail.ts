/**
 * Wide screens (>= 1360px): Feishu-style sticky scrollable annotation column beside
 * the article (hidden scrollbar, smooth bidirectional alignment).
 *
 * - Starts horizontally aligned with the first annotation's text line.
 * - Scrolling prioritizes the article first; once the article reaches the bottom,
 *   scrolling continues seamlessly into the annotation column (and unwinds back up).
 * - Clicking a highlight scrolls the column so its card glides level with that line;
 *   clicking a card or quote scrolls the article so the line glides level beside it.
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

const DRAFT_ID = '__draft';
/** Matches #aside-content .sticky_layout vertical offset below the navbar. */
const STICKY_GAP = 20;
const BOTTOM_GAP = 16;

interface Item {
  id: string;
  el: HTMLElement;
  range: Range | null;
}

const lineRect = (r: Range) => r.getClientRects()[0] ?? r.getBoundingClientRect();
const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), Math.max(lo, hi));

export function createRail(handlers: RailHandlers) {
  const scroller = h('div', { class: 'anno-rail-sticky' });
  const el = h('div', { class: 'anno-rail', role: 'complementary', 'aria-label': '划词批注', hidden: true }, scroller);
  document.body.append(el);

  let items: Item[] = [];
  let activeId: string | undefined;
  let frame = 0;

  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(() => ((frame = 0), layout()));
  };
  const ro = new ResizeObserver(schedule);
  const layoutEl = document.querySelector('.layout');
  if (layoutEl) ro.observe(layoutEl);
  addEventListener('resize', schedule);

  /**
   * Scroll priority:
   * - Down: scroll the article first until it hits the bottom, then scroll the annotation column.
   * - Up: if at the bottom with the column scrolled down, unwind the column back to top first,
   *   then scroll the article up (overscroll chains naturally when hovering the column).
   */
  const onWheel = (e: WheelEvent) => {
    if (el.hidden || !e.deltaY) return;
    const target = e.target as Element | null;
    if (target?.closest('pre, textarea, .toc-content, .anno-emoji-grid, #anno-panel')) return;
    const maxWin = Math.max(0, document.documentElement.scrollHeight - innerHeight);
    const maxRail = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
    const inRail = Boolean(target && el.contains(target));
    if (e.deltaY > 0) {
      if (scrollY < maxWin - 1) {
        if (inRail) {
          e.preventDefault();
          scrollBy({ top: e.deltaY, behavior: 'instant' });
        }
      } else if (maxRail > 1 && scroller.scrollTop < maxRail - 1 && !inRail) {
        e.preventDefault();
        scroller.scrollBy({ top: e.deltaY, behavior: 'instant' });
      }
    } else if (scrollY >= maxWin - 1 && scroller.scrollTop > 1 && !inRail) {
      e.preventDefault();
      scroller.scrollBy({ top: e.deltaY, behavior: 'instant' });
    }
  };
  addEventListener('wheel', onWheel, { passive: false });

  scroller.addEventListener('click', (e) => {
    const card = (e.target as Element).closest<HTMLElement>('.anno-thread');
    if (!card || card.hasAttribute('data-orphan')) return;
    const target = e.target as Element;
    if (target.closest('a, button, input, textarea, form')) return;
    handlers.onSelectThread(card.dataset.threadId!);
  });
  scroller.addEventListener('pointerover', (e) => {
    const card = (e.target as Element).closest<HTMLElement>('.anno-thread');
    handlers.onHover(card && !card.hasAttribute('data-orphan') ? card.dataset.threadId : undefined);
  });
  scroller.addEventListener('pointerleave', () => handlers.onHover(undefined));

  const hasOpenForm = () => Boolean(scroller.querySelector('.anno-form'));
  const hasUnsavedInput = () =>
    [...scroller.querySelectorAll<HTMLTextAreaElement>('.anno-form textarea')].some((t) => t.value.trim().length > 0);

  function render(view: RailView) {
    activeId = view.draft ? DRAFT_ID : view.activeId;
    const related = new Set(view.relatedIds ?? []);
    const prevScroll = scroller.scrollTop;
    items = [];
    const gone: Thread[] = [];

    if (view.draft) {
      items.push({ id: DRAFT_ID, el: draftCard(view.draft.anchor, handlers).el, range: view.draft.range });
    }
    for (const t of view.threads) {
      const range = view.ranges.get(t.root.id);
      if (!range) gone.push(t);
      else {
        const card = threadCard(t, { orphan: false, active: t.root.id === activeId }, handlers);
        card.toggleAttribute('data-related', related.has(t.root.id));
        items.push({ id: t.root.id, el: card, range });
      }
    }
    // Keep draft & threads in document reading order inside the scrollable column
    items.sort((a, b) => {
      const ta = a.range ? lineRect(a.range).top : Infinity;
      const tb = b.range ? lineRect(b.range).top : Infinity;
      return ta - tb;
    });

    const tail = gone.length
      ? [
          h('h3', { class: 'anno-orphans-title' }, '原文已修改'),
          ...gone.map((t) => threadCard(t, { orphan: true, active: t.root.id === activeId }, handlers)),
        ]
      : [];

    scroller.replaceChildren(...items.map((i) => i.el), ...tail);
    scroller.scrollTop = prevScroll;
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

  /** Toggle active/related cards in-place without rebuilding DOM. */
  function setActive(id: string | undefined, relatedIds?: readonly string[]) {
    activeId = scroller.querySelector('.anno-draft') ? DRAFT_ID : id;
    const related = new Set(relatedIds ?? []);
    for (const card of scroller.querySelectorAll<HTMLElement>('.anno-thread')) {
      const tid = card.dataset.threadId!;
      card.toggleAttribute('data-active', tid === activeId);
      card.toggleAttribute('data-related', tid !== activeId && related.has(tid));
    }
  }

  /**
   * Position the sticky track flush beside `.layout`, starting horizontally level with
   * the first located annotation's text line and extending down to the bottom of the page.
   */
  function layout() {
    if (el.hidden) return;
    const layoutBox = document.querySelector('.layout')?.getBoundingClientRect();
    const post = (document.getElementById('post') ?? document.getElementById('article-container'))?.getBoundingClientRect();
    if (!layoutBox || !post) return;

    const first = items.find((i) => i.range);
    const firstQuote = first?.el.querySelector<HTMLElement>('.anno-quote') ?? first?.el;
    const firstInset =
      first && firstQuote ? firstQuote.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop : 14;
    const minTop = post.top + scrollY;
    const railTop = first?.range ? Math.max(minTop, lineRect(first.range).top + scrollY - firstInset) : minTop;
    const pageBottom = Math.max(layoutBox.bottom + scrollY, document.documentElement.scrollHeight - BOTTOM_GAP);

    // .layout already carries 15px right padding, matching the 15px gap between aside and article.
    el.style.left = `${Math.round(layoutBox.right + scrollX)}px`;
    el.style.top = `${Math.round(railTop)}px`;
    el.style.height = `${Math.max(Math.round(pageBottom - railTop), 200)}px`;
  }

  /**
   * Article → Column: smoothly scroll the annotation column so `id`'s card glides
   * horizontally level with its highlighted text, without moving the article.
   */
  function alignCardToText(id: string, behavior: ScrollBehavior = 'smooth') {
    const item = items.find((i) => i.id === id);
    if (el.hidden || !item) return;
    const box = scroller.getBoundingClientRect();
    const cardRect = item.el.getBoundingClientRect();
    const quote = item.el.querySelector<HTMLElement>('.anno-quote') ?? item.el;
    const quoteRect = quote.getBoundingClientRect();
    const quoteInset = quoteRect.top - cardRect.top;
    if (item.range) {
      const textY = lineRect(item.range).top;
      const maxCardTop = Math.max(box.top + 8, box.bottom - Math.min(cardRect.height, box.height - 16) - 8);
      const targetQuoteY = clamp(textY, box.top + 8 + quoteInset, maxCardTop + quoteInset);
      const delta = quoteRect.top - targetQuoteY;
      if (Math.abs(delta) > 2) scroller.scrollBy({ top: delta, behavior });
    } else {
      item.el.scrollIntoView({ block: 'nearest', behavior });
    }
  }

  /**
   * Column → Article: smoothly scroll the article so `id`'s annotated line glides
   * horizontally level beside its card in one motion (predicting navbar hide/show).
   */
  function bringTextToCard(id: string) {
    const item = items.find((i) => i.id === id);
    if (el.hidden || !item || !item.range) return;
    layout();
    item.el.scrollIntoView({ block: 'nearest', behavior: 'instant' });

    const quote = item.el.querySelector<HTMLElement>('.anno-quote') ?? item.el;
    const scrollerBox = scroller.getBoundingClientRect();
    const quoteOffset = quote.getBoundingClientRect().top - scrollerBox.top + scroller.scrollTop;
    const textRect = lineRect(item.range);
    const textDocTop = textRect.top + scrollY;
    const railDocTop = parseFloat(el.style.top) || scrollerBox.top + scrollY;
    const maxScroll = Math.max(0, document.documentElement.scrollHeight - innerHeight);

    const computeNext = (navH: number) => {
      const stickyTop = navH + STICKY_GAP;
      const futureMaxH = Math.max(120, innerHeight - stickyTop - BOTTOM_GAP);
      const futureMaxScrollTop = Math.max(0, scroller.scrollHeight - futureMaxH);
      const nextScrollTop = Math.min(scroller.scrollTop, futureMaxScrollTop);
      const futureQuoteY = clamp(
        stickyTop + quoteOffset - nextScrollTop,
        stickyTop,
        innerHeight - Math.max(textRect.height, 40) - BOTTOM_GAP,
      );
      return clamp(textDocTop - futureQuoteY, 0, maxScroll);
    };

    const currentNav = visibleNavHeight();
    let next = computeNext(currentNav);
    const futureNav = navHeightAfterScroll(next);
    if (futureNav !== currentNav) next = computeNext(futureNav);

    // If the target sits above the sticky threshold (rail not docked yet), align inside the column too
    const stickyThreshold = railDocTop - (futureNav + STICKY_GAP);
    if (next < stickyThreshold) {
      const desiredScrollTop = quoteOffset - (textDocTop - railDocTop);
      if (desiredScrollTop >= 0) scroller.scrollTo({ top: desiredScrollTop, behavior: 'smooth' });
      // For the first card when rail isn't sticky yet, text & card already sit level in the document
      if (Math.abs(textDocTop - (railDocTop + quoteOffset - scroller.scrollTop)) <= 4) {
        if (textRect.top >= currentNav + STICKY_GAP && textRect.bottom <= innerHeight - BOTTOM_GAP) return;
      }
    }
    if (Math.abs(next - scrollY) > 2) scrollTo({ top: next, behavior: 'smooth' });
  }

  /** Keep an active composer (draft / reply form) scrolled cleanly into view inside the column. */
  function ensureVisible(id: string) {
    const item = items.find((i) => i.id === id);
    if (el.hidden || !item) return;
    if (id === DRAFT_ID) {
      alignCardToText(id);
      return;
    }
    const form = item.el.querySelector<HTMLElement>('.anno-form');
    (form ?? item.el).scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  return {
    el,
    render,
    syncRanges,
    setActive,
    alignCardToText,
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
      if (on) layout();
    },
    draftTextarea: () => scroller.querySelector<HTMLTextAreaElement>('.anno-draft textarea'),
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
