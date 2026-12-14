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
        textColor: '#d4dce6',
        mainBkg: '#1b2d3a',
        nodeBorder: '#3586b8',
        clusterBkg: 'rgba(53, 134, 184, 0.08)',
        clusterBorder: 'rgba(131, 201, 238, 0.35)',
        edgeLabelBackground: '#182228',
        dropShadow: 'drop-shadow(0 1px 2px rgba(0, 0, 0, 0.35))',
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
        textColor: '#4c4948',
        mainBkg: '#e8f4fd',
        nodeBorder: '#49b1f5',
        clusterBkg: 'rgba(73, 177, 245, 0.06)',
        clusterBorder: 'rgba(73, 177, 245, 0.38)',
        edgeLabelBackground: '#f7f9fc',
        dropShadow: 'drop-shadow(0 1px 2px rgba(15, 23, 42, 0.12))',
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
    });
    const { svg } = await mermaid.render(`mermaid-${++seq}`, el.dataset.source);
    el.innerHTML = svg;
    el.dataset.rendered = theme;
    delete el.dataset.failed;
  } catch (e) {
    library = undefined; // a failed download can be retried
    console.warn('[mermaid]', e);
    el.textContent = el.dataset.source; // show the source rather than nothing
    el.dataset.failed = '';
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

let started = false;

export function initMermaid() {
  const diagrams = document.querySelectorAll(SELECTOR);
  if (diagrams.length) watch(diagrams);
  if (started) return;
  started = true;
  // Redraw on a theme switch; off-screen diagrams wait until they are near.
  new MutationObserver(() => {
    const drawn = [...document.querySelectorAll<HTMLElement>(`${SELECTOR}[data-rendered]`)];
    watch(drawn.filter((el) => el.dataset.rendered !== currentTheme()));
  }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
}
