/**
 * Mermaid diagrams (```mermaid, plugins/remark-mermaid.ts). The library is large,
 * so it loads only when a page has a diagram about to scroll into view. Diagrams
 * follow the site's theme, with the same pair of Mermaid themes as Butterfly.
 */
type Mermaid = (typeof import('mermaid'))['default'];

const SELECTOR = '.mermaid-diagram';
let library: Promise<Mermaid> | undefined;
let queue: Promise<void> = Promise.resolve(); // one at a time: initialize() is global
let seq = 0;
let visible: IntersectionObserver | undefined;

const currentTheme = () => (document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light');

const themeVariablesFor = (mode: 'light' | 'dark') =>
  mode === 'dark'
    ? {
        darkMode: true,
        background: 'transparent',
        primaryColor: '#1b2d3a',
        primaryTextColor: '#e2e8f0',
        primaryBorderColor: '#3586b8',
        secondaryColor: '#1e293b',
        secondaryTextColor: '#cbd5e1',
        secondaryBorderColor: '#475569',
        tertiaryColor: '#252130',
        tertiaryTextColor: '#e2e8f0',
        tertiaryBorderColor: '#c95d8a',
        lineColor: '#83c9ee',
        textColor: '#e2e8f0',
        mainBkg: '#1b2d3a',
        nodeBkg: '#1b2d3a',
        nodeBorder: '#3586b8',
        nodeTextColor: '#e2e8f0',
        titleColor: '#e2e8f0',
        clusterBkg: 'rgba(53, 134, 184, 0.1)',
        clusterBorder: 'rgba(131, 201, 238, 0.4)',
        edgeLabelBackground: '#182228',
        labelBackgroundColor: '#182228',
        labelColor: '#e2e8f0',
        altBackground: '#16202a',
        actorBkg: '#1b2d3a',
        actorBorder: '#3586b8',
        actorTextColor: '#e2e8f0',
        actorLineColor: '#64748b',
        signalColor: '#83c9ee',
        signalTextColor: '#e2e8f0',
        labelBoxBkgColor: '#1e293b',
        labelBoxBorderColor: '#475569',
        labelTextColor: '#e2e8f0',
        loopTextColor: '#cbd5e1',
        noteBkgColor: '#252130',
        noteBorderColor: '#c95d8a',
        noteTextColor: '#e2e8f0',
        activationBkgColor: '#233b4d',
        activationBorderColor: '#83c9ee',
        sequenceNumberColor: '#0f172a',
        classText: '#e2e8f0',
        attributeBackgroundColorOdd: '#1b2d3a',
        attributeBackgroundColorEven: '#16202a',
        cScale0: '#1b2d3a',
        cScale1: '#1e293b',
        cScale2: '#252130',
        cScale3: '#193230',
        pie1: '#3586b8',
        pie2: '#10b99a',
        pie3: '#c95d8a',
        pie4: '#f59e0b',
        pieTitleTextColor: '#e2e8f0',
        pieSectionTextColor: '#f8fafc',
        pieLegendTextColor: '#cbd5e1',
      }
    : {
        darkMode: false,
        background: 'transparent',
        primaryColor: '#e8f4fd',
        primaryTextColor: '#1f2d3d',
        primaryBorderColor: '#49b1f5',
        secondaryColor: '#eef8f6',
        secondaryTextColor: '#1f2d3d',
        secondaryBorderColor: '#0ec0ef',
        tertiaryColor: '#fdf0f5',
        tertiaryTextColor: '#1f2d3d',
        tertiaryBorderColor: '#ff7eb3',
        lineColor: '#4c4948',
        textColor: '#1f2d3d',
        mainBkg: '#e8f4fd',
        nodeBkg: '#e8f4fd',
        nodeBorder: '#49b1f5',
        nodeTextColor: '#1f2d3d',
        titleColor: '#1f2d3d',
        clusterBkg: 'rgba(73, 177, 245, 0.08)',
        clusterBorder: 'rgba(73, 177, 245, 0.42)',
        edgeLabelBackground: '#f7f9fc',
        labelBackgroundColor: '#f7f9fc',
        labelColor: '#1f2d3d',
        altBackground: '#f1f5f9',
        actorBkg: '#e8f4fd',
        actorBorder: '#49b1f5',
        actorTextColor: '#1f2d3d',
        actorLineColor: '#94a3b8',
        signalColor: '#334155',
        signalTextColor: '#1f2d3d',
        labelBoxBkgColor: '#eef8f6',
        labelBoxBorderColor: '#0ec0ef',
        labelTextColor: '#1f2d3d',
        loopTextColor: '#334155',
        noteBkgColor: '#fdf0f5',
        noteBorderColor: '#ff7eb3',
        noteTextColor: '#1f2d3d',
        activationBkgColor: '#dbeafe',
        activationBorderColor: '#49b1f5',
        sequenceNumberColor: '#ffffff',
        classText: '#1f2d3d',
        attributeBackgroundColorOdd: '#f8fafc',
        attributeBackgroundColorEven: '#eef4f8',
        cScale0: '#e8f4fd',
        cScale1: '#eef8f6',
        cScale2: '#fdf0f5',
        cScale3: '#fef9e7',
        pie1: '#49b1f5',
        pie2: '#10b99a',
        pie3: '#ff7eb3',
        pie4: '#f59e0b',
        pieTitleTextColor: '#1f2d3d',
        pieSectionTextColor: '#1f2d3d',
        pieLegendTextColor: '#4c4948',
      };

async function draw(el: HTMLElement) {
  const theme = currentTheme();
  if (!el.isConnected || el.dataset.rendered === theme) return;
  el.dataset.source ??= el.textContent ?? '';
  try {
    library ??= import('mermaid').then((m) => m.default);
    const mermaid = await library;
    await document.fonts.ready; // labels are measured in the site's font
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      suppressErrorRendering: true,
      theme: 'base',
      fontFamily: getComputedStyle(el).fontFamily,
      // Mermaid 12 defaults to ELK, a ~1.5 MB download for every page with a diagram.
      // Dagre is the layout Mermaid ≤ 11 and Butterfly draw with; a diagram can still
      // opt into ELK in its own frontmatter (`config: { layout: elk }`), loaded on demand.
      layout: 'dagre',
      themeVariables: themeVariablesFor(theme),
      flowchart: { htmlLabels: true, useMaxWidth: false, padding: 14 },
      sequence: { useMaxWidth: false, actorMargin: 42, messageMargin: 34, boxMargin: 10 },
      state: { useMaxWidth: false },
      class: { useMaxWidth: false },
      er: { useMaxWidth: false },
      gantt: { useMaxWidth: false },
      journey: { useMaxWidth: false },
      timeline: { useMaxWidth: false },
      mindmap: { useMaxWidth: false },
    });
    const { svg } = await mermaid.render(`mermaid-${++seq}`, el.dataset.source);
    el.innerHTML = svg;
    const svgEl = el.querySelector<SVGSVGElement>('svg');
    if (svgEl) {
      const vb = svgEl.viewBox?.baseVal;
      const naturalW = vb?.width || parseFloat(svgEl.getAttribute('width') || '0');
      // Show the whole diagram in the article. Open the tapped region for detail.
      const viewport = document.createElement('div');
      viewport.className = 'mermaid-viewport';
      svgEl.replaceWith(viewport);
      viewport.append(svgEl);
      if (naturalW > 0) {
        svgEl.style.width = `${naturalW}px`;
        svgEl.style.maxWidth = '100%';
      }
      svgEl.style.height = 'auto';
    }
    const zoomBtn = document.createElement('button');
    zoomBtn.type = 'button';
    zoomBtn.className = 'mermaid-zoom-btn';
    zoomBtn.setAttribute('aria-label', '全屏查看图表');
    zoomBtn.title = '全屏查看 / 缩放';
    zoomBtn.innerHTML =
      '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/></svg><span>查看大图</span>';
    zoomBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      openMermaidModal(el);
    });
    el.append(zoomBtn);
    el.dataset.rendered = theme;
    delete el.dataset.failed;
  } catch (e) {
    library = undefined; // a failed download can be retried
    console.warn('[mermaid]', e);
    el.textContent = el.dataset.source; // show the source rather than nothing
    el.dataset.failed = '';
  }
}

let modal: HTMLDialogElement | undefined;
let modalStage: HTMLDivElement | undefined;
let modalSvg: SVGSVGElement | undefined;
let modalAside: HTMLElement | undefined;
let modalAsideBody: HTMLDivElement | undefined;
let modalAsideToggle: HTMLButtonElement | undefined;
let modalLabel: HTMLSpanElement | undefined;
let modalHint: HTMLSpanElement | undefined;
let modalAnnoBtn: HTMLButtonElement | undefined;
let activeSourceDiagram: HTMLElement | undefined;
let modalRange: Range | undefined;
let animFrame = 0;

interface ViewBox {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface ModalMark {
  id: string;
  localStart: number;
  localEnd: number;
  active?: boolean;
  draft?: boolean;
}
interface DrawnMark {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
}
let drawnMarks: DrawnMark[] = [];
let baseVB: ViewBox = { x: 0, y: 0, w: 1000, h: 600 };
let fitVB: ViewBox = { x: 0, y: 0, w: 1000, h: 600 };
let curVB: ViewBox = { x: 0, y: 0, w: 1000, h: 600 };

/** True only when the pointer hit empty canvas backdrop (not a diagram node, box, label, or text). */
function isModalBlankSpace(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (target === modalStage || target === modalSvg) return true;
  if (target.tagName.toLowerCase() === 'svg') return true;
  if (target.matches('.cluster > rect, .cluster > polygon')) return true;
  return false;
}
const MODAL_TEXT_SKIP = 'script, style, template, noscript, button, .gutter, .katex-mathml, .expressive-code figcaption, .headerlink, .bubble-item, .mermaid-zoom-btn';

/** Walk text nodes inside a Mermaid SVG identically to annotations/text-index.ts so offsets map 1:1. */
function indexSvgText(root: Element) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (n.parentElement?.closest(MODAL_TEXT_SKIP) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  const nodes: Text[] = [];
  const starts: number[] = [];
  let text = '';
  for (let n = walker.nextNode() as Text | null; n; n = walker.nextNode() as Text | null) {
    nodes.push(n);
    starts.push(text.length);
    text += n.data;
  }
  return { text, nodes, starts };
}

function svgOffsetOf(idx: { text: string; nodes: Text[]; starts: number[] }, container: Node, offset: number): number {
  if (container.nodeType === Node.TEXT_NODE) {
    const i = idx.nodes.indexOf(container as Text);
    if (i !== -1) return idx.starts[i] + Math.min(offset, (container as Text).length);
  }
  const point = document.createRange();
  point.setStart(container, offset);
  let lo = 0;
  let hi = idx.nodes.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (point.comparePoint(idx.nodes[mid], 0) < 0) lo = mid + 1;
    else hi = mid;
  }
  return lo < idx.nodes.length ? idx.starts[lo] : idx.text.length;
}

function svgSpanToRange(idx: { text: string; nodes: Text[]; starts: number[] }, start: number, end: number): Range | null {
  if (!idx.nodes.length || end <= start) return null;
  const nodeAt = (offset: number) => {
    let lo = 0;
    let hi = idx.starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (idx.starts[mid] <= offset) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  };
  const a = nodeAt(start);
  const b = nodeAt(end - 1);
  const range = document.createRange();
  range.setStart(idx.nodes[a], Math.max(0, start - idx.starts[a]));
  range.setEnd(idx.nodes[b], Math.min(idx.nodes[b].length, end - idx.starts[b]));
  return range;
}

/** Convert a Range inside `modalSvg` into SVG user-coordinate boxes via inverse ScreenCTM. */
function rangeToSvgBoxes(svg: SVGSVGElement, range: Range): Array<{ x: number; y: number; w: number; h: number }> {
  const ctm = svg.getScreenCTM();
  if (!ctm) return [];
  const inv = ctm.inverse();
  const out: Array<{ x: number; y: number; w: number; h: number }> = [];
  for (const r of range.getClientRects()) {
    if (r.width <= 0 || r.height <= 0) continue;
    const p1 = new DOMPoint(r.left, r.top).matrixTransform(inv);
    const p2 = new DOMPoint(r.right, r.bottom).matrixTransform(inv);
    const x = Math.min(p1.x, p2.x);
    const y = Math.min(p1.y, p2.y);
    const w = Math.abs(p2.x - p1.x);
    const h = Math.abs(p2.y - p1.y);
    if (w > 0 && h > 0) out.push({ x, y, w, h });
  }
  return out;
}

function renderModalMarks(marks: ModalMark[]) {
  if (!modalSvg) return;
  modalSvg.querySelector('g.mermaid-anno-marks')?.remove();
  drawnMarks = [];
  if (!marks.length) return;
  const idx = indexSvgText(modalSvg);
  const group = document.createElementNS('http://www.w3.org/2000/svg', 'g');
  group.setAttribute('class', 'mermaid-anno-marks');
  const padX = 1.5;
  const padY = 1;
  for (const m of marks) {
    const r = svgSpanToRange(idx, m.localStart, m.localEnd);
    if (!r) continue;
    for (const b of rangeToSvgBoxes(modalSvg, r)) {
      const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      const x = b.x - padX;
      const y = b.y - padY;
      const w = b.w + padX * 2;
      const h = b.h + padY * 2;
      rect.setAttribute('x', x.toFixed(2));
      rect.setAttribute('y', y.toFixed(2));
      rect.setAttribute('width', w.toFixed(2));
      rect.setAttribute('height', h.toFixed(2));
      rect.setAttribute('rx', '3');
      rect.setAttribute('class', 'mermaid-anno-mark');
      rect.dataset.annoId = m.id;
      if (m.active) rect.dataset.active = 'true';
      if (m.draft) rect.dataset.draft = 'true';
      group.append(rect);
      if (!m.draft) drawnMarks.push({ id: m.id, x, y, w, h });
    }
  }
  modalSvg.append(group);
}

function animateViewBox(target: ViewBox, duration = 220, onDone?: () => void) {
  cancelAnimationFrame(animFrame);
  const from = { ...curVB };
  const start = performance.now();
  const step = (now: number) => {
    const t = Math.min(1, (now - start) / duration);
    const e = 1 - Math.pow(1 - t, 3);
    curVB = {
      x: from.x + (target.x - from.x) * e,
      y: from.y + (target.y - from.y) * e,
      w: from.w + (target.w - from.w) * e,
      h: from.h + (target.h - from.h) * e,
    };
    applyModalViewBox();
    if (t < 1) {
      animFrame = requestAnimationFrame(step);
    } else {
      onDone?.();
    }
  };
  animFrame = requestAnimationFrame(step);
}

function flashModalMark(flashId: string) {
  if (!modalSvg) return;
  modalSvg.querySelectorAll<SVGRectElement>(`.mermaid-anno-mark[data-anno-id="${CSS.escape(flashId)}"]`).forEach((el) => {
    el.classList.remove('is-flash');
    void el.getBoundingClientRect();
    el.classList.add('is-flash');
  });
}

function zoomModalToSpan(localStart: number, localEnd: number, flashId?: string) {
  if (!modalSvg || !modalStage) return;
  const idx = indexSvgText(modalSvg);
  const r = svgSpanToRange(idx, localStart, localEnd);
  if (!r) return;
  const boxes = rangeToSvgBoxes(modalSvg, r);
  if (!boxes.length) return;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const b of boxes) {
    minX = Math.min(minX, b.x);
    minY = Math.min(minY, b.y);
    maxX = Math.max(maxX, b.x + b.w);
    maxY = Math.max(maxY, b.y + b.h);
  }
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const bw = Math.max(maxX - minX, 80);
  const bh = Math.max(maxY - minY, 28);
  fitVB = computeFitViewBox();
  const desiredZoom = Math.min(2.6, Math.max(1.5, Math.min((fitVB.w * 0.42) / bw, (fitVB.h * 0.36) / bh)));
  const w = fitVB.w / desiredZoom;
  const h = fitVB.h / desiredZoom;
  animateViewBox({ x: cx - w / 2, y: cy - h / 2, w, h }, 220, flashId ? () => flashModalMark(flashId) : undefined);
}

function hideModalAnnoBtn() {
  if (modalAnnoBtn) modalAnnoBtn.hidden = true;
  modalRange = undefined;
}

function updateModalAnnoBtn() {
  if (!modal?.open || !modalSvg || !modalAnnoBtn) return hideModalAnnoBtn();
  if (!document.querySelector('#article-container[data-anno-path]')) return hideModalAnnoBtn();
  const sel = getSelection();
  if (!sel || sel.isCollapsed || !sel.rangeCount) return hideModalAnnoBtn();
  const r = sel.getRangeAt(0);
  if (!modalSvg.contains(r.commonAncestorContainer) || !r.toString().trim()) return hideModalAnnoBtn();
  const rects = r.getClientRects();
  if (!rects.length) return hideModalAnnoBtn();
  modalRange = r.cloneRange();
  const last = rects[rects.length - 1];
  const dialogRect = modal.getBoundingClientRect();
  modalAnnoBtn.hidden = false;
  const w = modalAnnoBtn.offsetWidth || 68;
  const h = modalAnnoBtn.offsetHeight || 30;
  const left = Math.max(10, Math.min(last.right - dialogRect.left - w / 2, dialogRect.width - w - 10));
  const below = last.bottom - dialogRect.top + 8;
  const above = rects[0].top - dialogRect.top - h - 8;
  const top = below + h < dialogRect.height - 10 ? below : Math.max(54, above);
  modalAnnoBtn.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
}

function currentZoom() {
  return curVB.w > 0 ? fitVB.w / curVB.w : 1;
}

function applyModalViewBox() {
  if (!modalSvg || !modalLabel) return;
  modalSvg.setAttribute(
    'viewBox',
    `${curVB.x.toFixed(2)} ${curVB.y.toFixed(2)} ${curVB.w.toFixed(2)} ${curVB.h.toFixed(2)}`,
  );
  modalLabel.textContent = `${Math.round(currentZoom() * 100)}%`;
  if (modalRange) updateModalAnnoBtn();
}

/** Compute a centered 100% fit viewBox matching the current stage aspect ratio with breathing room. */
function computeFitViewBox(): ViewBox {
  const rect = modalStage?.getBoundingClientRect();
  const stageW = rect?.width || 1000;
  const stageH = rect?.height || 600;
  const stageAspect = stageW / Math.max(1, stageH);
  const pad = 1.08;
  const diagW = baseVB.w * pad;
  const diagH = baseVB.h * pad;
  const diagAspect = diagW / Math.max(1, diagH);
  let w = diagW;
  let h = diagH;
  if (stageAspect > diagAspect) {
    w = diagH * stageAspect;
  } else {
    h = diagW / stageAspect;
  }
  return {
    x: baseVB.x + (baseVB.w - w) / 2,
    y: baseVB.y + (baseVB.h - h) / 2,
    w,
    h,
  };
}

function clampZoom(zoom: number) {
  return Math.max(0.5, Math.min(5, zoom));
}

/** Zoom around a viewport point (defaults to stage center) by modifying SVG viewBox so vectors stay razor-sharp. */
function zoomModalTo(nextZoom: number, clientX?: number, clientY?: number) {
  if (!modalStage || !modalSvg) return;
  const clamped = clampZoom(nextZoom);
  const newW = fitVB.w / clamped;
  const newH = fitVB.h / clamped;
  const rect = modalStage.getBoundingClientRect();
  const rx = clientX !== undefined && rect.width > 0 ? (clientX - rect.left) / rect.width : 0.5;
  const ry = clientY !== undefined && rect.height > 0 ? (clientY - rect.top) / rect.height : 0.5;
  const anchorX = curVB.x + rx * curVB.w;
  const anchorY = curVB.y + ry * curVB.h;
  curVB = {
    x: anchorX - rx * newW,
    y: anchorY - ry * newH,
    w: newW,
    h: newH,
  };
  applyModalViewBox();
}

// Reveal the chosen detail at a readable scale without losing the selected point off-screen.
function inspectPoint(point: DOMPoint) {
  if (!modalStage) return;
  const zoom = clampZoom(Math.max(2, fitVB.w / modalStage.clientWidth));
  const w = fitVB.w / zoom;
  const h = fitVB.h / zoom;
  const origin = (value: number, start: number, size: number, span: number) =>
    span >= size ? start + (size - span) / 2 : Math.max(start, Math.min(value - span / 2, start + size - span));
  curVB = { x: origin(point.x, baseVB.x, baseVB.w, w), y: origin(point.y, baseVB.y, baseVB.h, h), w, h };
  applyModalViewBox();
}

function resetModalView() {
  cancelAnimationFrame(animFrame);
  fitVB = computeFitViewBox();
  curVB = { ...fitVB };
  applyModalViewBox();
}

function setModalAsideOpen(open: boolean, notify = false) {
  if (!modalAside) return;
  const wasOpen = !modalAside.hidden;
  modalAside.hidden = !open;
  modalAsideToggle?.setAttribute('aria-expanded', String(open));
  if (!open && notify && wasOpen) {
    document.dispatchEvent(new CustomEvent('mermaid:modal-draft-close'));
  }
}

function setModalAnnoCount(count: number) {
  if (!modalAsideToggle) return;
  const hasAnnotations = Boolean(document.querySelector('#article-container[data-anno-path]'));
  modalAsideToggle.hidden = !hasAnnotations;
  modalAsideToggle.textContent = count > 0 ? `批注 (${count})` : '批注';
}

function closeModalAside(notify = true) {
  setModalAsideOpen(false, notify);
}

function flashModalHint(message: string) {
  if (!modalHint) return;
  const prev = modalHint.dataset.base ?? modalHint.textContent ?? '';
  modalHint.dataset.base = prev;
  modalHint.textContent = message;
  modalHint.classList.add('is-flash');
  window.setTimeout(() => {
    if (!modalHint) return;
    modalHint.classList.remove('is-flash');
    if (modalHint.textContent === message) modalHint.textContent = prev;
  }, 2600);
}

/** Rebase on each finger change so a pinch can continue as a drag without jumping. */
function bindDiagramGestures(stage: HTMLElement, dialog: HTMLDialogElement) {
  const pointers = new Map<number, PointerEvent>();
  const measure = () => {
    const [a, b = a] = pointers.values();
    return {
      x: (a.clientX + b.clientX) / 2,
      y: (a.clientY + b.clientY) / 2,
      distance: Math.max(1, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)),
      view: curVB,
    };
  };
  let start: ReturnType<typeof measure> | undefined;
  let moved = false;
  const rebase = () => {
    start = pointers.size ? measure() : undefined;
    if (!start) stage.classList.remove('is-dragging');
  };
  stage.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || pointers.size >= 2) return;
    if (!pointers.size) moved = false;
    // Mouse drags on labels select text. Touch can begin anywhere on the chart.
    if (e.pointerType !== 'touch' && !isModalBlankSpace(e.target)) return;
    if (pointers.size && (e.pointerType !== 'touch' || pointers.values().next().value?.pointerType !== 'touch')) return;
    cancelAnimationFrame(animFrame);
    pointers.set(e.pointerId, e);
    stage.setPointerCapture(e.pointerId);
    rebase();
    if (pointers.size === 2) moved = true;
  });
  stage.addEventListener('pointermove', (e) => {
    if (!start || !pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, e);
    const point = measure();
    if (!moved) {
      // Leave taps and long-press text selection to the browser.
      if (Math.hypot(point.x - start.x, point.y - start.y) < 5) return;
      if (e.pointerType === 'touch' && !getSelection()?.isCollapsed) return;
      moved = true;
    }
    const rect = stage.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    if (!stage.classList.contains('is-dragging')) {
      hideModalAnnoBtn();
      stage.classList.add('is-dragging');
    }
    const view = start.view;
    const zoom = clampZoom((fitVB.w / view.w) * (point.distance / start.distance));
    const w = fitVB.w / zoom;
    const h = fitVB.h / zoom;
    // Keep the SVG point under the original midpoint under the moving midpoint.
    curVB = {
      x: view.x + ((start.x - rect.left) * view.w - (point.x - rect.left) * w) / rect.width,
      y: view.y + ((start.y - rect.top) * view.h - (point.y - rect.top) * h) / rect.height,
      w, h,
    };
    applyModalViewBox();
  });
  const finish = (e: PointerEvent) => {
    if (pointers.delete(e.pointerId)) rebase();
    if (!moved && e.type === 'pointerup') window.setTimeout(updateModalAnnoBtn, 0);
  };
  stage.addEventListener('pointerup', finish);
  stage.addEventListener('pointercancel', finish);
  stage.addEventListener('lostpointercapture', (e) => {
    if (e.target === stage) finish(e);
  });
  stage.addEventListener('click', (e) => {
    if (!moved) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  }, true);
  dialog.addEventListener('close', () => {
    pointers.clear();
    rebase();
  });
  return rebase;
}

function ensureModal() {
  if (modal?.isConnected) return modal;
  const dialog = document.createElement('dialog');
  dialog.className = 'mermaid-modal';
  dialog.setAttribute('aria-label', '图表全屏预览');
  dialog.innerHTML = `
    <div class="mermaid-modal-bar">
      <span class="mermaid-modal-hint" role="status"></span>
      <button type="button" class="mermaid-modal-anno-toggle" aria-expanded="false" aria-controls="diagram-comments" title="显示或隐藏图表批注" hidden>批注</button>
      <button type="button" data-zoom="close" aria-label="关闭" title="关闭 (Esc)" autofocus>×</button>
    </div>
    <div class="mermaid-modal-body">
      <div class="mermaid-modal-canvas">
        <div class="mermaid-modal-stage"></div>
        <div class="mermaid-modal-actions" role="group" aria-label="图表缩放">
          <button type="button" data-zoom="out" aria-label="缩小">
            <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true">
              <path d="M3 9h12"/>
            </svg>
          </button>
          <span class="mermaid-modal-scale">100%</span>
          <button type="button" data-zoom="in" aria-label="放大">
            <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true">
              <path d="M3 9h12M9 3v12"/>
            </svg>
          </button>
          <button type="button" data-zoom="reset" aria-label="重置视图" title="适应窗口">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5"/>
              <rect x="7" y="8" width="10" height="8" rx="1"/>
            </svg>
            <span>适应窗口</span>
          </button>
        </div>
      </div>
      <aside id="diagram-comments" class="mermaid-modal-aside" aria-label="图表批注" hidden>
        <div class="mermaid-modal-aside-head">
          <span>图表批注</span>
          <button type="button" class="mermaid-modal-aside-close" aria-label="收起批注面板" title="收起批注">×</button>
        </div>
        <div class="mermaid-modal-aside-body"></div>
      </aside>
    </div>
    <button type="button" class="mermaid-modal-anno-btn" title="批注选中的图表文字" hidden>
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>
      <span>批注</span>
    </button>
  `;
  modalStage = dialog.querySelector<HTMLDivElement>('.mermaid-modal-stage')!;
  modalAside = dialog.querySelector<HTMLElement>('.mermaid-modal-aside')!;
  modalAsideBody = dialog.querySelector<HTMLDivElement>('.mermaid-modal-aside-body')!;
  modalAsideToggle = dialog.querySelector<HTMLButtonElement>('.mermaid-modal-anno-toggle')!;
  modalLabel = dialog.querySelector<HTMLSpanElement>('.mermaid-modal-scale')!;
  modalHint = dialog.querySelector<HTMLSpanElement>('.mermaid-modal-hint')!;
  modalAnnoBtn = dialog.querySelector<HTMLButtonElement>('.mermaid-modal-anno-btn')!;

  modalAsideToggle.addEventListener('click', () => {
    const next = Boolean(modalAside?.hidden);
    setModalAsideOpen(next, !next);
  });

  dialog.querySelector<HTMLButtonElement>('.mermaid-modal-aside-close')?.addEventListener('click', () => {
    closeModalAside(true);
  });

  modalAnnoBtn.addEventListener('pointerdown', (e) => e.preventDefault());
  modalAnnoBtn.addEventListener('click', () => {
    if (!modalRange || !activeSourceDiagram || !modalSvg || !modalAside || !modalAsideBody) return;
    const idx = indexSvgText(modalSvg);
    const localStart = svgOffsetOf(idx, modalRange.startContainer, modalRange.startOffset);
    const localEnd = svgOffsetOf(idx, modalRange.endContainer, modalRange.endOffset);
    const targetDiagram = activeSourceDiagram;
    getSelection()?.removeAllRanges();
    hideModalAnnoBtn();
    if (localEnd > localStart) {
      setModalAsideOpen(true);
      document.dispatchEvent(
        new CustomEvent('mermaid:annotate', {
          detail: {
            diagram: targetDiagram,
            localStart,
            localEnd,
            host: modalAsideBody,
            onDone: (published?: boolean) => {
              if (published) flashModalHint('批注已发布，关闭全屏后可在图表右侧查看');
            },
          },
        }),
      );
    }
  });

  dialog.addEventListener('cancel', (e) => {
    // First Esc closes the in-modal annotation drawer so the user stays in fullscreen view.
    if (modalAside && !modalAside.hidden) {
      e.preventDefault();
      closeModalAside(true);
    }
  });

  dialog.addEventListener('close', () => {
    cancelAnimationFrame(animFrame);
    hideModalAnnoBtn();
    closeModalAside(false);
    document.dispatchEvent(new CustomEvent('mermaid:modal-close'));
  });

  dialog.addEventListener('click', (e) => {
    const target = e.target as Element | null;
    if (target === dialog) {
      dialog.close();
      return;
    }
    const btn = target?.closest<HTMLButtonElement>('[data-zoom]');
    if (!btn) return;
    switch (btn.dataset.zoom) {
      case 'in': zoomModalTo(currentZoom() * 1.25); break;
      case 'out': zoomModalTo(currentZoom() / 1.25); break;
      case 'reset': resetModalView(); break;
      case 'close': dialog.close(); break;
    }
  });

  modalStage.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
      zoomModalTo(currentZoom() * factor, e.clientX, e.clientY);
    },
    { passive: false },
  );

  // A second click on empty SVG space can select an unrelated nearby label.
  modalStage.addEventListener('mousedown', (e) => {
    if (e.detail > 1 && isModalBlankSpace(e.target)) e.preventDefault();
  });
  modalStage.addEventListener('dblclick', (e) => {
    const ctm = modalSvg?.getScreenCTM();
    if (!ctm || !getSelection()?.isCollapsed) return;
    if (currentZoom() > 1.01) resetModalView();
    else inspectPoint(new DOMPoint(e.clientX, e.clientY).matrixTransform(ctm.inverse()));
  });

  const rebaseGesture = bindDiagramGestures(modalStage, dialog);

  modalStage.addEventListener('click', (e) => {
    if (!modalSvg || !drawnMarks.length || !getSelection()?.isCollapsed) return;
    const ctm = modalSvg.getScreenCTM();
    if (!ctm) return;
    const pt = new DOMPoint(e.clientX, e.clientY).matrixTransform(ctm.inverse());
    const hit = drawnMarks.find((m) => pt.x >= m.x && pt.x <= m.x + m.w && pt.y >= m.y && pt.y <= m.y + m.h);
    if (!hit) return;
    setModalAsideOpen(true);
    document.dispatchEvent(new CustomEvent('mermaid:modal-select', { detail: { id: hit.id } }));
  });

  document.addEventListener('selectionchange', () => {
    if (dialog.open) window.setTimeout(updateModalAnnoBtn, 60);
  });

  // Keep aspect ratio matched cleanly if the modal window or sidebar resizes.
  new ResizeObserver(() => {
    if (!dialog.open || !modalSvg) return;
    const z = currentZoom();
    const cx = curVB.x + curVB.w / 2;
    const cy = curVB.y + curVB.h / 2;
    fitVB = computeFitViewBox();
    curVB = { x: cx - fitVB.w / z / 2, y: cy - fitVB.h / z / 2, w: fitVB.w / z, h: fitVB.h / z };
    applyModalViewBox();
    rebaseGesture();
  }).observe(modalStage);

  document.body.append(dialog);
  modal = dialog;
  return dialog;
}

function openMermaidModal(sourceEl: HTMLElement, opts?: { focusThreadId?: string; point?: DOMPoint }) {
  const svg = sourceEl.querySelector<SVGSVGElement>('svg');
  if (!svg) return;
  const dialog = ensureModal();
  activeSourceDiagram = sourceEl;
  const hasAnnotations = Boolean(document.querySelector('#article-container[data-anno-path]'));
  if (modalHint) {
    const base = matchMedia('(pointer: coarse), (max-width: 560px)').matches
      ? '双击放大 · 双指缩放'
      : '双击放大或还原 · 拖动空白处平移';
    modalHint.dataset.base = base;
    modalHint.textContent = base;
    modalHint.classList.remove('is-flash');
  }
  setModalAnnoCount(0);
  closeModalAside(false);

  const clone = svg.cloneNode(true) as SVGSVGElement;
  const vb = svg.viewBox?.baseVal;
  const w = vb?.width || parseFloat(svg.getAttribute('width') || '1000') || 1000;
  const h = vb?.height || parseFloat(svg.getAttribute('height') || '600') || 600;
  baseVB = { x: vb?.x || 0, y: vb?.y || 0, w, h };

  clone.removeAttribute('style');
  clone.setAttribute('width', '100%');
  clone.setAttribute('height', '100%');
  clone.setAttribute('preserveAspectRatio', 'xMidYMid meet');
  modalSvg = clone;
  drawnMarks = [];
  modalStage!.replaceChildren(clone);
  hideModalAnnoBtn();
  if (!dialog.open) dialog.showModal();
  resetModalView();
  if (opts?.point && fitVB.w > modalStage!.clientWidth * 1.4) inspectPoint(opts.point);

  if (hasAnnotations && modalAsideBody) {
    document.dispatchEvent(
      new CustomEvent('mermaid:modal-sync', {
        detail: {
          diagram: sourceEl,
          focusThreadId: opts?.focusThreadId,
          asideBody: modalAsideBody,
          setAsideOpen: (open: boolean) => setModalAsideOpen(open, false),
          setCount: setModalAnnoCount,
          renderMarks: renderModalMarks,
          zoomToSpan: zoomModalToSpan,
          flashHint: flashModalHint,
        },
      }),
    );
  }
}

function watch(els: Iterable<Element>) {
  visible ??= new IntersectionObserver(
    (entries) => {
      for (const { isIntersecting, target } of entries) {
        if (!isIntersecting) continue;
        visible!.unobserve(target);
        queue = queue.then(() => draw(target as HTMLElement));
      }
    },
    { rootMargin: '600px 0px' },
  );
  for (const el of els) visible.observe(el);
}

function renderRemaining() {
  document.querySelectorAll<HTMLElement>(`${SELECTOR}:not([data-rendered])`).forEach((el) => {
    visible?.unobserve(el);
    queue = queue.then(() => draw(el));
  });
}

let started = false;

export function initMermaid() {
  const diagrams = document.querySelectorAll(SELECTOR);
  if (diagrams.length) {
    watch(diagrams);
    // Warm off-screen diagrams once the browser is idle so scrolling never hits pop-in or height jumps.
    if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(() => renderRemaining(), { timeout: 1200 });
    else globalThis.setTimeout(renderRemaining, 400);
  }
  if (started) return;
  started = true;
  document.addEventListener('click', (e) => {
    if (e.defaultPrevented || !(e.target instanceof Element)) return;
    if (getSelection()?.toString().trim()) return;
    const diagram = e.target.closest<HTMLElement>(`${SELECTOR}[data-rendered]`);
    if (!diagram || e.target.closest('button, a')) return;
    const ctm = diagram.querySelector<SVGSVGElement>('.mermaid-viewport > svg')?.getScreenCTM();
    const point = ctm && e.target.closest('.mermaid-viewport')
      ? new DOMPoint(e.clientX, e.clientY).matrixTransform(ctm.inverse())
      : undefined;
    openMermaidModal(diagram, { point });
  });
  document.addEventListener('mermaid:open-modal', (e) => {
    const detail = (e as CustomEvent<{ diagram: HTMLElement; focusThreadId?: string }>).detail;
    if (detail?.diagram) openMermaidModal(detail.diagram, { focusThreadId: detail.focusThreadId });
  });
  document.addEventListener('mermaid:render-all', renderRemaining);
  // Redraw on a theme switch; off-screen diagrams wait until they are near.
  new MutationObserver(() => {
    const drawn = [...document.querySelectorAll<HTMLElement>(`${SELECTOR}[data-rendered]`)];
    watch(drawn.filter((el) => el.dataset.rendered !== currentTheme()));
  }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
}
