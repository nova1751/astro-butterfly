/**
 * Emoji for annotation comments, from the same EMOTION_CDN packs (OwO format,
 * comma separated) as the Twikoo comment box. Text emoji are inserted as is;
 * image emoji as `:name:`, turned into images by textToHtml when publishing.
 */
import type { EmojiImages, TkConfig } from './api';
import { icon } from './icons';
import { h } from './render';

const DEFAULT_CDN = 'https://owo.imaegoo.com/owo.json';

interface OwoItem {
  text?: string;
  icon: string;
}
type OwoData = Record<string, { type?: string; container?: OwoItem[] }>;

export interface EmojiItem {
  /** What goes into the textarea */
  insert: string;
  /** Tooltip */
  title: string;
  src?: string;
  /** Text emoji / kaomoji shown as is */
  label?: string;
}
export interface EmojiPack {
  name: string;
  image: boolean;
  items: EmojiItem[];
}
export interface Emoji {
  packs: EmojiPack[];
  images: EmojiImages;
}

const EMPTY: Emoji = { packs: [], images: new Map() };
let cache: { key: string; value: Promise<Emoji> } | undefined;

/** First `<img src>` of an OwO icon; parsed inertly, never attached to the page. */
function imgSrc(iconHtml: string) {
  const doc = new DOMParser().parseFromString(iconHtml, 'text/html');
  const src = doc.querySelector('img')?.getAttribute('src');
  return src && /^https?:\/\//i.test(src) ? src : undefined;
}

function toPacks(data: OwoData): Emoji {
  const packs: EmojiPack[] = [];
  const images = new Map<string, string>();
  for (const [name, pack] of Object.entries(data)) {
    const image = pack.type === 'image';
    const items: EmojiItem[] = [];
    for (const it of pack.container ?? []) {
      if (image) {
        const src = imgSrc(it.icon);
        const text = it.text || src?.split(/[?#]/)[0].split('/').pop();
        if (!src || !text) continue;
        images.set(text, src);
        items.push({ insert: `:${text}: `, title: text, src });
      } else if (it.icon) {
        // OwO text icons may carry markup; insert the plain text only
        const label = new DOMParser().parseFromString(it.icon, 'text/html').body.textContent?.trim() ?? '';
        if (label) items.push({ insert: label, title: it.text || label, label });
      }
    }
    if (items.length) packs.push({ name, image, items });
  }
  return { packs, images };
}

/** Packs configured in Twikoo; `{ packs: [] }` when disabled or unreachable. */
export function loadEmoji(config: TkConfig): Promise<Emoji> {
  if (config.SHOW_EMOTION === 'false') return Promise.resolve(EMPTY);
  const key = config.EMOTION_CDN || DEFAULT_CDN;
  if (cache?.key !== key) {
    const urls = key.split(',').map((u) => u.trim()).filter(Boolean);
    const one = (u: string) =>
      fetch(u)
        .then((r) => (r.ok ? (r.json() as Promise<OwoData>) : {}))
        .catch(() => ({}));
    cache = { key, value: Promise.all(urls.map(one)).then((all) => toPacks(Object.assign({}, ...all) as OwoData)) };
  }
  return cache.value;
}

function insertAtCaret(textarea: HTMLTextAreaElement, text: string) {
  const { selectionStart: s, selectionEnd: e, value } = textarea;
  const max = textarea.maxLength > 0 ? textarea.maxLength : Infinity;
  if (value.length - (e - s) + text.length > max) return;
  textarea.setRangeText(text, s, e, 'end');
  textarea.dispatchEvent(new Event('input', { bubbles: true }));
}

/** Smiley button + popover with one tab per pack. */
export function emojiButton(textarea: HTMLTextAreaElement, load: () => Promise<Emoji>) {
  const btn = h('button', { type: 'button', class: 'anno-tool', title: '表情', 'aria-label': '插入表情', 'aria-expanded': 'false' }, icon('smile'));
  const grid = h('div', { class: 'anno-emoji-grid', role: 'listbox', 'aria-label': '表情' });
  const tabs = h('div', { class: 'anno-emoji-tabs', role: 'tablist' });
  const pop = h('div', { class: 'anno-emoji', hidden: true }, grid, tabs);
  let packs: EmojiPack[] = [];

  const show = (i: number) => {
    for (const [n, t] of [...tabs.children].entries()) t.setAttribute('aria-selected', String(n === i));
    const pack = packs[i];
    grid.dataset.image = String(pack.image);
    grid.replaceChildren(
      ...pack.items.map((it) => {
        const b = h('button', { type: 'button', class: 'anno-emoji-item', title: it.title, 'aria-label': it.title, 'data-insert': it.insert, role: 'option' });
        b.append(it.src ? h('img', { src: it.src, alt: it.title, loading: 'lazy', referrerpolicy: 'no-referrer' }) : (it.label ?? ''));
        return b;
      }),
    );
    grid.scrollTop = 0;
  };
  const onOutside = (e: Event) => {
    if (!pop.isConnected) return document.removeEventListener('click', onOutside, true);
    const target = e.target as Node | null;
    if (target && (pop.contains(target) || btn.contains(target))) return;
    void toggle(false);
  };
  const toggle = async (open = pop.hidden) => {
    pop.hidden = !open;
    btn.setAttribute('aria-expanded', String(open));
    document[open ? 'addEventListener' : 'removeEventListener']('click', onOutside, true);
    if (!open || packs.length) return;
    grid.replaceChildren(h('p', { class: 'anno-status' }, '表情加载中…'));
    packs = (await load()).packs;
    if (!packs.length) return grid.replaceChildren(h('p', { class: 'anno-status' }, '表情加载失败'));
    tabs.replaceChildren(
      ...packs.map((p, i) => {
        const t = h('button', { type: 'button', role: 'tab', class: 'anno-emoji-tab' }, p.name);
        t.addEventListener('click', () => show(i));
        return t;
      }),
    );
    show(0);
  };
  btn.addEventListener('click', () => void toggle());
  grid.addEventListener('click', (e) => {
    const item = (e.target as Element).closest<HTMLElement>('.anno-emoji-item');
    if (!item?.dataset.insert) return;
    insertAtCaret(textarea, item.dataset.insert);
    textarea.focus();
  });
  pop.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    void toggle(false);
    btn.focus();
  });
  // keep the textarea selection when picking with the mouse
  pop.addEventListener('mousedown', (e) => e.preventDefault());
  return { btn, pop, close: () => void toggle(false) };
}
