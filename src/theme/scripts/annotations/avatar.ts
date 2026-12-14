/**
 * The avatar Twikoo will show for an identity, so the composer can preview it.
 * Same rules as the Twikoo client: QQ mail → QQ avatar, otherwise Gravatar-style
 * CDN (weavatar by default) keyed by SHA-256 of the mail (cravatar only takes
 * MD5, so preview it through weavatar, which serves the same Gravatar images).
 */
import type { Identity, TkConfig } from './api';

const QQ_RE = /^([1-9]\d{4,10})(@qq\.com)?$/i;

async function sha256(text: string) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function avatarUrl(id: Pick<Identity, 'nick' | 'mail'>, config: TkConfig): Promise<string> {
  const mail = id.mail.trim().toLowerCase();
  const qq = QQ_RE.exec(mail);
  if (qq) return `https://thirdqq.qlogo.cn/g?b=sdk&nk=${qq[1]}&s=140`;
  const cdn = config.GRAVATAR_CDN && config.GRAVATAR_CDN !== 'cravatar.cn' ? config.GRAVATAR_CDN : 'weavatar.com';
  const fallback = config.DEFAULT_GRAVATAR || `initials&name=${encodeURIComponent(id.nick)}`;
  if (!crypto.subtle) return '';
  return `https://${cdn}/avatar/${await sha256(mail)}?d=${fallback}`;
}
