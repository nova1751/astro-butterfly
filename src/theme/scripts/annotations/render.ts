/** DOM building blocks for annotations. User text never goes through innerHTML unsanitised. */
import { relTime } from '../rel-time';
import type { TkComment } from './api';

type Attrs = Record<string, string | boolean | undefined>;

/** Tiny element builder: strings become text nodes. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs = {}, ...children: (Node | string | null | undefined | false)[]) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === false || v === undefined) continue;
    el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children) if (c) el.append(c);
  return el;
}

const ALLOWED = new Set(['P', 'BR', 'A', 'IMG', 'CODE', 'PRE', 'BLOCKQUOTE', 'STRONG', 'EM', 'B', 'I', 'DEL', 'UL', 'OL', 'LI', 'SPAN']);
const safeUrl = (u: string | null) => (u && /^https?:\/\//i.test(u) ? u : null);

/**
 * Twikoo already sanitises on the server; this allowlist is a second line of
 * defence, since annotation HTML is rendered by our own code, not Twikoo's.
 */
export function sanitize(html: string): DocumentFragment {
  const tpl = document.createElement('template');
  tpl.innerHTML = html;
  const walk = (parent: Node) => {
    for (const node of [...parent.childNodes]) {
      if (node.nodeType === Node.TEXT_NODE) continue;
      if (!(node instanceof Element) || !ALLOWED.has(node.tagName)) {
        // keep the text of unknown elements, drop everything else (comments, scripts…)
        if (node instanceof Element && !/^(SCRIPT|STYLE|IFRAME|OBJECT|TEMPLATE)$/.test(node.tagName)) {
          walk(node);
          node.replaceWith(...node.childNodes);
        } else node.remove();
        continue;
      }
      const href = node.tagName === 'A' ? safeUrl(node.getAttribute('href')) : null;
      const src = node.tagName === 'IMG' ? safeUrl(node.getAttribute('src')) : null;
      const alt = node.getAttribute('alt');
      const emoji = node.tagName === 'IMG' && node.classList.contains('tk-owo-emotion');
      for (const a of [...node.attributes]) node.removeAttribute(a.name);
      if (emoji) node.className = 'tk-owo-emotion';
      if (href) Object.assign(node, { href, target: '_blank', rel: 'noopener nofollow ugc' });
      if (node.tagName === 'IMG') {
        if (!src) {
          node.remove();
          continue;
        }
        Object.assign(node, { src, alt: alt ?? '', loading: 'lazy', ...(emoji ? { referrerPolicy: 'no-referrer' } : {}) });
      }
      walk(node);
    }
  };
  walk(tpl.content);
  return tpl.content;
}

export function commentEl(c: TkComment, body: string, onReply: () => void) {
  const link = safeUrl(c.link ?? null);
  const nick = link ? h('a', { href: link, target: '_blank', rel: 'noopener nofollow ugc' }, c.nick) : h('span', {}, c.nick);
  const content = h('div', { class: 'anno-content' });
  content.append(sanitize(body));
  const reply = h('button', { type: 'button', class: 'anno-link-btn' }, '回复');
  reply.addEventListener('click', onReply);
  return h(
    'div',
    { class: 'anno-comment', 'data-comment-id': c.id },
    h('img', { class: 'anno-avatar', src: safeUrl(c.avatar) ?? undefined, alt: '', loading: 'lazy', width: '28', height: '28' }),
    h(
      'div',
      { class: 'anno-comment-main' },
      h(
        'div',
        { class: 'anno-meta' },
        h('span', { class: 'anno-nick' }, nick),
        c.master ? h('span', { class: 'anno-master' }, '站长') : null,
        c.ruser && (!c.rid || c.pid !== c.rid) ? h('span', { class: 'anno-ruser' }, `回复 @${c.ruser}`) : null,
        h('time', { datetime: new Date(c.created).toISOString() }, relTime(c.created)),
      ),
      content,
      h('div', { class: 'anno-actions' }, reply),
    ),
  );
}

/** Full navbar height from CSS tokens (document-top ceiling or clearance when scrolling up reveals the bar). */
export function fullNavHeight(): number {
  const n = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--nav-height'));
  return Number.isFinite(n) ? n : 60;
}

/** Navbar height currently occupying the top of the viewport (0 when slid away or in read mode). */
export function visibleNavHeight(): number {
  const root = document.documentElement;
  if (root.classList.contains('read-mode')) return 0;
  if (root.classList.contains('nav-fixed') && !root.classList.contains('nav-visible')) return 0;
  const n = parseFloat(getComputedStyle(root).getPropertyValue('--nav-offset'));
  return Number.isFinite(n) ? n : fullNavHeight();
}

/** Navbar height that will occupy the top of the viewport after scrolling to `targetScroll`. */
export function navHeightAfterScroll(targetScroll: number): number {
  const root = document.documentElement;
  if (root.classList.contains('read-mode')) return 0;
  const full = fullNavHeight();
  const fixed = targetScroll > 0 && (root.classList.contains('nav-fixed') || targetScroll >= full);
  if (!fixed) return full;
  if (targetScroll < scrollY - 4) return full;
  if (targetScroll > scrollY + 4) return 0;
  return visibleNavHeight();
}

/**
 * Where a clicked annotation should rest inside a viewport band [top, bottom]: left where it
 * is if it already sits in the upper half (no needless jumps), otherwise a quarter of the way
 * down, the spot the eye returns to when reading on.
 */
export function readingTop(at: number, top: number, bottom: number): number {
  const room = Math.max(0, bottom - top);
  return at >= top && at <= top + room / 2 ? at : top + room / 4;
}
