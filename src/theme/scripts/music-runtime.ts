import type Player from '@nova1751/aplayer';
import './music-focus';
import aplayerCss from '@nova1751/aplayer/style.css?url';
import aplayerSkinCss from '../styles/aplayer-skin.css?url';
import { loadStyle } from './load-style';
import { bindLyricClock } from './lyric-clock';
import { setupFixedLyrics } from './music-lyrics';
import { load, save, toast } from './store';

/**
 * APlayer + Meting API without the meting.js runtime.
 * Loaded on demand by music.ts (on player focus, pointer interaction, or a music embed page).
 * - Global fixed player: created once, lives in a `transition:persist` container.
 * - `::music{}` embeds on the music page: created per page, destroyed on navigation.
 */

type Track = { name?: string; title?: string; artist?: string; author?: string; album?: string; url: string; pic?: string; cover?: string; lrc?: string };

/** Rows an embed playlist shows on desktop before it scrolls: 32px each plus a 1px divider. */
const EMBED_LIST_ROWS = 24;
const EMBED_LIST_HEIGHT = EMBED_LIST_ROWS * 33 - 1;

/** Public Meting instances limit requests per day, and a visitor rarely needs a fresher list. */
const LIST_CACHE_DAYS = 1;
/** After a refusal, wait this long before fetching ahead of a click again. A click always tries. */
const WARM_UP_PAUSE_DAYS = 1 / 24;
const WARM_UP_PAUSED = 'music-warm-up-paused';

/** The API's own explanation, worth showing as is (e.g. its daily limit was reached). */
class MetingRefusal extends Error {}

let APlayer: typeof Player | undefined;
let globalPlayer: Player | undefined;
let pagePlayers: Player[] = [];

async function loadAPlayer() {
  if (!APlayer) {
    // Call loadStyle(aplayerCss) first so DOM stylesheet order puts our skin after APlayer's defaults while both fetch in parallel.
    const baseCss = loadStyle(aplayerCss);
    const skinCss = loadStyle(aplayerSkinCss);
    const [mod] = await Promise.all([import('@nova1751/aplayer'), baseCss, skinCss]);
    APlayer = mod.default;
  }
  return APlayer;
}

type Playlist = { name?: string; artist?: string; album?: string; url: string; cover?: string; lrc?: string }[];

async function fetchList(api: string, server: string, type: string, id: string): Promise<Playlist> {
  const key = `music-list:${server}:${type}:${id}`;
  const cached = load<Playlist>(key);
  if (Array.isArray(cached) && cached.length) return cached;
  const url = api.replace(':server', server).replace(':type', type).replace(':id', id).replace(':r', String(Math.random()));
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Meting ${res.status}`);
  // Over its limit the API still answers 200, with { message } instead of a list.
  const data = (await res.json()) as Track[] | { message?: string };
  if (!Array.isArray(data)) throw new MetingRefusal(data.message ?? '没有返回歌单');
  const list = data.map((t) => ({
    name: t.name ?? t.title,
    artist: t.artist ?? t.author,
    album: typeof t.album === 'string' ? t.album : undefined,
    url: t.url,
    cover: t.pic ?? t.cover,
    // Given no address APlayer requests the current page and runs its lyric regex over
    // the HTML, which backtracks for seconds on the main thread.
    lrc: t.lrc || 'data:text/plain,',
  }));
  if (list.length) save(key, list, LIST_CACHE_DAYS);
  return list;
}

let globalList: Promise<Playlist> | undefined;

/** The global playlist, fetched once per visit (a failed fetch is retried on the next call). */
function getGlobalList(el: HTMLElement) {
  globalList ??= fetchList(el.dataset.api!, el.dataset.server!, el.dataset.type!, el.dataset.id!).catch((e) => {
    globalList = undefined;
    save(WARM_UP_PAUSED, true, WARM_UP_PAUSE_DAYS);
    throw e;
  });
  return globalList;
}

let startIndex: number | undefined;
/** Held so the decoded cover stays in memory until the player opens. */
let startCover: HTMLImageElement | undefined;
let coverWarmup: Promise<void> | undefined;

/** The track the global player opens on, chosen once so its cover can be ready first. */
function pickStart(list: Playlist, album: boolean) {
  startIndex ??= album ? 0 : Math.floor(Math.random() * list.length);
  return startIndex;
}

/**
 * Fetch and decode the opening track's cover, so the player shows it from its first
 * frame. Meting answers with an uncacheable redirect to the image, so the track keeps
 * the final address: the cached image, with no further request to the API.
 */
async function preloadStartCover(list: Playlist, album: boolean) {
  const track = list[pickStart(list, album)];
  if (!track?.cover || startCover) return;
  const res = await fetch(track.cover);
  await res.body?.cancel();
  const image = new Image();
  image.src = res.url;
  await image.decode();
  startCover = image;
  track.cover = res.url;
}

/**
 * Fetch what opening the player needs (APlayer's code and styles, the playlist,
 * and the opening track's cover), so a click only builds the player.
 */
export function warmUp() {
  const el = document.querySelector<HTMLElement>('[data-global-music]');
  if (!el || globalPlayer || el.dataset.state) return;
  const conn = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  if (conn?.saveData || /2g/.test(conn?.effectiveType ?? '')) return;
  loadAPlayer().catch(() => {});
  if (!load(WARM_UP_PAUSED)) {
    coverWarmup ??= getGlobalList(el).then((list) => preloadStartCover(list, el.dataset.type === 'album')).catch(() => { coverWarmup = undefined; });
  }
}

function connectPlayback(player: Player) {
  const lrc = player.lrc;
  if (lrc) bindLyricClock(player, () => lrc.current, () => lrc.update());
}

export async function initGlobal() {
  const el = document.querySelector<HTMLElement>('[data-global-music]');
  if (!el || globalPlayer || el.dataset.state) return;
  el.dataset.state = 'loading';
  const trigger = el.querySelector<HTMLButtonElement>('[data-music-start]');
  if (trigger) trigger.disabled = true;
  try {
    const [Ctor, list] = await Promise.all([loadAPlayer(), getGlobalList(el)]);
    const album = el.dataset.type === 'album';
    const start = pickStart(list, album);
    // APlayer builds the fixed player in mini mode. Suppress its setup transitions.
    el.classList.add('ap-init');
    globalPlayer = new Ctor({
      container: el,
      fixed: true,
      autoplay: false,
      order: album ? 'list' : 'random',
      gapless: album || el.dataset.type === 'playlist',
      playOnSkip: true,
      preload: 'none',
      volume: 0.55,
      theme: 'var(--theme-color)',
      lrcType: 3,
      audio: [],
    });
    setupFixedLyrics(el, globalPlayer);
    // Start at the warmed cover without selecting and loading another track first.
    const playerList = globalPlayer.list;
    playerList.switch = () => {};
    playerList.add(list);
    delete (playerList as Partial<typeof playerList>).switch; // back to APlayer's own
    playerList.switch(start);
    labelControls(el);
    // Lyrics start off, and the LRC button turns them on when wanted.
    globalPlayer.lrc?.hide();
    connectPlayback(globalPlayer);
    trigger?.remove();
    // Resolve the tucked layout before hover can pull the cover into view.
    void el.offsetWidth;
    el.classList.remove('ap-init');
    el.querySelector<HTMLElement>('.aplayer-miniswitcher')?.click();
    el.dataset.state = 'ready';
  } catch (e) {
    el.classList.remove('ap-init');
    el.dataset.state = '';
    if (trigger) { trigger.disabled = false; trigger.setAttribute('aria-label', '音乐加载失败，点击重试'); }
    toast(e instanceof MetingRefusal ? `音乐服务：${e.message}` : '音乐加载失败，请稍后重试', 'error');
  }
}

let embedRevision = 0;
export async function initEmbeds() {
  const revision = ++embedRevision;
  pagePlayers.forEach((p) => p.destroy());
  pagePlayers = [];
  const embeds = [...document.querySelectorAll<HTMLElement>('[data-meting]')];
  if (!embeds.length) return;
  const aplayerReady = loadAPlayer();
  await Promise.all(
    embeds.map(async (el) => {
      try {
        // each embed carries the API itself, so it works without the floating player
        const [Ctor, audio] = await Promise.all([
          aplayerReady,
          fetchList(el.dataset.api!, el.dataset.server!, el.dataset.type!, el.dataset.id!),
        ]);
        if (!el.isConnected || revision !== embedRevision) return;
        el.textContent = '';
        delete el.dataset.failed;
        const p = new Ctor({ container: el, gapless: el.dataset.type === 'album' || el.dataset.type === 'playlist', playOnSkip: true, theme: 'var(--theme-color)', preload: 'none', listMaxHeight: `${EMBED_LIST_HEIGHT}px`, lrcType: 3, audio });
        labelControls(el);
        connectPlayback(p);
        pagePlayers.push(p);
      } catch (e) {
        if (!el.isConnected || revision !== embedRevision) return;
        el.dataset.failed = '';
        el.innerHTML = '<span></span>，<button type="button" class="hl-label">重试</button>';
        el.querySelector('span')!.textContent = e instanceof MetingRefusal ? `歌单加载失败：${e.message}` : '歌单加载失败';
        el.querySelector('button')?.addEventListener('click', () => initEmbeds(), { once: true });
      }
    }),
  );
}

/**
 * Fold the global player. An open playlist folds with it and comes back when
 * the player reopens (MusicPlayer.astro); `listFirst` closes the list for good
 * instead, leaving the player open.
 */
function collapseGlobal(listFirst: boolean) {
  const el = document.querySelector<HTMLElement>('#global-music.aplayer');
  if (!el) return;
  if (listFirst && !el.classList.contains('aplayer-narrow') && !el.querySelector('.aplayer-list')?.classList.contains('aplayer-list-hide')) {
    el.querySelector<HTMLElement>('.aplayer-icon-menu')?.click();
    return;
  }
  if (!el.classList.contains('aplayer-narrow')) el.querySelector<HTMLElement>('.aplayer-miniswitcher')?.click();
}

/** APlayer's SVG-only controls need names for keyboard and screen-reader users. */
function labelControls(el: HTMLElement) {
  const labels: Record<string, string> = {
    play: '播放', pause: '暂停', back: '上一首', forward: '下一首',
    volume: '音量', order: '播放顺序', loop: '循环模式', menu: '歌单', lrc: '歌词',
  };
  for (const [icon, label] of Object.entries(labels)) {
    el.querySelectorAll(`.aplayer-icon-${icon}`).forEach((b) => b.setAttribute('aria-label', label));
  }
  const toggle = el.querySelector<HTMLButtonElement>('.aplayer-miniswitcher button');
  toggle?.setAttribute('aria-label', '展开或收起音乐播放器');
}

// One-time listeners for the active player and page embeds.
document.addEventListener('click', (e) => {
  const target = e.target as Element | null;
  if (!target?.isConnected || target.closest('#global-music, [data-music-start]')) return;
  collapseGlobal(false);
});
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('dialog[open]')) return;
  if ((e.target as Element | null)?.closest?.('input, textarea, select, [contenteditable]')) return;
  collapseGlobal(true);
});
document.addEventListener('astro:before-swap', () => {
  ++embedRevision;
  pagePlayers.forEach((p) => p.destroy());
  pagePlayers = [];
});
