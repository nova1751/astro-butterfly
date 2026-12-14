/**
 * Wide screens (>= 1360px): Feishu-style sticky scrollable annotation column beside
 * the article (hidden scrollbar, smooth bidirectional alignment).
 *
 * - Clicking a highlight in the article scrolls the column so its card glides level
 *   with that line without moving the article.
 * - Clicking a card or its quote scrolls the article so the highlighted line glides
 *   level beside that card in one smooth motion (accounting for navbar visibility).
 * - Active-state changes and background re-anchoring update attributes in-place so
 *   open reply/draft forms are never wiped.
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
  let syncFrame = 0;
  let lastWindowY = scrollY;
  let hoveringRail = false;
  /** Target scrollY of a programmatic bringTextToCard() scroll; pauses passive rail sync until settled. */
  let programmaticTarget: number | undefined;
  let settleTimer = 0;

  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(() => ((frame = 0), layout()));
  };
  addEventListener('resize', schedule);

  const clearProgrammatic = () => {
    programmaticTarget = undefined;
    clearTimeout(settleTimer);
  };

  /**
   * Passively scroll the right annotation column as the reader scrolls the article,
   * interpolating cleanly between each annotation's document position and its card's
   * offset in the column. Never fights manual rail scrolling or open reply/draft forms.
   */
  function syncToArticle() {
    const dy = scrollY - lastWindowY;
    lastWindowY = scrollY;
    if (el.hidden || !dy) return;
    if (programmaticTarget !== undefined) {
      clearTimeout(settleTimer);
      if (Math.abs(scrollY - programmaticTarget) <= 3) programmaticTarget = undefined;
      else settleTimer = window.setTimeout(clearProgrammatic, 200);
      return;
    }
    if (hoveringRail || hasOpenForm()) return;
    const maxScrollTop = scroller.scrollHeight - scroller.clientHeight;
    if (maxScrollTop <= 1) return;

    const box = scroller.getBoundingClientRect();
    const readingOffset = Math.min(box.height * 0.25, 180);
    const readingDocY = scrollY + box.top + readingOffset;
    const anchors: { docY: number; st: number }[] = [];
    for (const item of items) {
      if (!item.range) continue;
      const quote = item.el.querySelector<HTMLElement>('.anno-quote') ?? item.el;
      const docY = lineRect(item.range).top + scrollY;
      const cardOffset = quote.getBoundingClientRect().top - box.top + scroller.scrollTop;
      anchors.push({ docY, st: clamp(cardOffset - readingOffset, 0, maxScrollTop) });
    }
    if (!anchors.length) return;
    const railDocTop = parseFloat(el.style.top) || box.top + scrollY;
    const railDocBottom = railDocTop + (parseFloat(el.style.height) || 0);
    // Ensure scrolling all the way to the top/bottom of the article reaches 0 / maxScrollTop.
    const pts: { docY: number; st: number }[] = [
      { docY: railDocTop, st: 0 },
      ...anchors,
      { docY: Math.max(railDocBottom - box.height * 0.5, anchors[anchors.length - 1].docY + 1), st: maxScrollTop },
    ];
    let target = maxScrollTop;
    if (readingDocY <= pts[0].docY) {
      target = pts[0].st;
    } else {
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i];
        const b = pts[i + 1];
        if (readingDocY <= b.docY) {
          const span = Math.max(1, b.docY - a.docY);
          const t = clamp((readingDocY - a.docY) / span, 0, 1);
          target = a.st + (b.st - a.st) * t;
          break;
        }
      }
    }
    const cur = scroller.scrollTop;
    const diff = target - cur;
    if (Math.abs(diff) <= 1) return;
    // Never scroll the column opposite to the reader's scroll direction (e.g. right after manual rail scrolling).
    if (Math.sign(diff) !== Math.sign(dy)) return;
    const step = Math.max(Math.abs(dy) * 1.5, 24);
    scroller.scrollTop = Math.abs(diff) <= step ? target : cur + Math.sign(diff) * step;
  }

  const onWindowScroll = () => {
    if (!syncFrame) {
      syncFrame = requestAnimationFrame(() => {
        syncFrame = 0;
        syncToArticle();
      });
    }
  };
  addEventListener('scroll', onWindowScroll, { passive: true });
  const onUserInput = () => {
    if (programmaticTarget !== undefined) clearProgrammatic();
  };
  addEventListener('wheel', onUserInput, { passive: true });
  addEventListener('touchstart', onUserInput, { passive: true });

  scroller.addEventListener(
    'wheel',
    (e) => {
      if (e.deltaY <= 0) return;
      const stickyTop = visibleNavHeight() + STICKY_GAP;
      const box = scroller.getBoundingClientRect();
      // Before the sticky column has docked at the top of the viewport, scroll the outer page first.
      if (box.top > stickyTop + 2 && scrollY < document.documentElement.scrollHeight - innerHeight - 1) {
        e.preventDefault();
        scrollBy({ top: e.deltaY, behavior: 'instant' });
      }
    },
    { passive: false },
  );
  scroller.addEventListener('click', (e) => {
    const card = (e.target as Element).closest<HTMLElement>('.anno-thread');
    if (!card || card.hasAttribute('data-orphan')) return;
    const target = e.target as Element;
    if (target.closest('a, button, input, textarea, form')) return;
    handlers.onSelectThread(card.dataset.threadId!);
  });
  scroller.addEventListener('pointerenter', () => {
    hoveringRail = true;
  });
  scroller.addEventListener('pointerover', (e) => {
    const card = (e.target as Element).closest<HTMLElement>('.anno-thread');
    handlers.onHover(card && !card.hasAttribute('data-orphan') ? card.dataset.threadId : undefined);
  });
  scroller.addEventListener('pointerleave', () => {
    hoveringRail = false;
    handlers.onHover(undefined);
  });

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

  /** Position the sticky track flush beside `.layout` and spanning `#post`'s vertical bounds. */
  function layout() {
    if (el.hidden) return;
    const layoutBox = document.querySelector('.layout')?.getBoundingClientRect();
    const post = (document.getElementById('post') ?? document.getElementById('article-container'))?.getBoundingClientRect();
    if (!layoutBox || !post) return;

    // .layout already carries 15px right padding, matching the 15px gap between aside and article.
    el.style.left = `${Math.round(layoutBox.right + scrollX)}px`;
    el.style.top = `${Math.round(post.top + scrollY)}px`;
    el.style.height = `${Math.max(Math.round(post.height), 200)}px`;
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
    // Ensure a card scrolled partially out of the column is fully visible first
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

    // If the target sits above the sticky threshold (hero still in view), align inside the column too
    const stickyThreshold = railDocTop - (futureNav + STICKY_GAP);
    if (next < stickyThreshold) {
      const desiredScrollTop = quoteOffset - (textDocTop - railDocTop);
      if (desiredScrollTop >= 0) scroller.scrollTo({ top: desiredScrollTop, behavior: 'smooth' });
    }
    if (Math.abs(next - scrollY) > 2) {
      programmaticTarget = next;
      clearTimeout(settleTimer);
      settleTimer = window.setTimeout(clearProgrammatic, 900);
      scrollTo({ top: next, behavior: 'smooth' });
    }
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
      cancelAnimationFrame(syncFrame);
      clearTimeout(settleTimer);
      removeEventListener('resize', schedule);
      removeEventListener('scroll', onWindowScroll);
      removeEventListener('wheel', onUserInput);
      removeEventListener('touchstart', onUserInput);
      el.remove();
    },
  };
}

export type Rail = ReturnType<typeof createRail>;
