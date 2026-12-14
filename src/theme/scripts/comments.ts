import twikooUrl from 'twikoo?url';
import { load, save } from './store';
import { useFallbackFont } from './fallback-font';
import { relTime } from './rel-time';

/** Make comment images open in the lightbox too. */
function bindCommentImages(scope: Element) {
  scope.querySelectorAll<HTMLImageElement>('.tk-content img:not(.tk-owo-emotion)').forEach((img) => {
    if (img.closest('a')) return;
    const a = document.createElement('a');
    a.href = img.src;
    a.dataset.pswp = '';
    a.setAttribute('aria-label', img.alt || '查看评论图片');
    img.replaceWith(a);
    a.append(img);
  });
}

type Twikoo = {
  init: (o: object) => Promise<void>;
  getRecentComments: (o: object) => Promise<RecentComment[]>;
};
type RecentComment = { url: string; nick: string; avatar: string; commentText: string; created: number; id: string };

let twikoo: Promise<Twikoo> | undefined;
function loadTwikoo() {
  // Twikoo ships a UMD bundle. A fresh script element can retry a failed download.
  return twikoo ??= new Promise<Twikoo>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = twikooUrl;
    script.onload = () => {
      const api = (window as Window & { twikoo?: Twikoo }).twikoo;
      if (api?.init) resolve(api);
      else reject(new Error('Twikoo failed to initialize'));
      script.remove();
    };
    script.onerror = () => {
      script.remove();
      reject(new Error('Twikoo failed to load'));
    };
    document.head.append(script);
  }).catch((error) => {
    twikoo = undefined;
    throw error;
  });
}

/** Annotations are stored under `<path>#annotations`; they open in the annotation panel. */
const ANNO_SUFFIX = '#annotations';
const commentHref = (c: RecentComment) =>
  c.url.endsWith(ANNO_SUFFIX) ? `${c.url.slice(0, -ANNO_SUFFIX.length)}#anno-${c.id}` : `${c.url}#${c.id}`;

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Comment box: initialise when it comes near the viewport. */
function initCommentBox() {
  const el = document.querySelector<HTMLElement>('#twikoo[data-comment-box]');
  if (!el) return;
  const ctrl = new AbortController();
  const { signal } = ctrl;
  let observer: MutationObserver | undefined;
  const closeOwo = () => el.querySelectorAll('.OwO.OwO-open').forEach((n) => n.classList.remove('OwO-open'));
  // Keep Twikoo's OwO picker open after picking an emoji so visitors can insert several in a row,
  // and close it when clicking anywhere outside the picker, pressing Escape, or clicking its toggle.
  el.addEventListener(
    'click',
    (e) => {
      const item = (e.target as Element).closest('.OwO-item');
      if (item) item.closest('.OwO')?.classList.add('OwO-open');
    },
    { signal },
  );
  document.addEventListener(
    'click',
    (e) => {
      if (!el.querySelector('.OwO.OwO-open')) return;
      if ((e.target as Element).closest('.OwO')) return;
      closeOwo();
    },
    { signal },
  );
  document.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Escape' && el.querySelector('.OwO.OwO-open')) {
        e.stopPropagation();
        closeOwo();
      }
    },
    { signal },
  );
  const commentBtn = document.querySelector<HTMLElement>('[data-comment-btn]');
  const commentBadge = commentBtn?.querySelector<HTMLElement>('[data-comment-count]');
  const setCommentCount = (n: number) => {
    if (!commentBtn || !commentBadge || !el.isConnected) return;
    commentBadge.textContent = n > 0 ? String(n) : '';
    commentBtn.setAttribute('aria-label', n > 0 ? `直达评论（共 ${n} 条评论）` : '直达评论');
    commentBtn.setAttribute('title', n > 0 ? `直达评论（${n} 条）` : '直达评论');
  };
  if (commentBadge) commentBadge.textContent = '';

  const fetchCommentCount = async () => {
    const envId = el.dataset.envId;
    const path = el.dataset.path;
    if (!envId || !path || !commentBadge) return;
    try {
      const res = await fetch(envId, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ event: 'GET_COMMENTS_COUNT', urls: [path], includeReply: true }),
        signal,
      });
      if (!res.ok) return;
      const json = (await res.json()) as { data?: { count?: number }[] };
      const count = json.data?.[0]?.count;
      if (typeof count === 'number' && Number.isFinite(count)) setCommentCount(count);
    } catch {
      /* ignore */
    }
  };
  if ('requestIdleCallback' in window) requestIdleCallback(() => !signal.aborted && void fetchCommentCount(), { timeout: 3000 });
  else setTimeout(() => !signal.aborted && void fetchCommentCount(), 1200);

  const checkRenderedText = () => {
    const text = [...el.querySelectorAll('.tk-content, .tk-nick')].map((n) => n.textContent ?? '').join('');
    if (text) void useFallbackFont(text);
    const renderedCount = el.querySelector('.tk-comments-count > span:first-child')?.textContent?.trim();
    if (renderedCount && /^\d+$/.test(renderedCount)) setCommentCount(Number(renderedCount));
  };
  const start = async () => {
    try {
      const tk = await loadTwikoo();
      el.addEventListener('focusin', () => void useFallbackFont(), { once: true });
      await tk.init({ envId: el.dataset.envId, el: '#twikoo', path: el.dataset.path, lang: 'zh-CN' });
      if (!el.isConnected) return;
      bindCommentImages(el);
      checkRenderedText();
      observer?.disconnect();
      observer = new MutationObserver(() => {
        bindCommentImages(el);
        checkRenderedText();
      });
      observer.observe(el, { childList: true, subtree: true });
    } catch {
      el.innerHTML = '<p class="comment-error">评论加载失败，<button type="button" class="hl-label">重试</button></p>';
      el.querySelector('button')?.addEventListener('click', () => start(), { once: true });
    }
  };
  const hash = location.hash;
  if (hash.length > 1 && !hash.startsWith('#anno') && !document.getElementById(hash.slice(1))) {
    void start(); // deep link to a comment
    document.addEventListener(
      'astro:before-swap',
      () => {
        ctrl.abort();
        observer?.disconnect();
        if (commentBadge) commentBadge.textContent = '';
      },
      { once: true },
    );
    return;
  }
  const io = new IntersectionObserver(
    (entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        io.disconnect();
        void start();
      }
    },
    { rootMargin: '150px 0px' },
  );
  // Defer observing until after initial load so short pages never race Twikoo against first paint.
  const observe = () => {
    if (el.isConnected) io.observe(el);
  };
  if (document.readyState === 'complete') observe();
  else addEventListener('load', observe, { once: true });
  document.addEventListener(
    'astro:before-swap',
    () => {
      ctrl.abort();
      removeEventListener('load', observe);
      io.disconnect();
      observer?.disconnect();
      if (commentBadge) commentBadge.textContent = '';
    },
    { once: true },
  );
}

/** Aside "最新评论" card (cached 10 min like Butterfly). */
function initNewestComments() {
  const card = document.querySelector<HTMLElement>('[data-newest-comments]');
  const list = card?.querySelector('ul');
  if (!card || !list) return;
  const envId = card.dataset.twikooEnv;
  if (!envId) return;

  const render = (items: RecentComment[]) => {
    useFallbackFont(items.map((c) => c.commentText + c.nick).join(''));
    list.innerHTML = items.length
      ? items
          .map(
            (c) => `<li class="aside-list-item">
      <a class="thumbnail" href="${esc(commentHref(c))}" tabindex="-1" aria-hidden="true"><img src="${esc(c.avatar)}" alt="" loading="lazy" width="64" height="64"></a>
      <div class="content">
        <a class="comment line-clamp-2" href="${esc(commentHref(c))}">${esc(c.commentText)}</a>
        <div class="name"><span>${esc(c.nick)}</span> / <time datetime="${new Date(c.created).toISOString()}">${relTime(c.created)}</time></div>
      </div></li>`,
          )
          .join('')
      : '<li class="aside-list-empty">没有评论</li>';
  };

  // Near the viewport only, cached or not: on phones the card is far down the page,
  // and rendering it pulls the full font for any character the site doesn't have.
  const io = new IntersectionObserver(async (entries) => {
    if (!entries.some((e) => e.isIntersecting)) return;
    io.disconnect();
    const cached = load<RecentComment[]>('twikoo-newest-comments');
    if (cached) return render(cached);
    try {
      const tk = await loadTwikoo();
      const items = await tk.getRecentComments({ envId, pageSize: 5, includeReply: true });
      const clean = items.map((c) => {
        const text = c.commentText.replace(/\s+/g, ' ').trim() || '[图片]';
        return { ...c, commentText: c.url.endsWith(ANNO_SUFFIX) ? `[划词批注] ${text}` : text };
      });
      save('twikoo-newest-comments', clean, 10 / 1440);
      render(clean);
    } catch {
      list.innerHTML = '<li class="aside-list-empty">评论加载失败</li>';
    }
  }, { rootMargin: '300px 0px' });
  io.observe(card);
  document.addEventListener('astro:before-swap', () => io.disconnect(), { once: true });
}

export function initComments() {
  initCommentBox();
  initNewestComments();
}
