/**
 * Wide screens (>= 1360px): Feishu / Google Docs margin cards in document coordinates
 * beside the article (no sticky pinning, single native global scrollbar).
 *
 * - Each card aligns horizontally beside its annotated line; nearby cards pack down
 *   with a small gap so they never overlap.
 * - Clicking a card or highlight glides the active card level with its text (pushing
 *   earlier cards up without ever crossing into the hero banner).
 * - Active-state changes and background re-anchoring update attributes and positions
 *   in-place so open reply/draft forms are never wiped.
 */
import type { TextAnchor } from './anchor';
import type { Thread } from './api';
import { draftCard, threadCard, type CardHandlers } from './cards';
import { fullNavHeight, h, navHeightAfterScroll, visibleNavHeight } from './render';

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
}

const lineRect = (r: Range) => r.getClientRects()[0] ?? r.getBoundingClientRect();
/** Distance from a card's top edge to its quote's top edge. */
const quoteInset = (card: HTMLElement) => {
  const quote = card.querySelector<HTMLElement>('.anno-quote');
  return quote ? quote.getBoundingClientRect().top - card.getBoundingClientRect().top : 10;
};
const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), Math.max(lo, hi));

export function createRail(handlers: RailHandlers) {
  const el = h('div', { class: 'anno-rail', role: 'complementary', 'aria-label': '划词批注', hidden: true });
  document.body.append(el);

  let items: Item[] = [];
  let tail: HTMLElement[] = [];
  let activeId: string | undefined;
  /** Downward push applied to the active card when earlier cards hit the top ceiling. */
  let activeShift = 0;
  let frame = 0;

  const ro = new ResizeObserver(() => schedule());
  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(() => ((frame = 0), layout()));
  };
  addEventListener('resize', schedule);

  el.addEventListener('click', (e) => {
    const card = (e.target as Element).closest<HTMLElement>('.anno-thread');
    if (!card || card.hasAttribute('data-orphan')) return;
    const target = e.target as Element;
    if (card.hasAttribute('data-active') || target.closest('a, button, input, textarea, form')) return;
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
    const related = new Set(view.relatedIds ?? []);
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
        const card = threadCard(t, { orphan: false, active: t.root.id === activeId }, handlers);
        card.toggleAttribute('data-related', related.has(t.root.id));
        items.push({ id: t.root.id, el: card, range });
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

  /** Toggle active/related cards in-place and re-align cards smoothly without rebuilding DOM. */
  function setActive(id: string | undefined, relatedIds?: readonly string[]) {
    activeId = el.querySelector('.anno-draft') ? DRAFT_ID : id;
    const related = new Set(relatedIds ?? []);
    for (const card of el.querySelectorAll<HTMLElement>('.anno-thread')) {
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
    el.style.left = `${Math.round(layoutBox.right + scrollX)}px`;
    const min = post.top + scrollY;
    // Never push earlier cards above the post top into the hero banner.
    const ceiling = Math.max(fullNavHeight() + GAP, min);

    const placed = items
      .map((i) => ({
        i,
        // card quote sits level with its text line
        want: i.range ? lineRect(i.range).top + scrollY - quoteInset(i.el) : min,
        h: i.el.offsetHeight,
      }))
      .sort((a, b) => a.want - b.want);

    const pos: number[] = [];
    const a = placed.findIndex((p) => p.i.id === activeId);
    activeShift = 0;
    if (a >= 0) {
      pos[a] = Math.max(placed[a].want, ceiling);
      for (let k = a - 1; k >= 0; k--) pos[k] = Math.min(placed[k].want, pos[k + 1] - GAP - placed[k].h);
      for (let k = a + 1; k < placed.length; k++) pos[k] = Math.max(placed[k].want, pos[k - 1] + placed[k - 1].h + GAP);
      if (pos[0] < ceiling) {
        const shift = ceiling - pos[0];
        activeShift = shift;
        for (let k = 0; k < placed.length; k++) pos[k] += shift;
      }
    } else {
      for (let k = 0; k < placed.length; k++) pos[k] = Math.max(placed[k].want, k ? pos[k - 1] + placed[k - 1].h + GAP : ceiling);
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
   * Keep the annotated text and its margin card in view:
   * - If the text is already on screen, leave the page steady (nudging minimally only if
   *   the card would clip off the top or bottom of the viewport).
   * - If the text is off-screen (behind the navbar or scrolled past), glide both text and
   *   card smoothly into a comfortable upper reading spot.
   */
  function ensureVisible(id: string) {
    const item = items.find((i) => i.id === id);
    if (el.hidden || !item) return;
    const cardRect = item.el.getBoundingClientRect();
    const cardH = cardRect.height;
    const maxScroll = Math.max(0, document.documentElement.scrollHeight - innerHeight);
    const shift = id === activeId ? activeShift : 0;
    const computeNext = (navH: number) => {
      const navBottom = navH + 16;
      const maxTop = Math.max(navBottom, innerHeight - Math.min(cardH + shift, innerHeight - navBottom - 16) - 16);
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

  /** Ensure the selected card and its annotated text sit level and comfortably in view. */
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
