#!/usr/bin/env node
/**
 * Local stand-in for the Twikoo backend, for trying comments and annotations
 * without touching real data. Speaks the same POST protocol as Twikoo.
 *
 *   pnpm mock:twikoo                      # http://127.0.0.1:8787/
 *   PUBLIC_TWIKOO_ENV=http://127.0.0.1:8787/ pnpm dev
 *
 * Data is kept in <tmpdir>/astro-butterfly-mock-twikoo.json; `--reset` starts over from the seed.
 */
import { createServer } from 'node:http';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PORT = Number(process.env.PORT) || 8787;
const FILE = join(tmpdir(), 'astro-butterfly-mock-twikoo.json');
const PAGE_SIZE = 8;
const BLOGGER = { nick: '博主', mail: 'blogger@example.com' };

if (process.argv.includes('--reset')) rmSync(FILE, { force: true });

const md5 = (s) => createHash('md5').update(s.trim().toLowerCase()).digest('hex');
const anno = (exact, note) =>
  `<blockquote data-anno="${encodeURIComponent(JSON.stringify({ exact, prefix: '', suffix: '', start: 0 }))}"><p>${exact}</p></blockquote><p>${note}</p>`;

/**
 * Approximate the live server's DOMPurify re-serialisation: inside attribute values only
 * `&`, `"` and nbsp stay escaped, so `<` / `>` come back raw (verified on twikoo 2.0.20).
 */
function purifyLike(html) {
  const decode = (s) => s.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, '&');
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/(\s[\w-]+)="([^"]*)"/g, (_, name, v) => `${name}="${decode(v).replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"`);
}

function seed() {
  const now = Date.now();
  const h = 3600e3;
  const post = '/posts/1a2b3c4d/'; // src/content/posts/hello-world.md
  const c = (o) => ({ id: randomUUID().replace(/-/g, ''), link: '', like: [], ...o, mailMd5: md5(o.mail) });
  const a1 = c({ url: `${post}#annotations`, nick: '路过的读者', mail: 'reader@example.com', created: now - 30 * h, comment: anno('脚本只在需要的地方加载', '<p>评论区和搜索都是按需加载的吗？能不能列一下哪些脚本是懒加载的？</p>') });
  const r1 = c({ url: a1.url, nick: BLOGGER.nick, mail: BLOGGER.mail, created: now - 20 * h, pid: a1.id, rid: a1.id, comment: '<p>是的，README 的「性能」一节里有完整清单～</p>' });
  const r2 = c({ url: a1.url, nick: '路过的读者', mail: 'reader@example.com', created: now - 2 * h, pid: r1.id, rid: a1.id, comment: '<p>期待！</p>' });
  const a2 = c({ url: `${post}#annotations`, nick: '小明', mail: 'xm@example.com', link: 'https://example.com', created: now - 5 * h, comment: anno('它会生成带好 Front Matter 和唯一', '<p>abbrlink 是随机生成的吗？会不会和已有文章冲突？</p>') });
  const a3 = c({ url: `${post}#annotations`, nick: '老读者', mail: 'old@example.com', created: now - 90 * 24 * h, comment: anno('这一段在后来的版本里已经被删掉了', '<p>这是一条原文已被修改的批注示例。</p>') });
  const m1 = c({ url: post, nick: '小红', mail: 'xh@example.com', created: now - 50 * h, comment: '<p>写得很清楚，收藏了！</p>' });
  return [a1, r1, r2, a2, a3, m1];
}

let comments = existsSync(FILE) ? JSON.parse(readFileSync(FILE, 'utf8')) : seed();
const persist = () => writeFileSync(FILE, JSON.stringify(comments, null, 2));
persist();

const urlVariants = (url) => [url, url.endsWith('/') ? url.slice(0, -1) : `${url}/`];
const textOf = (html) => html.replace(/<[^>]+>/g, '').replace(/&[a-z#0-9]+;/g, ' ');
const view = (c) => ({
  id: c.id,
  nick: c.nick,
  avatar: `https://weavatar.com/avatar/${c.mailMd5}?d=identicon`,
  mailMd5: c.mailMd5,
  link: c.link,
  comment: c.comment,
  os: 'macOS',
  browser: 'Chrome',
  master: c.mail === BLOGGER.mail,
  like: c.like.length,
  liked: false,
  created: c.created,
  updated: c.created,
  pid: c.pid,
  rid: c.rid,
  ruser: c.pid ? comments.find((p) => p.id === c.pid)?.nick : undefined,
});

const handlers = {
  GET_CONFIG: () => ({
    config: {
      VERSION: 'mock',
      SITE_NAME: '本地模拟',
      MASTER_TAG: '站长',
      SHOW_IMAGE: 'true',
      SHOW_EMOTION: 'true',
      // the blog's emoji list (public/emoji/owo.json, served by the dev server), as in production
      EMOTION_CDN: '/emoji/owo.json',
      REQUIRED_FIELDS: 'nick,mail',
      HIGHLIGHT: 'true',
      LIMIT_LENGTH: '1000',
      COMMENT_PLACEHOLDER: '这里连的是本地模拟后端，随便写～',
    },
  }),
  COMMENT_GET: ({ url, before }) => {
    const urls = urlVariants(url);
    const all = comments.filter((c) => urls.includes(c.url));
    const roots = all.filter((c) => !c.rid).sort((a, b) => b.created - a.created);
    const page = roots.filter((c) => !before || c.created < before).slice(0, PAGE_SIZE);
    const data = page.map((r) => ({
      ...view(r),
      replies: all.filter((c) => c.rid === r.id).sort((a, b) => a.created - b.created).map(view),
    }));
    return { data, more: roots.filter((c) => !before || c.created < before).length > PAGE_SIZE, count: all.length };
  },
  COMMENT_SUBMIT: (b) => {
    if (!b.nick?.trim() || !b.mail?.trim()) return { code: 1000, message: '昵称和邮箱为必填项' };
    // like the live Twikoo 2.x: visible text ≤ LIMIT_LENGTH, HTML ≤ 10 × LIMIT_LENGTH
    const html = String(b.comment ?? '');
    const text = html.replace(/<[^>]+>/g, '').replace(/&(#\d+|[a-z]+);/gi, '_');
    if (html.length > 10000 || text.length > 1000) return { code: 1000, message: '评论内容过长' };
    const c = {
      id: randomUUID().replace(/-/g, ''),
      url: b.url,
      href: b.href,
      nick: b.nick.trim(),
      mail: b.mail.trim(),
      mailMd5: md5(b.mail),
      link: b.link ?? '',
      comment: purifyLike(String(b.comment)),
      pid: b.pid || b.rid,
      rid: b.rid,
      like: [],
      created: Date.now(),
    };
    comments.push(c);
    persist();
    console.log(`[submit] ${c.url}  ${c.nick}: ${textOf(c.comment).slice(0, 60)}`);
    return { id: c.id };
  },
  GET_RECENT_COMMENTS: ({ pageSize = 5, includeReply }) => ({
    data: [...comments]
      .filter((c) => includeReply || !c.rid)
      .sort((a, b) => b.created - a.created)
      .slice(0, pageSize)
      .map((c) => ({ ...view(c), url: c.url, commentText: textOf(c.comment) })),
  }),
  GET_COMMENTS_COUNT: ({ urls = [] }) => ({
    data: urls.map((url) => ({ url, count: comments.filter((c) => urlVariants(url).includes(c.url)).length })),
  }),
  COMMENT_LIKE: ({ id }) => {
    const c = comments.find((x) => x.id === id);
    if (c) c.like.push(Date.now());
    persist();
    return { updated: 1 };
  },
  COUNTER_GET: () => ({ time: 42 }),
};

createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', req.headers.origin ?? '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  if (req.method === 'OPTIONS') return res.writeHead(204).end();
  let raw = '';
  req.on('data', (d) => (raw += d));
  req.on('end', () => {
    let body = {};
    try {
      body = JSON.parse(raw || '{}');
    } catch {
      /* empty */
    }
    const handler = handlers[body.event];
    const result = handler ? handler(body) : { code: 0 };
    // a little latency so loading states are visible
    setTimeout(() => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ...result, accessToken: body.accessToken || 'mock-token' }));
    }, 250);
  });
}).listen(PORT, '127.0.0.1', () => {
  console.log(`mock twikoo on http://127.0.0.1:${PORT}/  (data: ${FILE})`);
});
