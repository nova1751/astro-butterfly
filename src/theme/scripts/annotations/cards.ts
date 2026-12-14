/**
 * Annotation cards, composer, and commenter identity.
 *
 * Each annotation is one independent card (quote + root comment + nested replies),
 * avoiding transitive mega-merging across overlapping selections. Identity shares
 * Twikoo's `twikoo` localStorage entry and shows the visitor's full email to themselves.
 */
import { MAX_QUOTE, type TextAnchor } from './anchor';
import { loadIdentity, saveIdentity, textToHtml, type Identity, type Thread, type TkComment } from './api';
import { emojiButton, type Emoji } from './emoji';
import { icon } from './icons';
import { commentEl, h, sanitize } from './render';

export const MAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface Profile {
  avatar: string;
  /** Logged in to the Twikoo admin: comments show the 站长 badge */
  admin: boolean;
}

export interface CardHandlers {
  onSubmitDraft: (note: string, identity: Identity) => Promise<void>;
  onSubmitReply: (thread: Thread, target: TkComment, text: string, identity: Identity) => Promise<void>;
  onCancelDraft: () => void;
  /** Quote clicked: highlight and scroll to the annotated text in the article */
  onSelectThread: (id: string) => void;
  /** Reply form opened inside a card: ensure the expanded card stays in view */
  /** Return true when the caller scrolls the reply form into view itself. */
  onOpenReply?: (id: string) => boolean | void;
  /** Emoji packs configured in Twikoo (loaded on first use) */
  loadEmoji: () => Promise<Emoji>;
  /** Avatar and admin state Twikoo will apply to this identity */
  profile: (id: Identity) => Promise<Profile>;
}

const MAX_NOTE = 500;
/** Show all replies inline up to this count; longer threads fold older replies behind a toggle. */
const FOLD_REPLIES_OVER = 3;
const KEEP_RECENT_REPLIES = 2;

/** "评论身份" line for a visitor whose nick and mail are saved in this browser. */
function identitySummary(saved: Identity, profile: CardHandlers['profile'], onEdit: () => void) {
  const avatar = h('img', { class: 'anno-avatar', alt: '', width: '28', height: '28' });
  const badge = h('span', { class: 'anno-master', hidden: true }, '站长');
  profile(saved)
    .then((p) => {
      if (p.avatar) avatar.src = p.avatar;
      badge.hidden = !p.admin;
    })
    .catch(() => {});
  avatar.addEventListener('error', () => avatar.removeAttribute('src'));
  const edit = h('button', { type: 'button', class: 'anno-edit-btn' }, icon('edit'), '修改资料');
  edit.addEventListener('click', onEdit);
  return h(
    'div',
    { class: 'anno-identity-summary' },
    avatar,
    h(
      'div',
      { class: 'anno-identity-who' },
      h('span', {}, h('strong', {}, saved.nick.trim()), badge),
      h('span', { class: 'anno-identity-label', title: saved.mail.trim() }, saved.mail.trim()),
    ),
    edit,
  );
}

/** Nick / mail / link, collapsed to the identity line once the visitor is known. */
function identityFields(profile: CardHandlers['profile']) {
  const saved = loadIdentity();
  const nick = h('input', { name: 'nick', placeholder: '昵称（必填）', required: true, maxlength: '32', autocomplete: 'nickname', value: saved.nick });
  const mail = h('input', { name: 'mail', type: 'email', placeholder: '邮箱（必填，收回复提醒）', required: true, autocomplete: 'email', value: saved.mail });
  const link = h('input', { name: 'link', type: 'url', placeholder: '网址（选填）', autocomplete: 'url', value: saved.link });
  const hint = h('p', { class: 'anno-identity-hint' }, '昵称和邮箱保存在本机，和文末评论区共用；邮箱不会公开。');
  const known = Boolean(saved.nick.trim() && MAIL_RE.test(saved.mail.trim()));
  const fields = h('div', { class: 'anno-identity-fields', hidden: known }, nick, mail, link, hint);
  const expand = () => {
    fields.hidden = false;
    summary?.remove();
  };
  const summary = known
    ? identitySummary(saved, profile, () => {
        expand();
        nick.focus();
      })
    : null;
  const el = h('div', { class: 'anno-identity' }, summary, fields);
  const read = (): Identity | string => {
    const id = { nick: nick.value.trim(), mail: mail.value.trim(), link: link.value.trim() };
    const show = (input: HTMLInputElement, msg: string) => {
      expand();
      input.focus();
      return msg;
    };
    if (!id.nick) return show(nick, '请填写昵称');
    if (!id.mail) return show(mail, '请填写邮箱，用于接收回复提醒');
    if (!MAIL_RE.test(id.mail)) return show(mail, '邮箱格式不正确');
    if (id.link && !/^https?:\/\//i.test(id.link)) return show(link, '网址需以 http:// 或 https:// 开头');
    saveIdentity(id);
    return id;
  };
  return { el, read };
}

interface NoteFormOptions {
  placeholder: string;
  submitLabel: string;
  /** Persistent reply target shown above the editor so it stays visible while typing. */
  replyTo?: string;
  onSubmit: (text: string, identity: Identity) => Promise<void>;
  onCancel: () => void;
  handlers: Pick<CardHandlers, 'loadEmoji' | 'profile'>;
}

export function noteForm(o: NoteFormOptions) {
  const textarea = h('textarea', { placeholder: o.placeholder, maxlength: String(MAX_NOTE), rows: '3', required: true, 'aria-label': o.placeholder });
  const identity = identityFields(o.handlers.profile);
  const emoji = emojiButton(textarea, o.handlers.loadEmoji);
  const error = h('p', { class: 'anno-form-error', role: 'alert', hidden: true });
  const submit = h('button', { type: 'submit', class: 'anno-btn anno-btn-primary' }, o.submitLabel);
  const cancel = h('button', { type: 'button', class: 'anno-btn' }, '取消');
  // Like Twikoo's 预览: a toggle that renders the note as it will be published, kept live while typing
  const previewBtn = h('button', { type: 'button', class: 'anno-btn', 'aria-pressed': 'false' }, '预览');
  const preview = h('div', { class: 'anno-preview anno-content', 'aria-live': 'polite', hidden: true });
  const renderPreview = async () => {
    if (preview.hidden) return;
    const text = textarea.value.trim();
    const { images } = await o.handlers.loadEmoji();
    if (preview.hidden || text !== textarea.value.trim()) return; // closed or edited meanwhile
    preview.replaceChildren(text ? sanitize(textToHtml(text, images)) : h('span', { class: 'anno-status' }, '无内容'));
  };
  const setPreview = (on: boolean) => {
    preview.hidden = !on;
    previewBtn.setAttribute('aria-pressed', String(on));
    void renderPreview();
  };
  previewBtn.addEventListener('click', () => setPreview(previewBtn.getAttribute('aria-pressed') !== 'true'));
  textarea.addEventListener('input', () => void renderPreview());
  const form = h(
    'form',
    { class: 'anno-form' },
    o.replyTo ? h('div', { class: 'anno-reply-to' }, '正在回复 ', h('strong', {}, `@${o.replyTo}`)) : null,
    h('div', { class: 'anno-editor' }, textarea, h('div', { class: 'anno-toolbar' }, emoji.btn), emoji.pop),
    preview,
    identity.el,
    error,
    h('div', { class: 'anno-form-actions' }, cancel, previewBtn, submit),
  );
  const fail = (msg: string) => {
    error.textContent = msg;
    error.hidden = false;
  };
  cancel.addEventListener('click', o.onCancel);
  textarea.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) form.requestSubmit();
    // first Escape closes the emoji picker, the next one the panel
    if (e.key === 'Escape' && !emoji.pop.hidden) {
      e.preventDefault();
      emoji.close();
    }
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    emoji.close();
    error.hidden = true;
    const text = textarea.value.trim();
    if (!text) return fail('写点什么再发布吧');
    const id = identity.read();
    if (typeof id === 'string') return fail(id);
    submit.disabled = true;
    form.setAttribute('aria-busy', 'true');
    try {
      await o.onSubmit(text, id);
    } catch (err) {
      fail(err instanceof Error ? err.message : '发布失败，请稍后再试');
    } finally {
      submit.disabled = false;
      form.removeAttribute('aria-busy');
    }
  });
  return { form, textarea };
}

/** Only one reply form open at a time inside the panel. */
let openSlot: HTMLElement | undefined;

export interface ThreadCardOptions {
  orphan: boolean;
  active: boolean;
}

/** One annotation thread: its quoted passage, root comment, nested replies, and reply slot. */
export function threadCard(t: Thread, o: ThreadCardOptions, handlers: CardHandlers) {
  const slot = h('div', { class: 'anno-reply-slot' });
  const openReply = (target: TkComment) => {
    if (openSlot !== slot) openSlot?.replaceChildren();
    openSlot = slot;
    const { form, textarea } = noteForm({
      placeholder: `回复 @${target.nick}`,
      submitLabel: '回复',
      replyTo: target.nick,
      onSubmit: (text, id) => handlers.onSubmitReply(t, target, text, id),
      onCancel: () => slot.replaceChildren(),
      handlers,
    });
    slot.replaceChildren(form);
    textarea.focus({ preventScroll: true });
    const handled = handlers.onOpenReply?.(t.root.id);
    const body = slot.closest<HTMLElement>('.anno-thread-body');
    if (body && body.scrollHeight > body.clientHeight) {
      body.scrollTo({ top: body.scrollHeight, behavior: 'smooth' });
    } else if (!handled) {
      slot.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  };

  const quote = h(
    'button',
    { type: 'button', class: 'anno-quote', disabled: o.orphan, title: o.orphan ? '原文已修改，找不到这段文字' : '定位到原文' },
    t.anchor.exact,
  );
  quote.addEventListener('click', () => handlers.onSelectThread(t.root.id));

  const root = commentEl(t.root, t.note, () => openReply(t.root));
  const replies = t.replies.map((r) => commentEl(r, r.comment, () => openReply(r)));

  let repliesEl: HTMLElement | null = null;
  if (replies.length > FOLD_REPLIES_OVER) {
    const hiddenCount = replies.length - KEEP_RECENT_REPLIES;
    const older = h('div', { class: 'anno-replies-older', hidden: true }, ...replies.slice(0, hiddenCount));
    const more = h('button', { type: 'button', class: 'anno-more-replies' }, `展开其余 ${hiddenCount} 条回复`);
    more.addEventListener('click', () => {
      older.hidden = false;
      more.remove();
    });
    repliesEl = h('div', { class: 'anno-replies' }, more, older, ...replies.slice(hiddenCount));
  } else if (replies.length) {
    repliesEl = h('div', { class: 'anno-replies' }, ...replies);
  }

  let summary: HTMLElement | null = null;
  if (t.replies.length) {
    const latest = t.replies[t.replies.length - 1];
    const snippet = (sanitize(latest.comment).textContent ?? '').replace(/\s+/g, ' ').trim();
    summary = h(
      'div',
      { class: 'anno-thread-summary' },
      h('span', { class: 'anno-reply-count' }, `${t.replies.length} 条回复`),
      h('span', { class: 'anno-reply-preview' }, snippet ? `${latest.nick}：${snippet}` : '点击展开查看'),
    );
  }

  const body = h('div', { class: 'anno-thread-body' }, root, repliesEl, slot);

  return h(
    'section',
    { class: 'anno-thread', 'data-thread-id': t.root.id, 'data-active': o.active, 'data-orphan': o.orphan },
    quote,
    body,
    summary,
  );
}

/** Composer card for a new annotation on selected text. */
export function draftCard(anchor: TextAnchor, handlers: CardHandlers) {
  const { form, textarea } = noteForm({
    placeholder: '写下你的批注…',
    submitLabel: '发布批注',
    onSubmit: handlers.onSubmitDraft,
    onCancel: handlers.onCancelDraft,
    handlers,
  });
  const long = anchor.exact.length > MAX_QUOTE;
  const el = h(
    'section',
    { class: 'anno-draft', 'data-active': true },
    h('div', { class: 'anno-quote' }, long ? `${anchor.exact.slice(0, MAX_QUOTE)}…` : anchor.exact),
    form,
  );
  return { el, textarea };
}
