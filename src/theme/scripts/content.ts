import photoswipeCss from 'photoswipe/style.css?url';
import { loadStyle } from './load-style';
import { toast } from './store';
import { initCodeBlocks } from './code';

/** Copy: append source attribution for long selections (Butterfly copy.copyright). */
function initCopyright() {
  document.addEventListener('copy', (e) => {
    const sel = document.getSelection()?.toString() ?? '';
    const article = document.querySelector('#article-container');
    if (!article || sel.length < 60 || !(e.target instanceof Node) || !article.contains(e.target)) return;
    if ((e.target as Element).closest?.('.expressive-code')) return;
    const author = document.querySelector('meta[name=author]')?.getAttribute('content') ?? '';
    e.clipboardData?.setData('text/plain', `${sel}\n\n作者: ${author}\n链接: ${location.href}\n来源: ${location.host}\n著作权归作者所有。商业转载请联系作者获得授权，非商业转载请注明出处。`);
    e.preventDefault();
    toast('复制成功，转载请注明出处', 'info');
  });
}

/** Image lightbox (PhotoSwipe), loaded on demand. */
export async function openLightbox(link: HTMLAnchorElement) {
  const container = link.closest('#article-container, .twikoo, #twikoo') ?? document.body;
  const links = [...container.querySelectorAll<HTMLAnchorElement>('a[data-pswp]')];
  const index = Math.max(0, links.indexOf(link));
  const [{ default: PhotoSwipe }] = await Promise.all([
    import('photoswipe'),
    loadStyle(photoswipeCss),
  ]);
  const dataSource = links.map((a) => {
    const img = a.querySelector('img');
    return {
      src: a.href,
      msrc: img?.currentSrc || img?.src,
      // The attributes hold the full size; natural size is whichever srcset candidate loaded.
      width: Number(img?.getAttribute('width')) || img?.naturalWidth || 1600,
      height: Number(img?.getAttribute('height')) || img?.naturalHeight || 1200,
      alt: img?.alt ?? '',
    };
  });
  const pswp = new PhotoSwipe({ dataSource, index, bgOpacity: 0.9, showHideAnimationType: 'fade', wheelToZoom: true });
  pswp.on('contentLoad', ({ content }) => {
    // natural size isn't known for lazy images that never loaded — fix it up once loaded
    const el = content.element as HTMLImageElement | undefined;
    if (el && !content.data.width) el.onload = () => pswp.refreshSlideContent(content.index);
  });
  pswp.init();
}

/** Keep `:tooltip` popovers inside the article column and viewport while pointing the notch at the trigger. */
function positionTooltip(trigger: HTMLElement) {
  const notation = trigger.nextElementSibling;
  const item = notation?.querySelector<HTMLElement>('.bubble-item');
  if (!notation || !item) return;

  const anchor = notation.getBoundingClientRect();
  const trig = trigger.getBoundingClientRect();
  const bounds = trigger.closest('#article-container')?.getBoundingClientRect();
  const pad = 14;
  const minLeft = Math.max(pad, (bounds?.left ?? 0) + pad);
  const maxRight = Math.min(document.documentElement.clientWidth - pad, (bounds?.right ?? Infinity) - pad);

  item.style.setProperty('--bubble-space', `${Math.max(0, maxRight - minLeft)}px`);
  const width = item.offsetWidth;
  if (!width) return;
  const trigCenter = trig.left + trig.width / 2;
  const idealLeft = trigCenter - width / 2;
  const clampedLeft = Math.max(minLeft, Math.min(idealLeft, maxRight - width));
  const notch = Math.max(14, Math.min(trigCenter - clampedLeft, width - 14));
  item.style.setProperty('--bubble-shift', `${Math.round(clampedLeft - anchor.left)}px`);
  item.style.setProperty('--bubble-notch', `${Math.round(notch)}px`);

  // Flip above the word when there is not enough room below it in the viewport.
  const height = item.offsetHeight || 80;
  const spaceBelow = window.innerHeight - trig.bottom - pad;
  const spaceAbove = trig.top - pad;
  if (spaceBelow < height + 12 && spaceAbove > spaceBelow) item.dataset.placement = 'top';
  else delete item.dataset.placement;
}

function initTooltips() {
  const closeAll = (except?: HTMLElement) => {
    document.querySelectorAll<HTMLElement>('.bubble-content[data-open]').forEach((el) => {
      if (el !== except) el.removeAttribute('data-open');
    });
  };
  const onEnter = (e: Event) => {
    if (!(e.target instanceof Element)) return;
    const trigger = e.target.closest<HTMLElement>('.bubble-content');
    if (!trigger) return;
    trigger.removeAttribute('data-dismissed');
    positionTooltip(trigger);
  };
  const reposition = () => {
    document.querySelectorAll<HTMLElement>('.bubble-content:is([data-open], :focus, :hover), .bubble-content:has(+ .bubble-notation:hover)')
      .forEach(positionTooltip);
  };
  window.addEventListener('resize', reposition);
  document.fonts.addEventListener('loadingdone', reposition);
  document.addEventListener('pointerenter', onEnter, true);
  document.addEventListener('focusin', onEnter);
  document.addEventListener('pointerleave', (e) => {
    if (!(e.target instanceof Element)) return;
    const trigger = e.target.closest<HTMLElement>('.bubble-content[data-dismissed]');
    if (trigger) trigger.removeAttribute('data-dismissed');
  }, true);
  document.addEventListener('click', (e) => {
    if (!(e.target instanceof Element)) return;
    if (e.target.closest('.bubble-item')) return;
    const trigger = e.target.closest<HTMLElement>('.bubble-content');
    if (!trigger) {
      closeAll();
      return;
    }
    if (window.getSelection()?.toString().trim()) return;
    if (trigger.hasAttribute('data-open')) {
      trigger.removeAttribute('data-open');
      if (trigger.matches(':hover')) trigger.setAttribute('data-dismissed', '');
      trigger.blur();
    } else {
      closeAll(trigger);
      trigger.removeAttribute('data-dismissed');
      trigger.setAttribute('data-open', '');
      positionTooltip(trigger);
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    document.querySelectorAll<HTMLElement>('.bubble-content:is([data-open], :hover, :focus)').forEach((el) => {
      el.removeAttribute('data-open');
      if (el.matches(':hover')) el.setAttribute('data-dismissed', '');
      if (document.activeElement === el) el.blur();
    });
  });
}

let globalsReady = false;

export function initContent() {
  if (!globalsReady) {
    globalsReady = true;
    initCopyright();
    initTooltips();
  }
  // src is the full-size file; the browser shows a srcset candidate in the page.
  document.querySelectorAll<HTMLAnchorElement>('a[data-pswp]:not([href])').forEach((a) => {
    const img = a.querySelector('img');
    if (img) a.href = img.src;
  });
  initCodeBlocks();
  const outdated = document.querySelector<HTMLElement>('[data-outdated]');
  if (outdated) {
    const days = Math.floor((Date.now() - Date.parse(outdated.dataset.outdated!)) / 86_400_000);
    if (days >= Number(outdated.dataset.limit)) {
      outdated.textContent = `文章最后更新于 ${days} 天前，其中的信息可能已经过时。`;
      outdated.hidden = false;
    }
  }
}
