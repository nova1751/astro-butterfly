/**
 * Annotations are ordinary Twikoo comments, so the existing backend keeps doing
 * storage, replies, mail notification, spam checks and moderation:
 *
 *  - they live under their own Twikoo path `<post path>#annotations`, apart from
 *    the comment section below the post;
 *  - each annotation is a top-level comment whose body starts with
 *    `<blockquote data-anno="2" data-anno-prefix="…" data-anno-suffix="…"
 *    data-anno-start="…">quote</blockquote>`: the admin panel and mails show
 *    the quote, the page reads the anchor back from the attributes. Kept
 *    compact on purpose: the HTML counts toward Twikoo's length limit;
 *  - replies are normal Twikoo replies (pid / rid).
 *
 * Calls go straight to the self-hosted endpoint with the same envelope and the
 * same localStorage keys as the Twikoo client, so identity and login are shared.
 */
import { textFragment, type TextAnchor } from './anchor';

export const PATH_SUFFIX = '#annotations';
const TOKEN_KEY = 'twikoo-access-token';
const USER_KEY = 'twikoo';

export interface TkComment {
  id: string;
  nick: string;
  avatar: string;
  link?: string;
  /** Sanitised HTML from the server */
  comment: string;
  created: number;
  master?: boolean;
  pid?: string;
  rid?: string;
  /** Nick of the comment this one replies to */
  ruser?: string;
  replies?: TkComment[];
}

export interface Thread {
  root: TkComment;
  anchor: TextAnchor;
  /** Root comment HTML without the quote */
  note: string;
  replies: TkComment[];
}

export interface Identity {
  nick: string;
  mail: string;
  link: string;
}

export class TwikooError extends Error {}

/**
 * The live backend's LIMIT_LENGTH. Twikoo 2.x checks the *visible text* against
 * it and the HTML against ten times it (emoji images are long HTML, short text).
 */
export const MAX_TEXT = 1000;
export const MAX_HTML = MAX_TEXT * 10;

/** The public GET_CONFIG fields the panel uses. */
export interface TkConfig {
  /** The current access token belongs to the blog owner (Twikoo admin login) */
  IS_ADMIN?: boolean;
  EMOTION_CDN?: string;
  SHOW_EMOTION?: string;
  GRAVATAR_CDN?: string;
  DEFAULT_GRAVATAR?: string;
}

const configs = new Map<string, Promise<TkConfig>>();

/** GET_CONFIG once per page load; failures resolve to `{}` so the panel still works. */
export function getConfig(envId: string): Promise<TkConfig> {
  let p = configs.get(envId);
  if (!p) {
    p = call<{ config?: TkConfig }>(envId, 'GET_CONFIG', {}).then(
      (r) => r.config ?? {},
      () => {
        configs.delete(envId);
        return {};
      },
    );
    configs.set(envId, p);
  }
  return p;
}

async function call<T>(envId: string, event: string, data: object): Promise<T> {
  let token: string | null = null;
  try {
    token = localStorage.getItem(TOKEN_KEY);
  } catch {
    /* storage unavailable */
  }
  let res: Response;
  try {
    res = await fetch(envId, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ accessToken: token, ...data, event, envId }),
    });
  } catch {
    throw new TwikooError('网络异常，请稍后再试');
  }
  if (!res.ok) throw new TwikooError(res.status === 429 ? '操作太频繁，请稍后再试' : `服务暂时不可用（${res.status}）`);
  const json = (await res.json().catch(() => ({}))) as T & { accessToken?: string; code?: number; message?: string };
  if (json.accessToken) {
    try {
      localStorage.setItem(TOKEN_KEY, json.accessToken);
    } catch {
      /* ignore */
    }
  }
  if (json.message && !('data' in json) && !('id' in json)) throw new TwikooError(json.message);
  return json;
}

// Attribute-aware: the server's DOMPurify re-serializes attribute values with raw `<` / `>`,
// so a plain `[^>]*` would stop inside data-anno-prefix when the context contains code.
const QUOTE_RE = /<blockquote((?:\s+[^\s"'>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*>([\s\S]*?)<\/blockquote>/g;
const NAMED: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'", nbsp: '\u00a0' };
const decodeEntities = (s: string) =>
  s.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (m, e: string) =>
    e[0] !== '#' ? (NAMED[e.toLowerCase()] ?? m) : String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1))),
  );
const stripTags = (html: string) => decodeEntities(html.replace(/<[^>]+>/g, ''));
const attr = (attrs: string, name: string) => {
  const m = new RegExp(`\\s${name}="([^"]*)"`).exec(attrs);
  return m ? decodeEntities(m[1]) : undefined;
};

/** Read the anchor back out of a root comment; null if it isn't an annotation. */
export function decodeThread(root: TkComment): Thread | null {
  const m = [...root.comment.matchAll(QUOTE_RE)].find((q) => attr(q[1], 'data-anno') !== undefined);
  if (!m) return null;
  const attrs = m[1];
  const exact = stripTags(m[2]).trim();
  // the visible quote is the source of truth; context only picks between repeats
  let anchor: TextAnchor = { exact, prefix: attr(attrs, 'data-anno-prefix') ?? '', suffix: attr(attrs, 'data-anno-suffix') ?? '', start: Number(attr(attrs, 'data-anno-start')) || 0 };
  // first prototype: the whole anchor URI-encoded as JSON in data-anno
  const legacy = attr(attrs, 'data-anno') ?? '';
  if (legacy.startsWith('%7B')) {
    try {
      const raw = JSON.parse(decodeURIComponent(legacy)) as Partial<TextAnchor>;
      if (typeof raw.exact === 'string' && raw.exact) anchor = { exact: raw.exact, prefix: raw.prefix ?? '', suffix: raw.suffix ?? '', start: Number(raw.start) || 0 };
    } catch {
      /* keep the visible quote */
    }
  }
  if (!anchor.exact) return null;
  const replies = [...(root.replies ?? [])].sort((a, b) => a.created - b.created);
  return { root, anchor, note: root.comment.replace(m[0], '').trim(), replies };
}

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Emoji name (as typed between colons) → image URL, from Twikoo's EMOTION_CDN. */
export type EmojiImages = ReadonlyMap<string, string>;

/**
 * Plain text → paragraphs, the only markup we send. Known `:name:` emoji become
 * the same `<img class="tk-owo-emotion">` the Twikoo comment box produces.
 */
export function textToHtml(text: string, emoji?: EmojiImages) {
  const owo = (html: string) =>
    emoji?.size
      ? html.replace(/:([^\s:]+):/g, (m, name: string) => {
          const src = emoji.get(name);
          return src ? `<img class="tk-owo-emotion" loading="lazy" src="${escapeHtml(src)}" alt="${escapeHtml(m)}">` : m;
        })
      : html;
  return text
    .trim()
    .split(/\n{2,}/)
    .map((p) => `<p>${owo(escapeHtml(p)).replace(/\n/g, '<br>')}</p>`)
    .join('');
}

export function encodeAnnotation(anchor: TextAnchor, note: string, emoji?: EmojiImages) {
  const a = escapeHtml;
  return (
    `<blockquote data-anno="2" data-anno-prefix="${a(anchor.prefix)}" data-anno-suffix="${a(anchor.suffix)}" data-anno-start="${anchor.start}">` +
    `<p>${escapeHtml(anchor.exact)}</p></blockquote>${textToHtml(note, emoji)}`
  );
}

/** Visible length as Twikoo 2.x counts it (tags dropped, emoji images count as nothing). */
export const visibleLength = (html: string) => stripTags(html).length;

/** All annotation threads of a page (Twikoo pages top-level comments by `before`). */
export async function fetchThreads(envId: string, path: string): Promise<Thread[]> {
  const url = path + PATH_SUFFIX;
  const roots: TkComment[] = [];
  let before: number | undefined;
  for (let page = 0; page < 20; page++) {
    const res = await call<{ data?: TkComment[]; more?: boolean }>(envId, 'COMMENT_GET', { url, before });
    const data = res.data ?? [];
    roots.push(...data);
    if (!res.more || !data.length) break;
    before = Math.min(...data.map((c) => c.created));
  }
  return roots.map(decodeThread).filter((t): t is Thread => t !== null);
}

interface SubmitInput {
  envId: string;
  path: string;
  identity: Identity;
  html: string;
  /** Text fragment for the notification link */
  quote: string;
  /** Replying: the comment replied to and its thread root */
  pid?: string;
  rid?: string;
}

export async function submitComment(input: SubmitInput): Promise<string> {
  const { envId, path, identity, html, quote, pid, rid } = input;
  if (html.length > MAX_HTML || visibleLength(html) > MAX_TEXT) throw new TwikooError('内容太长了，请精简一些（或少选几个字、少用几个表情）');
  const res = await call<{ id?: string }>(envId, 'COMMENT_SUBMIT', {
    nick: identity.nick,
    mail: identity.mail,
    link: identity.link,
    ua: navigator.userAgent,
    url: path + PATH_SUFFIX,
    href: `${location.origin}${path}${PATH_SUFFIX}${textFragment(quote)}`,
    title: document.title,
    comment: html,
    // Twikoo 2.x admin edits the markdown; HTML blocks pass through marked unchanged
    markdown: html,
    pid,
    rid,
  });
  if (!res.id) throw new TwikooError('发布失败，请稍后再试');
  return res.id;
}

export function loadIdentity(): Identity {
  try {
    const o = JSON.parse(localStorage.getItem(USER_KEY) ?? '{}') as Partial<Identity>;
    return { nick: o.nick ?? '', mail: o.mail ?? '', link: o.link ?? '' };
  } catch {
    return { nick: '', mail: '', link: '' };
  }
}

/** Same key as the Twikoo comment box, so both forms stay filled in. */
export function saveIdentity(id: Identity) {
  try {
    const o = JSON.parse(localStorage.getItem(USER_KEY) ?? '{}') as object;
    localStorage.setItem(USER_KEY, JSON.stringify({ ...o, ...id }));
  } catch {
    /* ignore */
  }
}
