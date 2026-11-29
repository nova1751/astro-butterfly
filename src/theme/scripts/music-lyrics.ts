type Cue = [time: number, text: string];

export type FixedLyricsPlayer = {
  audio: HTMLAudioElement;
  list: { audios: { name?: string; artist?: string; lrc?: string }[] };
  lrc: { current: Cue[]; switch: (index: number) => void; update: (time?: number) => void };
  on: (event: string, callback: () => void) => void;
};

export function parseLyrics(source: string): Cue[] {
  const cues = new Map<number, string>();
  for (const line of source.split(/\r?\n/)) {
    const stamps = [...line.matchAll(/\[(\d+):(\d{2})(\.\d{1,3})?\]/g)];
    const text = line.replace(/\[\d+:\d{2}(?:\.\d{1,3})?\]|<\d+:\d{2}(?:\.\d{1,3})?>/g, '').trim();
    if (!text) continue;
    for (const [, minutes, seconds, fraction = ''] of stamps) {
      const time = Number(minutes) * 60 + Number(seconds + fraction);
      cues.set(time, text);
    }
  }
  return [...cues].sort(([a], [b]) => a - b);
}

/** Keep APlayer's controls and playback clock, with a separate fixed-player lyric viewport. */
export function setupFixedLyrics(root: HTMLElement, player: FixedLyricsPlayer) {
  const contents = root.querySelector<HTMLElement>('.aplayer-lrc-contents')!;
  const viewport = document.createElement('div');
  viewport.className = 'aplayer-lrc-viewport';
  contents.before(viewport);
  viewport.append(contents);
  const cache = new Map<string, Cue[]>();
  let cues: Cue[] = [];
  let lines: HTMLParagraphElement[] = [];
  let current = -1;
  let firstLyricIndex = 0;
  let request: AbortController | undefined;

  function update(time = player.audio.currentTime, slide = !player.audio.seeking) {
    if (!slide) contents.classList.remove('aplayer-lrc-sliding');
    const index = cues.findLastIndex(([start]) => time >= start);
    if (index === current) return;
    const adjacentLyrics = current >= firstLyricIndex && index >= firstLyricIndex && Math.abs(index - current) === 1;
    contents.classList.toggle('aplayer-lrc-sliding', slide && adjacentLyrics);
    lines[current]?.classList.remove('aplayer-lrc-current');
    lines[index]?.classList.add('aplayer-lrc-current');
    contents.style.transform = `translateY(${-16 * Math.max(index, 0)}px)`;
    current = index;
  }

  function render(next: Cue[], title = '') {
    const showTitle = Boolean(title) && (!next.length || next[0][0] > 0);
    firstLyricIndex = showTitle ? 1 : 0;
    cues = showTitle ? [[0, title], ...next] : next;
    player.lrc.current = cues;
    current = -1;
    contents.classList.remove('aplayer-lrc-sliding');
    contents.style.transform = '';
    lines = cues.map(([, text]) => {
      const line = document.createElement('p');
      line.textContent = text;
      return line;
    });
    contents.replaceChildren(...lines);
    update(player.audio.currentTime, false);
  }

  player.lrc.update = update;
  player.lrc.switch = (index) => {
    request?.abort();
    const track = player.list.audios[index];
    const artist = track?.artist?.trim();
    // APlayer fills absent artist metadata with this placeholder.
    const title = [track?.name?.trim(), artist === 'Audio artist' ? '' : artist].filter(Boolean).join(' - ');
    const url = track?.lrc;
    const cached = url && cache.get(url);
    if (!url || url === 'data:text/plain,' || cached) {
      render(cached || [], title);
      return;
    }
    // Until the LRC arrives we cannot tell whether its first line starts at zero.
    render([]);
    request = new AbortController();
    const { signal } = request;
    void fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]) })
      .then(async (response) => {
        if (!response.ok) throw new Error(`Lyrics request failed: ${response.status}`);
        const text = await response.text();
        if (signal.aborted) return;
        const next = parseLyrics(text);
        cache.set(url, next);
        render(next, title);
      })
      .catch(() => {
        if (!signal.aborted) render([], title);
      });
  };
  const snapToPlaybackTime = () => update(player.audio.currentTime, false);
  player.on('seeking', snapToPlaybackTime);
  player.on('seeked', snapToPlaybackTime);
  player.on('listclear', () => { request?.abort(); render([]); });
  player.on('destroy', () => request?.abort());
}
