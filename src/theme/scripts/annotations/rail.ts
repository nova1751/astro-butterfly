/**
 * Wide screens (>= 1360px): Feishu-style floating annotation cards to the right
 * of the article, each aligned beside its annotated line.
 *
 * Unlike a naive full re-render, active-state changes and background re-anchoring
 * update attributes and positions in-place so open reply/draft forms are never wiped.
 */
import type { TextAnchor } from './anchor';
import type { Thread } from './api';
import { draftCard, threadCard, type CardHandlers } from './cards';
import { fullNavHeight, h, navHeightAfterScroll, readingTop, visibleNavHeight } from './render';

export interface RailDraft {
  anchor: TextAnchor;
  range: Range | null;
}

export interface RailView {
  threads: Thread[];
  ranges: ReadonlyMap<string, Range>;
  activeId?: string;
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
}

const lineRect = (r: Range) => r.getClientRects()[0] ?? r.getBoundingClientRect();
/** Distance from a card's top edge to its quote's top edge. */
const quoteInset = (card: HTMLElement) => {
  const quote = card.querySelector<HTMLElement>('.anno-quote');
  return quote ? quote.getBoundingClientRect().top - card.getBoundingClientRect().top : 12;
};
const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), Math.max(lo, hi));

export function createRail(handlers: RailHandlers) {
  const el = h('div', { class: 'anno-rail', role: 'complementary', 'aria-label': '划词批注', hidden: true });
  document.body.append(el);

  let items: Item[] = [];
  let tail: HTMLElement[] = [];
  let activeId: string | undefined;
  /** Downward push applied to the active card when earlier cards hit the navbar ceiling. */
  let activeShift = 0;
  let frame = 0;
  /** Where the clicked quote sat; only a click on the quote moves the page to a reading spot. */
  let quoteTop: number | undefined;

  const ro = new ResizeObserver(() => schedule());
  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(() => ((frame = 0), layout()));
  };
  addEventListener('resize', schedule);

  // Capture phase: the quote button's own click handler selects the thread before the
  // event bubbles here, and bringTextToCard() must already see where the card sits.
  el.addEventListener(
    'click',
    (e) => {
      const card = (e.target as Element).closest<HTMLElement>('.anno-thread');
      const quote = card && (e.target as Element).closest<HTMLElement>('.anno-quote');
      if (quote) quoteTop = quote.getBoundingClientRect().top;
    },
    true,
  );
  el.addEventListener('click', (e) => {
    const card = (e.target as Element).closest<HTMLElement>('.anno-thread');
    if (!card) return;
    const target = e.target as Element;
    if (card.hasAttribute('data-active') || target.closest('a, button, input, textarea, form')) return;
    // Expanding a folded card is not a request to move the page: it only scrolls if the
    // card (now level with its text) would otherwise end up out of view.
    handlers.onSelectThread(card.dataset.threadId!);
  });
  el.addEventListener('pointerover', (e) => {
    const card = (e.target as Element).closest<HTMLElement>('.anno-thread');
    handlers.onHover(card && !card.hasAttribute('data-orphan') ? card.dataset.threadId : undefined);
  });
  el.addEventListener('pointerleave', () => handlers.onHover(undefined));

  const hasOpenForm = () => Boolean(el.querySelector('.anno-form'));
  const hasUnsavedInput = () =>
    [...el.querySelectorAll<HTMLTextAreaElement>('.anno-form textarea')].some((t) => t.value.trim().length > 0);

  function render(view: RailView) {
    activeId = view.draft ? DRAFT_ID : view.activeId;
    ro.disconnect();
    items = [];
    const gone: Thread[] = [];

    if (view.draft) {
      items.push({ id: DRAFT_ID, el: draftCard(view.draft.anchor, handlers).el, range: view.draft.range });
    }
    for (const t of view.threads) {
      const range = view.ranges.get(t.root.id);
      if (!range) gone.push(t);
      else {
        items.push({
          id: t.root.id,
          el: threadCard(t, { orphan: false, active: t.root.id === activeId }, handlers),
          range,
        });
      }
    }
    tail = gone.length
      ? [
          h('h3', { class: 'anno-orphans-title' }, '原文已修改'),
          ...gone.map((t) => threadCard(t, { orphan: true, active: t.root.id === activeId }, handlers)),
        ]
      : [];

    const parts = [...items.map((i) => i.el), ...tail];
    el.replaceChildren(...parts);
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

  /** Toggle active card in-place and re-align cards smoothly without rebuilding DOM. */
  function setActive(id: string | undefined) {
    activeId = el.querySelector('.anno-draft') ? DRAFT_ID : id;
    for (const card of el.querySelectorAll<HTMLElement>('.anno-thread')) {
      card.toggleAttribute('data-active', card.dataset.threadId === activeId);
    }
    layout();
  }

  function layout() {
    if (el.hidden) return;
    const layoutBox = document.querySelector('.layout')?.getBoundingClientRect();
    const article = document.getElementById('article-container')?.getBoundingClientRect();
    if (!layoutBox || !article) return;

    el.style.left = `${Math.round(layoutBox.right + scrollX + 12)}px`;
    const min = article.top + scrollY;
    const ceiling = fullNavHeight() + GAP;

    const placed = items
      .map((i) => ({
        i,
        // the card's quote sits exactly level with the text line: the same "level" that
        // ensureVisible() aims for, so a second click on the quote never nudges the page
        want: i.range ? lineRect(i.range).top + scrollY - quoteInset(i.el) : min,
        h: i.el.offsetHeight,
      }))
      .sort((a, b) => a.want - b.want);

    const pos: number[] = [];
    const a = placed.findIndex((p) => p.i.id === activeId);
    activeShift = 0;
    if (a >= 0) {
      pos[a] = placed[a].want;
      for (let k = a - 1; k >= 0; k--) pos[k] = Math.min(placed[k].want, pos[k + 1] - GAP - placed[k].h);
      for (let k = a + 1; k < placed.length; k++) pos[k] = Math.max(placed[k].want, pos[k - 1] + placed[k - 1].h + GAP);
      // Only if pushing earlier cards hits the navbar ceiling, shift minimally downward
      if (pos[0] < ceiling) {
        const shift = ceiling - pos[0];
        activeShift = shift;
        for (let k = 0; k < placed.length; k++) pos[k] += shift;
      }
    } else {
      for (let k = 0; k < placed.length; k++) pos[k] = Math.max(placed[k].want, k ? pos[k - 1] + placed[k - 1].h + GAP : min);
    }

    let bottom = min;
    placed.forEach((p, k) => {
      p.i.el.style.top = `${Math.round(pos[k])}px`;
      bottom = pos[k] + p.h + GAP;
    });

    const tailHeight = tail.reduce((sum, t) => sum + t.offsetHeight + GAP, 0);
    let y = Math.max(bottom + GAP, min, article.bottom + scrollY - tailHeight);
    for (const t of tail) {
      t.style.top = `${Math.round(y)}px`;
      y += t.offsetHeight + GAP;
    }
  }

  /**
   * Scroll the page smoothly so both the annotated text AND its card fit comfortably
   * inside the viewport (keeping them horizontally aligned). Only stops short when
   * the page physically hits top=0 or maxScroll.
   */
  function ensureVisible(id: string, preferredTop?: number, reading = false) {
    const item = items.find((i) => i.id === id);
    if (el.hidden || !item) return;
    const cardRect = item.el.getBoundingClientRect();
    const cardH = cardRect.height;
    const maxScroll = Math.max(0, document.documentElement.scrollHeight - innerHeight);
    const shift = id === activeId ? activeShift : 0;
    const computeNext = (navH: number) => {
      const navBottom = navH + 16;
      const maxTop = Math.max(navBottom, innerHeight - Math.min(cardH, innerHeight - navBottom - 16) - 16);
      const top = item.range ? lineRect(item.range).top : cardRect.top;
      const at = (item.range && preferredTop !== undefined ? preferredTop - shift : undefined) ?? top;
      const desired = clamp(reading ? readingTop(at, navBottom, innerHeight) : at, navBottom, maxTop);
      return clamp(scrollY + top - desired, 0, maxScroll);
    };
    const currentNav = visibleNavHeight();
    let next = computeNext(currentNav);
    // Scrolling up reveals the navbar, scrolling down hides it (unless in read mode).
    const futureNav = navHeightAfterScroll(next);
    if (futureNav !== currentNav) next = computeNext(futureNav);
    // sub-pixel rounding of card positions is not worth a scroll
    if (Math.abs(next - scrollY) > 2) scrollTo({ top: next, behavior: 'smooth' });
  }

  /**
   * Scroll the page smoothly so the selected card and its text stay level and in view;
   * after a click on the quote, the pair also moves up to a comfortable reading position.
   */
  function bringTextToCard(id: string) {
    const at = quoteTop;
    quoteTop = undefined;
    ensureVisible(id, at, at !== undefined);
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
    draftTextarea: () => el.querySelector<HTMLTextAreaElement>('.anno-draft textarea'),
    destroy() {
      cancelAnimationFrame(frame);
      ro.disconnect();
      removeEventListener('resize', schedule);
      el.remove();
    },
  };
}

export type Rail = ReturnType<typeof createRail>;
