/**
 * Inline annotations (划词批注): select text in a post to annotate and discuss
 * it in replies. Storage is the blog's Twikoo backend (see api.ts).
 *
 * Adaptive Feishu-style layout:
 * - Wide screens (>= 1360px): compact floating cards to the right of the article,
 *   aligned beside their annotated lines (rail.ts). Clicking a highlight or a card
 *   scrolls so the text and the whole card sit level and in view.
 * - Rail collapsed / narrower screens: numbered tabs on the viewport's right edge,
 *   one per annotated line (markers.ts), never inside the article card.
 * - Medium screens (769px – 1359px): docked right-edge overlay drawer (panel.ts).
 * - Phones (<= 768px): swipeable bottom sheet with keyboard tracking (panel.ts).
 * - Each annotation is one independent card; open reply/draft forms survive
 *   background DOM mutations and active-state changes.
 */
import annotationsCss from '@/theme/styles/annotations.css?url';
import { useFallbackFont } from '../fallback-font';
import { loadStyle } from '../load-style';
import { toast } from '../store';
import { createAnchor, locateAnchor, MAX_QUOTE, trimSpan, type TextSpan } from './anchor';
import { encodeAnnotation, fetchThreads, getConfig, submitComment, textToHtml, TwikooError, type EmojiImages, type Thread } from './api';
import { avatarUrl } from './avatar';
import { draftCard, threadCard, type CardHandlers } from './cards';
import { loadEmoji } from './emoji';
import { clearAll, paint, rangeHit } from './highlight';
import { createMarkers } from './markers';
import { createPanel, flash } from './panel';
import { createRail, type RailDraft } from './rail';
import { navHeightAfterScroll, readingTop, visibleNavHeight } from './render';
import { createSelectionTrigger } from './selection';
import { buildIndex, offsetOf, revealRange, spanToRange, visibleRect, type TextIndex } from './text-index';

const CJK = /[㐀-鿿]/;
/** Wide enough for left aside + readable article + compact 300px floating cards */
const WIDE = '(min-width: 1360px)';
const RAIL_HIDDEN_KEY = 'anno-rail-hidden';

/** Traditional → Simplified, char by char (same length), loaded only when a quote fails to match. */
let fold: ((s: string) => string) | undefined;
async function loadFold() {
  const { SIMPLIFIED, TRADITIONAL } = await import('../zh-map');
  const s = [...SIMPLIFIED];
  const map = new Map([...TRADITIONAL].map((c, i) => [c, s[i]]));
  fold ??= (text) => {
    let out = '';
    for (const ch of text) out += map.get(ch) ?? ch;
    return out;
  };
}

/** Keep the currently read line (or a specific anchor range) vertically stable if toggling the wide rail reflows the article. */
function keepReadingPosition(article: HTMLElement, change: () => void, anchorRange?: Range) {
  let probe: Range | Element | null = anchorRange ?? null;
  if (!probe) {
    const box = article.getBoundingClientRect();
    if (box.bottom < 0 || box.top > innerHeight) return change();
    const x = box.left + 24;
    const y = Math.min(Math.max(box.top + 4, innerHeight * 0.3), box.bottom - 4);
    const caret = document.caretRangeFromPoint?.(x, y);
    probe = caret && article.contains(caret.startContainer) ? caret : document.elementFromPoint(x, y);
  }
  const top = () => (probe instanceof Range ? visibleRect(probe).top : probe?.getBoundingClientRect().top);
  const before = top();
  change();
  const after = top();
  if (before !== undefined && after !== undefined && Math.abs(after - before) > 1) {
    scrollBy({ top: after - before, behavior: 'instant' });
  }
}

/**
 * Align `range` horizontally with its annotation card inside the docked drawer
 * (or comfortably above the bottom sheet on phones). Clamped to [0, maxScroll]
 * so it only gives up when the page physically cannot scroll any further.
 */
function alignRangeToCard(range: Range, card: HTMLElement | null, isPhone: boolean, sheetBottom: number, behavior: ScrollBehavior = 'smooth') {
  const r = visibleRect(range);
  const maxScroll = Math.max(0, document.documentElement.scrollHeight - innerHeight);
  const currentNav = visibleNavHeight();
  const computeDesired = (navH: number) => {
    const navBottom = navH + 12;
    let targetY: number;
    if (isPhone) {
      const room = Math.max(80, sheetBottom - navBottom);
      if (r.top >= navBottom + 8 && r.bottom <= sheetBottom - 8 && behavior !== 'instant') return null;
      targetY = navBottom + Math.max(8, (room - r.height) / 2);
    } else if (card) {
      const anchor = card.querySelector<HTMLElement>('.anno-quote') ?? card;
      // The docked drawer tracks --nav-offset: panel top shifts by `delta` and its
      // scroll container clamps `scrollTop` if growing reduces maxScrollTop.
      const delta = navH - currentNav;
      const list = card.closest<HTMLElement>('.anno-body');
      const nextScrollTop = list ? Math.min(list.scrollTop, Math.max(0, list.scrollHeight - (list.clientHeight - delta))) : 0;
      const cardY = anchor.getBoundingClientRect().top + delta + (list ? list.scrollTop - nextScrollTop : 0);
      targetY = Math.min(Math.max(cardY, navBottom), innerHeight - Math.max(r.height, 40) - 16);
    } else {
      targetY = navBottom + Math.max(8, (innerHeight - navBottom - r.height) / 2);
    }
    return Math.min(Math.max(scrollY + r.top - targetY, 0), maxScroll);
  };
  let desired = computeDesired(currentNav);
  if (desired === null) return;
  const futureNav = navHeightAfterScroll(desired);
  if (futureNav !== currentNav) {
    desired = computeDesired(futureNav);
    if (desired === null) return;
  }
  if (Math.abs(desired - scrollY) > 1) scrollTo({ top: desired, behavior });
}

/** Find the thread holding a comment id (either root or reply). */
const findThread = (threads: readonly Thread[], commentId: string) =>
  threads.find((t) => t.root.id === commentId || t.replies.some((r) => r.id === commentId));

const normPath = (p: string) => (p.length > 1 && p.endsWith('/') ? p.slice(0, -1) : p);
const parseAnnoHash = (hash: string) => {
  const explicit = /^#(?:anno-|annotations#)([\w-]+)$/.exec(hash);
  const id = explicit?.[1] ?? /^#([\w-]+)$/.exec(hash)?.[1];
  return { explicit: Boolean(explicit) || hash === '#annotations', id };
};

export function initAnnotations() {
  const article = document.querySelector<HTMLElement>('#article-container[data-anno-path]');
  if (!article || article.dataset.annoInit) return;
  article.dataset.annoInit = '1';
  const styleReady = loadStyle(annotationsCss).catch(() => {});
  const envId = article.dataset.annoEnv!;
  const path = article.dataset.annoPath!;
  const ctrl = new AbortController();
  const { signal } = ctrl;
  const wide = matchMedia(WIDE);
  const phone = matchMedia('(max-width: 768px)');

  let index: TextIndex = buildIndex(article);
  let raw: Thread[] = [];
  let ordered: Thread[] = [];
  const ranges = new Map<string, Range>();
  const located = new Set<string>();
  let activeId: string | undefined;
  let relatedIds: string[] = [];
  let focusIds: string[] | undefined;
  let draft: RailDraft | undefined;
  let loading = true;
  let fetching = false;
  let started = false;
  let error: string | undefined;
  let deepLinkDone = false;
  let pendingHash = location.hash;
  let railHidden = (() => {
    try {
      return localStorage.getItem(RAIL_HIDDEN_KEY) === '1';
    } catch {
      return false;
    }
  })();

  const emoji = async () => loadEmoji(await getConfig(envId));
  const emojiFor = async (text: string): Promise<EmojiImages | undefined> => (/:[^\s:]+:/.test(text) ? (await emoji()).images : undefined);
  const sheetTop = () => (phone.matches && panel.isOpen ? panel.el.getBoundingClientRect().top : innerHeight);

  interface ModalSession {
    diagram: HTMLElement;
    asideBody: HTMLElement;
    setAsideOpen: (open: boolean) => void;
    setCount: (count: number) => void;
    renderMarks: (marks: Array<{ id: string; localStart: number; localEnd: number; active?: boolean; draft?: boolean }>) => void;
    zoomToSpan: (localStart: number, localEnd: number, flashId?: string) => void;
    flashHint: (msg: string) => void;
  }
  let modalSession: ModalSession | undefined;
  let modalDraftSpan: { localStart: number; localEnd: number; onDone?: (published?: boolean) => void } | undefined;

  const diagramForRange = (r: Range | undefined): HTMLElement | null => {
    if (!r) return null;
    const c = r.commonAncestorContainer;
    const el = c.nodeType === Node.ELEMENT_NODE ? (c as Element) : c.parentElement;
    return el?.closest<HTMLElement>('.mermaid-diagram') ?? null;
  };

  /** Locate all threads anchored inside a specific Mermaid diagram, with SVG-local character offsets. */
  function threadsInDiagram(diagram: HTMLElement) {
    const svg = diagram.querySelector('svg');
    if (!svg) return [];
    const svgIdx = buildIndex(svg);
    if (!svgIdx.nodes.length) return [];
    const firstIdx = index.nodes.indexOf(svgIdx.nodes[0]);
    if (firstIdx < 0) return [];
    const base = index.starts[firstIdx];
    const limit = base + svgIdx.text.length;
    const out: Array<{ thread: Thread; localStart: number; localEnd: number }> = [];
    for (const t of ordered) {
      const r = ranges.get(t.root.id);
      if (!r || !svg.contains(r.commonAncestorContainer)) continue;
      const start = offsetOf(index, r.startContainer, r.startOffset);
      const end = offsetOf(index, r.endContainer, r.endOffset);
      if (start >= base && end <= limit && end > start) {
        out.push({ thread: t, localStart: start - base, localEnd: end - base });
      }
    }
    return out;
  }

  function renderModalAnnotations(focusId?: string) {
    if (!modalSession) return;
    const session = modalSession;
    const items = threadsInDiagram(session.diagram);
    session.setCount(items.length);

    const marks: Array<{ id: string; localStart: number; localEnd: number; active?: boolean; draft?: boolean }> = items.map((it) => ({
      id: it.thread.root.id,
      localStart: it.localStart,
      localEnd: it.localEnd,
      active: it.thread.root.id === (focusId ?? activeId),
    }));
    if (draft && modalDraftSpan) {
      marks.push({ id: '__draft', localStart: modalDraftSpan.localStart, localEnd: modalDraftSpan.localEnd, draft: true });
    }
    session.renderMarks(marks);

    const modalHandlers: CardHandlers = {
      ...cardHandlers,
      onSubmitDraft: async (note, identity) => {
        const anchor = draft!.anchor;
        const html = encodeAnnotation(anchor, note, await emojiFor(note));
        const id = await submitComment({ envId, path, identity, html, quote: anchor.exact });
        const done = modalDraftSpan?.onDone;
        modalDraftSpan = undefined;
        clearDraft();
        activeId = id;
        await refresh(true);
        done?.(true);
        renderModalAnnotations(id);
        const published = threadsInDiagram(session.diagram).find((it) => it.thread.root.id === id);
        if (published) session.zoomToSpan(published.localStart, published.localEnd, id);
      },
      onCancelDraft: () => {
        const done = modalDraftSpan?.onDone;
        modalDraftSpan = undefined;
        clearDraft();
        done?.(false);
        renderModalAnnotations();
        if (!threadsInDiagram(session.diagram).length) session.setAsideOpen(false);
      },
      onSubmitReply: async (thread, target, text, identity) => {
        const id = await submitComment({
          envId,
          path,
          identity,
          html: textToHtml(text, await emojiFor(text)),
          quote: thread.anchor.exact,
          pid: target.id,
          rid: thread.root.id,
        });
        activeId = thread.root.id;
        await refresh(true);
        session.flashHint('回复已发布');
        renderModalAnnotations(thread.root.id);
        const c = session.asideBody.querySelector<HTMLElement>(`[data-comment-id="${CSS.escape(id)}"]`);
        if (c) {
          c.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
          flash(c);
        }
      },
      onSelectThread: (id) => {
        activate(id);
        renderModalAnnotations(id);
        const hit = threadsInDiagram(session.diagram).find((it) => it.thread.root.id === id);
        if (hit) session.zoomToSpan(hit.localStart, hit.localEnd, id);
      },
      onOpenReply: () => false,
    };

    const nodes: HTMLElement[] = [];
    if (draft && modalDraftSpan) {
      const card = draftCard(draft.anchor, modalHandlers);
      nodes.push(card.el);
    }
    const targetId = focusId ?? activeId;
    for (const it of items) {
      nodes.push(threadCard(it.thread, { orphan: false, active: it.thread.root.id === targetId }, modalHandlers));
    }
    if (!nodes.length) {
      const empty = document.createElement('p');
      empty.className = 'mermaid-modal-aside-empty';
      empty.textContent = '划选左侧图表中的任意文字，即可添加批注。';
      nodes.push(empty);
    }
    session.asideBody.replaceChildren(...nodes);

    if (draft && modalDraftSpan) {
      session.asideBody.querySelector<HTMLTextAreaElement>('.anno-draft textarea')?.focus({ preventScroll: true });
    } else if (focusId) {
      const card = session.asideBody.querySelector<HTMLElement>(`.anno-thread[data-thread-id="${CSS.escape(focusId)}"]`);
      if (card) {
        card.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        flash(card);
      }
    }
  }

  const syncDiagramHighlights = (ids?: readonly string[]) => {
    const activeDiagrams = new Set<Element>();
    const targetIds = ids ?? (activeId ? [activeId] : []);
    for (const id of targetIds) {
      const r = ranges.get(id);
      const container = r?.commonAncestorContainer;
      const el = container?.nodeType === Node.ELEMENT_NODE ? (container as Element) : container?.parentElement;
      const diagram = el?.closest('.mermaid-diagram');
      if (diagram) activeDiagrams.add(diagram);
    }
    if (draft?.range) {
      const c = draft.range.commonAncestorContainer;
      const el = c.nodeType === Node.ELEMENT_NODE ? (c as Element) : c.parentElement;
      const diagram = el?.closest('.mermaid-diagram');
      if (diagram) activeDiagrams.add(diagram);
    }
    article!.querySelectorAll<HTMLElement>('.mermaid-diagram').forEach((d) => {
      if (activeDiagrams.has(d)) d.dataset.annoActive = 'true';
      else delete d.dataset.annoActive;
    });
  };

  const paintActive = (ids: readonly string[] | undefined) => {
    const list = (ids ?? (activeId ? [activeId] : [])).map((k) => ranges.get(k)).filter((r): r is Range => Boolean(r));
    paint('anno-active', list);
    syncDiagramHighlights(ids);
  };

  function activate(id: string | undefined, related: readonly string[] = [], railScroll: ScrollBehavior = 'smooth') {
    activeId = id;
    relatedIds = id ? related.filter((k) => k !== id) : [];
    paintActive(undefined);
    markers.setActive(id ? [id, ...relatedIds] : undefined);
    if (rail.visible) rail.setActive(id, relatedIds, railScroll);
    if (panel.isOpen) panel.setActive(id);
  }

  function clearDraft() {
    draft = undefined;
    paint('anno-draft', []);
    syncDiagramHighlights();
  }

  function renderPanel() {
    panel.render({
      threads: ordered,
      located,
      activeId,
      focusIds,
      draft: draft?.anchor,
      loading,
      error,
    });
  }

  function syncViews(forceRebuild = false, anchorRange?: Range) {
    const isWide = wide.matches;
    const railOn = isWide && !railHidden && (ordered.length > 0 || Boolean(draft));
    if (railOn !== rail.visible) {
      keepReadingPosition(
        article!,
        () => {
          document.documentElement.classList.toggle('anno-rail-on', railOn);
          rail.show(railOn);
        },
        anchorRange,
      );
    }
    btn?.setAttribute('aria-pressed', String(isWide ? railOn : panel.isOpen));
    btn?.setAttribute('title', isWide ? (railOn ? '隐藏划词批注' : '显示划词批注') : '划词批注');

    // Right-edge marker dock only appears when floating cards aren't already shown
    markers.show(!railOn);

    if (railOn) {
      if (forceRebuild || !rail.hasOpenForm()) {
        rail.render({ threads: ordered, ranges, activeId, relatedIds, draft });
      } else {
        rail.syncRanges(ranges, draft?.range);
      }
    }
    if (!isWide && panel.isOpen && (forceRebuild || !panel.hasOpenForm())) {
      renderPanel();
    }
  }

  function setRailHidden(hidden: boolean) {
    railHidden = hidden;
    if (hidden && draft) clearDraft();
    try {
      localStorage.setItem(RAIL_HIDDEN_KEY, hidden ? '1' : '0');
    } catch {
      /* ignore */
    }
    if (hidden) toast('已收起划词批注，点右下角批注按钮或行侧数字可重新打开');
    syncViews(true);
  }

  const cardHandlers: CardHandlers = {
    loadEmoji: emoji,
    profile: async (identity) => {
      const config = await getConfig(envId);
      return { avatar: await avatarUrl(identity, config), admin: Boolean(config.IS_ADMIN) };
    },
    onSubmitDraft: async (note, identity) => {
      const anchor = draft!.anchor;
      const html = encodeAnnotation(anchor, note, await emojiFor(note));
      const id = await submitComment({ envId, path, identity, html, quote: anchor.exact });
      clearDraft();
      activeId = id;
      if (!wide.matches) focusIds = [id];
      await refresh(true);
      if (wide.matches) {
        const c = rail.el.querySelector<HTMLElement>(`[data-comment-id="${CSS.escape(id)}"]`);
        if (c) flash(c);
      } else {
        panel.reveal(id, id);
      }
      toast('批注已发布');
    },
    onSubmitReply: async (thread, target, text, identity) => {
      const id = await submitComment({
        envId,
        path,
        identity,
        html: textToHtml(text, await emojiFor(text)),
        quote: thread.anchor.exact,
        pid: target.id,
        rid: thread.root.id,
      });
      activeId = thread.root.id;
      await refresh(true);
      const scope = wide.matches ? rail.el : panel.el;
      const c = scope.querySelector<HTMLElement>(`[data-comment-id="${CSS.escape(id)}"]`);
      if (c) {
        c.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        flash(c);
      }
      toast('回复已发布');
    },
    onCancelDraft: () => {
      clearDraft();
      if (wide.matches) {
        syncViews(true);
      } else if (ordered.length && !focusIds) {
        renderPanel();
      } else {
        panel.close();
      }
    },
    onSelectThread: (id) => {
      const diagram = diagramForRange(ranges.get(id));
      if (diagram && activeId === id) {
        if (!wide.matches && panel.isOpen) panel.close();
        document.dispatchEvent(new CustomEvent('mermaid:open-modal', { detail: { diagram, focusThreadId: id } }));
        return;
      }
      select(id);
    },
    onOpenReply: (id) => {
      if (!wide.matches || !rail.visible) return false;
      if (reveal(ranges.get(id))) {
        rail.layout(true);
        markers.layout();
      }
      activate(id);
      return rail.bringTextToCard(id);
    },
  };

  const rail = createRail({
    ...cardHandlers,
    onHover: (id) => paintActive(id ? [id] : undefined),
  });

  const markers = createMarkers({
    onPick: (ids) => {
      if (wide.matches) {
        if (railHidden) {
          railHidden = false;
          try {
            localStorage.setItem(RAIL_HIDDEN_KEY, '0');
          } catch {
            /* ignore */
          }
          syncViews(true, ranges.get(ids[0]));
        }
        select(ids[0], { related: ids.slice(1) });
      } else {
        openFocus(ids);
      }
    },
    onHover: (ids) => paintActive(ids),
  });

  const panel = createPanel({
    ...cardHandlers,
    onHover: (id) => paintActive(id ? [id] : undefined),
    onClose: () => {
      focusIds = undefined;
      activate(undefined);
      if (draft) clearDraft();
    },
    onRetry: () => void refresh(true),
    onShowAll: () => {
      focusIds = undefined;
      renderPanel();
    },
  });
  document.body.append(panel.backdrop, panel.el);

  const btn = document.querySelector<HTMLElement>('[data-anno-btn]');
  if (btn) btn.hidden = false;
  btn?.addEventListener(
    'click',
    () => {
      if (wide.matches) {
        if (!ordered.length && !draft) {
          toast('选中正文里的任意文字即可添加批注');
          return;
        }
        setRailHidden(!railHidden);
      } else if (panel.isOpen && !focusIds && !draft) {
        panel.close();
      } else {
        if (draft) clearDraft();
        focusIds = undefined;
        renderPanel();
        panel.open();
      }
    },
    { signal },
  );

  const panelCard = (id: string) => panel.el.querySelector<HTMLElement>(`.anno-thread[data-thread-id="${CSS.escape(id)}"]`);

  let revealing = false;
  const reveal = (r: Range | undefined) => {
    if (!r) return false;
    revealing = true;
    try {
      return revealRange(r);
    } finally {
      revealing = false;
    }
  };

  function select(id: string, opts: { scroll?: boolean; related?: readonly string[] } = {}) {
    const r = ranges.get(id);
    if (r && opts.scroll !== false && reveal(r)) {
      rail.layout(true);
      markers.layout();
    }
    activate(id, opts.related);
    if (wide.matches) {
      if (!rail.visible) syncViews(true);
      if (opts.scroll !== false) rail.bringTextToCard(id);
      return;
    }
    const card = panelCard(id);
    card?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    // Docked drawer: lift the card to a comfortable spot in the list first, so the text
    // aligned beside it below lands there too instead of at the bottom of the screen.
    const list = card?.closest<HTMLElement>('.anno-body');
    if (card && list && !phone.matches && opts.scroll !== false) {
      const box = list.getBoundingClientRect();
      const at = (card.querySelector<HTMLElement>('.anno-quote') ?? card).getBoundingClientRect().top;
      list.scrollBy({ top: at - readingTop(at, box.top + 8, box.bottom), behavior: 'instant' });
    }
    if (r && opts.scroll !== false) requestAnimationFrame(() => alignRangeToCard(r, panelCard(id), phone.matches, sheetTop()));
  }

  function openFocus(ids: string[]) {
    trigger.hide();
    if (draft) clearDraft();
    const r = ranges.get(ids[0]);
    const revealed = reveal(r);
    if (revealed) markers.layout();
    focusIds = ids;
    activate(ids[0]);
    renderPanel();
    panel.open();
    const card = panelCard(ids[0]);
    card?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    // Keep the article steady when opening the drawer from a visible highlight;
    // on phones or when a collapsed block was just expanded, align the text in view.
    if (r && (phone.matches || revealed)) requestAnimationFrame(() => alignRangeToCard(r, card, phone.matches, sheetTop()));
  }

  function relocate(forceRebuild = false) {
    index = buildIndex(article!);
    ranges.clear();
    located.clear();
    const found: { thread: Thread; span: TextSpan; range: Range }[] = [];
    const lost: Thread[] = [];
    for (const t of raw) {
      const span = locateAnchor(index.text, t.anchor, fold);
      const range = span ? spanToRange(index, span) : null;
      if (span && range) {
        found.push({ thread: t, span, range });
        ranges.set(t.root.id, range);
        located.add(t.root.id);
      } else {
        lost.push(t);
      }
    }
    found.sort((a, b) => a.span.start - b.span.start || a.span.end - b.span.end || a.thread.root.created - b.thread.root.created);
    lost.sort((a, b) => a.root.created - b.root.created);
    ordered = [...found.map((f) => f.thread), ...lost];

    if (activeId && !ordered.some((t) => t.root.id === activeId)) activeId = undefined;
    paint('anno', [...ranges.values()]);
    paintActive(undefined);

    // Update right-edge markers (shown when floating cards are collapsed or on <= 1359px)
    markers.update(
      found.map((f) => ({ id: f.thread.root.id, range: f.range, count: 1 + f.thread.replies.length })),
      activeId ? [activeId] : undefined,
    );

    const totalComments = raw.reduce((n, t) => n + 1 + t.replies.length, 0);
    btn?.setAttribute('aria-label', raw.length ? `查看 ${raw.length} 条批注（共 ${totalComments} 条评论）` : '划词批注');

    syncViews(forceRebuild);

    if (!fold && lost.some((t) => CJK.test(t.anchor.exact))) {
      void loadFold().then(() => !signal.aborted && relocate());
    }
    if (lost.length && article!.querySelector('.mermaid-diagram:not([data-rendered])')) {
      document.dispatchEvent(new CustomEvent('mermaid:render-all'));
    }
    if (modalSession && !modalSession.asideBody.querySelector('form')) {
      renderModalAnnotations();
    }
  }

  async function refresh(forceRebuild = false) {
    started = true;
    fetching = true;
    loading = true;
    error = undefined;
    if (!wide.matches && panel.isOpen && (forceRebuild || !panel.hasOpenForm())) renderPanel();
    try {
      [raw] = await Promise.all([fetchThreads(envId, path), styleReady]);
    } catch (e) {
      error = e instanceof TwikooError ? e.message : '批注加载失败';
      await styleReady;
    }
    if (signal.aborted) return;
    if (raw.length) {
      useFallbackFont(raw.flatMap((t) => [t.root, ...t.replies]).map((c) => c.nick + c.comment.replace(/<[^>]+>/g, '')).join(''));
    }
    fetching = false;
    loading = false;
    relocate(forceRebuild);
    if (!deepLinkDone && !error) followDeepLink();
  }

  function followDeepLink(hash = pendingHash || location.hash) {
    deepLinkDone = true;
    pendingHash = '';
    const { explicit, id } = parseAnnoHash(hash);
    const thread = id ? findThread(ordered, id) : undefined;
    if (!thread && !explicit) return;

    if (wide.matches) {
      if (railHidden) {
        railHidden = false;
        try {
          localStorage.setItem(RAIL_HIDDEN_KEY, '0');
        } catch {
          /* ignore */
        }
      }
      if (!thread) return syncViews(true);
      const r = ranges.get(thread.root.id);
      const revealed = reveal(r);
      if (draft && !rail.hasUnsavedInput()) clearDraft();
      activeId = thread.root.id;
      if (!rail.visible || !rail.el.querySelector(`.anno-thread[data-thread-id="${CSS.escape(thread.root.id)}"]`)) {
        syncViews(true, r);
      } else if (revealed) {
        rail.layout(true);
        markers.layout();
      }
      if (r) alignRangeToCard(r, null, false, innerHeight, 'instant');
      activate(thread.root.id, [], 'instant');
      const c = rail.el.querySelector<HTMLElement>(`[data-comment-id="${CSS.escape(id!)}"]`);
      if (c) {
        c.scrollIntoView({ block: r ? 'nearest' : 'center', behavior: 'instant' });
        flash(c);
      }
      return;
    }

    if (!thread || !id) {
      focusIds = undefined;
      renderPanel();
      panel.open();
      return;
    }
    openFocus([thread.root.id]);
    const r = ranges.get(thread.root.id);
    if (r && !phone.matches) {
      requestAnimationFrame(() => alignRangeToCard(r, panelCard(thread.root.id), false, sheetTop(), 'instant'));
    }
    panel.reveal(thread.root.id, id);
  }

  function jumpToHash(hash: string): boolean {
    const { explicit, id } = parseAnnoHash(hash);
    const thread = id ? findThread(ordered, id) : undefined;
    if (!thread && !explicit) return false;
    if (thread || (!loading && !id)) {
      followDeepLink(hash);
      return true;
    }
    pendingHash = hash;
    deepLinkDone = false;
    if (!fetching) void refresh(true);
    return true;
  }

  function hitAll(x: number, y: number): string[] {
    const hits: { id: string; len: number }[] = [];
    for (const [id, r] of ranges) {
      if (rangeHit(r, x, y)) hits.push({ id, len: r.toString().length });
    }
    hits.sort((a, b) => a.len - b.len);
    return hits.map((h) => h.id);
  }

  function openDraftSpan(span: TextSpan, focusEl?: HTMLElement) {
    if (span.end <= span.start) return;
    if (span.end - span.start > MAX_QUOTE) return toast(`一次最多选 ${MAX_QUOTE} 个字`, 'warning');
    getSelection()?.removeAllRanges();
    const r = spanToRange(index, span);
    draft = { anchor: createAnchor(index.text, span.start, span.end), range: r };
    useFallbackFont();
    paint('anno-draft', r ? [r] : []);
    activate(undefined);
    syncDiagramHighlights();

    if (focusEl) {
      const box = focusEl.getBoundingClientRect();
      if (box.top < visibleNavHeight() || box.bottom > innerHeight) {
        focusEl.scrollIntoView({ block: 'center', behavior: 'smooth' });
      }
    }

    if (wide.matches) {
      railHidden = false;
      syncViews(true, r ?? undefined);
      rail.draftTextarea()?.focus({ preventScroll: true });
      requestAnimationFrame(() => rail.ensureVisible('__draft'));
      return;
    }

    focusIds = undefined;
    renderPanel();
    panel.open('draft');
    if (r) requestAnimationFrame(() => alignRangeToCard(r, panel.el.querySelector<HTMLElement>('.anno-draft'), phone.matches, sheetTop()));
  }

  const trigger = createSelectionTrigger(
    article,
    (range) => {
      index = buildIndex(article);
      const span = trimSpan(index.text, {
        start: offsetOf(index, range.startContainer, range.startOffset),
        end: offsetOf(index, range.endContainer, range.endOffset),
      });
      openDraftSpan(span);
    },
    signal,
  );

  // Sync existing chart annotations into the fullscreen Mermaid modal as soon as it opens.
  document.addEventListener(
    'mermaid:modal-sync',
    async (e) => {
      const detail = (e as CustomEvent<ModalSession & { focusThreadId?: string }>).detail;
      if (!detail?.diagram || !article.contains(detail.diagram)) return;
      modalSession = detail;
      await styleReady;
      if (signal.aborted || modalSession !== detail) return;
      if (!started) await refresh();
      if (signal.aborted || modalSession !== detail) return;
      index = buildIndex(article);
      const items = threadsInDiagram(detail.diagram);
      if (detail.focusThreadId) {
        activate(detail.focusThreadId);
        detail.setAsideOpen(true);
        renderModalAnnotations(detail.focusThreadId);
        const hit = items.find((it) => it.thread.root.id === detail.focusThreadId);
        if (hit) {
          requestAnimationFrame(() => detail.zoomToSpan(hit.localStart, hit.localEnd, detail.focusThreadId));
        }
      } else {
        if (items.length) detail.setAsideOpen(true);
        renderModalAnnotations();
      }
    },
    { signal },
  );

  document.addEventListener(
    'mermaid:modal-select',
    (e) => {
      const id = (e as CustomEvent<{ id: string }>).detail?.id;
      if (!id || !modalSession) return;
      activate(id);
      renderModalAnnotations(id);
      const hit = threadsInDiagram(modalSession.diagram).find((it) => it.thread.root.id === id);
      if (hit) modalSession.zoomToSpan(hit.localStart, hit.localEnd, id);
    },
    { signal },
  );

  // Fullscreen Mermaid modal text selection → compose right inside the modal without leaving fullscreen,
  // while anchoring 1:1 onto the inline Mermaid SVG on the page.
  document.addEventListener(
    'mermaid:annotate',
    async (e) => {
      const detail = (
        e as CustomEvent<{
          diagram: HTMLElement;
          localStart: number;
          localEnd: number;
          host?: HTMLElement;
          onDone?: (published?: boolean) => void;
        }>
      ).detail;
      if (!detail?.diagram || !article.contains(detail.diagram)) return;
      const svg = detail.diagram.querySelector('svg');
      if (!svg) return;
      index = buildIndex(article);
      const svgIndex = buildIndex(svg);
      if (!svgIndex.nodes.length) return;
      const firstIdx = index.nodes.indexOf(svgIndex.nodes[0]);
      if (firstIdx < 0) return;
      const base = index.starts[firstIdx];
      const span = trimSpan(index.text, {
        start: base + Math.max(0, detail.localStart),
        end: base + Math.min(svgIndex.text.length, detail.localEnd),
      });
      if (span.end <= span.start) {
        detail.onDone?.(false);
        return;
      }
      if (span.end - span.start > MAX_QUOTE) {
        detail.onDone?.(false);
        return toast(`一次最多选 ${MAX_QUOTE} 个字`, 'warning');
      }

      if (!detail.host || !modalSession) {
        openDraftSpan(span, detail.diagram);
        return;
      }

      await styleReady;
      if (signal.aborted) return;
      const r = spanToRange(index, span);
      const anchor = createAnchor(index.text, span.start, span.end);
      draft = { anchor, range: r };
      modalDraftSpan = {
        localStart: span.start - base,
        localEnd: span.end - base,
        onDone: detail.onDone,
      };
      useFallbackFont();
      paint('anno-draft', r ? [r] : []);
      activate(undefined);
      syncDiagramHighlights();
      renderModalAnnotations();
    },
    { signal },
  );

  document.addEventListener(
    'mermaid:modal-draft-close',
    () => {
      modalDraftSpan = undefined;
      if (draft) clearDraft();
      renderModalAnnotations();
    },
    { signal },
  );

  document.addEventListener(
    'mermaid:modal-close',
    () => {
      modalSession = undefined;
      modalDraftSpan = undefined;
      if (draft) clearDraft();
    },
    { signal },
  );

  let pickedAt = 0;
  article.addEventListener(
    'click',
    (e) => {
      if (!getSelection()?.isCollapsed || (e.target as Element).closest('a, button, input, textarea, summary, label')) return;
      const ids = hitAll(e.clientX, e.clientY);
      if (!ids.length) return;
      e.stopPropagation();
      pickedAt = e.timeStamp;
      trigger.hide();
      if (wide.matches) {
        const cur = activeId ? ids.indexOf(activeId) : -1;
        const nextId = cur >= 0 && ids.length > 1 ? ids[(cur + 1) % ids.length] : ids[0];
        if (railHidden) {
          railHidden = false;
          try {
            localStorage.setItem(RAIL_HIDDEN_KEY, '0');
          } catch {
            /* ignore */
          }
          syncViews(true, ranges.get(nextId));
        }
        select(nextId, { related: ids.filter((id) => id !== nextId) });
      } else {
        openFocus(ids);
      }
    },
    { signal },
  );

  document.addEventListener(
    'click',
    (e) => {
      if (revealing || e.timeStamp === pickedAt) return;
      const inside = e.composedPath().some((n) => n instanceof Element && n.matches('.anno-rail, #anno-panel, .anno-trigger, .anno-markers, #rightside'));
      if (inside) return;
      if (wide.matches) {
        if (!activeId || draft || rail.hasUnsavedInput()) return;
        activate(undefined);
      } else if (panel.isOpen && !phone.matches && !panel.hasUnsavedInput()) {
        panel.close();
      }
    },
    { signal },
  );

  document.addEventListener(
    'keydown',
    (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (panel.isOpen) return panel.close();
      if (!wide.matches) return;
      if (draft) {
        clearDraft();
        syncViews(true);
      } else if (activeId) {
        activate(undefined);
      }
    },
    { signal },
  );

  // Intercept same-page annotation hash links (e.g. clicking the sidebar "最新评论" card
  // while already on this post) before Astro's ClientRouter eats the click via pushState
  // (which suppresses `hashchange`) and so re-clicking the current hash also refocuses it.
  document.addEventListener(
    'click',
    (e) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element).closest<HTMLAnchorElement>('a[href]');
      if (!a || (a.target && a.target !== '_self') || a.hasAttribute('download')) return;
      let url: URL;
      try {
        url = new URL(a.href, location.href);
      } catch {
        return;
      }
      if (url.origin !== location.origin || url.search !== location.search || !url.hash) return;
      if (normPath(url.pathname) !== normPath(location.pathname)) return;
      if (!jumpToHash(url.hash)) return;
      e.preventDefault();
      pickedAt = e.timeStamp;
      if (location.hash !== url.hash) history.replaceState(history.state, '', url.hash);
    },
    { capture: true, signal },
  );

  addEventListener(
    'hashchange',
    () => {
      jumpToHash(location.hash);
    },
    { signal },
  );

  wide.addEventListener(
    'change',
    () => {
      if (wide.matches && panel.isOpen) panel.close();
      syncViews(true);
    },
    { signal },
  );

  let frame = 0;
  article.addEventListener(
    'pointermove',
    (e) => {
      if (e.pointerType !== 'mouse' || frame || !ranges.size) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        article.classList.toggle('anno-hover', hitAll(e.clientX, e.clientY).length > 0);
      });
    },
    { signal },
  );

  let mutationTimer = 0;
  const observer = new MutationObserver(() => {
    clearTimeout(mutationTimer);
    mutationTimer = window.setTimeout(() => relocate(), 300);
  });
  observer.observe(article, { childList: true, subtree: true, characterData: true });

  const resize = new ResizeObserver(() => {
    rail.layout();
    markers.layout();
  });
  resize.observe(article);

  // Reflow rail & markers when visitors manually toggle <details> or switch .tabs
  // (two tab panels with equal height won't trigger ResizeObserver on `article`).
  article.addEventListener(
    'toggle',
    () => {
      rail.layout();
      markers.layout();
    },
    { capture: true, signal },
  );
  article.addEventListener(
    'click',
    (e) => {
      if ((e.target as Element).closest('[data-tabs] > .tab-list > [role="tab"], .expressive-code .code-fold, .expressive-code .code-expand')) {
        requestAnimationFrame(() => {
          rail.layout();
          markers.layout();
        });
      }
    },
    { signal },
  );

  document.addEventListener(
    'astro:before-swap',
    () => {
      ctrl.abort();
      observer.disconnect();
      resize.disconnect();
      clearTimeout(mutationTimer);
      cancelAnimationFrame(frame);
      clearAll();
      panel.destroy();
      rail.destroy();
      markers.destroy();
      document.documentElement.classList.remove('anno-open', 'anno-rail-on');
      delete article.dataset.annoInit;
    },
    { once: true },
  );

  const start = () => !signal.aborted && !started && void refresh();
  if (parseAnnoHash(pendingHash).explicit) start();
  else if ('requestIdleCallback' in window) requestIdleCallback(start, { timeout: 3000 });
  else setTimeout(start, 1200);
}
