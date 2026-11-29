type Cue = [time: number, text: string];

export type FixedLyricsPlayer = {
  audio: HTMLAudioElement;
  list: { audios: { lrc?: string }[] };
  lrc: { current: Cue[]; switch: (index: number) => void; update: (time?: number) => void };
  on: (event: string, callback: () => void) => void;
};

const MAX_LYRIC_GAP_SECONDS = 3;

export function parseLyrics(source: string): Cue[] {
  const cues = new Map<number, string>([[0, '']]);
  for (const line of source.split(/\r?\n/)) {
    const stamps = [...line.matchAll(/\[(\d+):(\d{2})(\.\d{1,3})?\]/g)];
    const text = line.replace(/\[\d+:\d{2}(?:\.\d{1,3})?\]|<\d+:\d{2}(?:\.\d{1,3})?>/g, '').trim();
    for (const [, minutes, seconds, fraction = ''] of stamps) {
      const time = Number(minutes) * 60 + Number(seconds + fraction);
      // Some files include a second, empty entry at the same timestamp.
      if (text || !cues.has(time)) cues.set(time, text);
    }
  }
  const sorted = [...cues].sort(([a], [b]) => a - b);
  // Measure silence from the first empty cue, even if more empty cues follow.
  const changes = sorted.filter(([, text], i) => text || i === 0 || sorted[i - 1][1]);
  return changes.filter(([start, text], i) => {
    if (text || i === 0 || i === changes.length - 1) return true;
    return changes[i + 1][0] - start > MAX_LYRIC_GAP_SECONDS;
  });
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
  let request: AbortController | undefined;

  function update(time = player.audio.currentTime, slide = !player.audio.seeking) {
    if (!slide) contents.classList.remove('aplayer-lrc-sliding');
    const index = cues.findLastIndex(([start]) => time >= start);
    if (index === current) return;
    const adjacentLyrics = Math.abs(index - current) === 1 && Boolean(cues[current]?.[1] && cues[index]?.[1]);
    contents.classList.toggle('aplayer-lrc-sliding', slide && adjacentLyrics);
    lines[current]?.classList.remove('aplayer-lrc-current');
    lines[index]?.classList.add('aplayer-lrc-current');
    contents.style.transform = `translateY(${-16 * Math.max(index, 0)}px)`;
    current = index;
  }

  function render(next: Cue[]) {
    cues = next;
    player.lrc.current = next;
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
    const url = player.list.audios[index]?.lrc;
    const cached = url && cache.get(url);
    render(cached || []);
    if (!url || url === 'data:text/plain,' || cached) return;
    request = new AbortController();
    const { signal } = request;
    void fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]) })
      .then(async (response) => {
        if (!response.ok) return;
        const text = await response.text();
        if (signal.aborted) return;
        const next = parseLyrics(text);
        cache.set(url, next);
        render(next);
      })
      .catch(() => { /* A failed lyric request leaves playback running. */ });
  };
  const snapToPlaybackTime = () => update(player.audio.currentTime, false);
  player.on('seeking', snapToPlaybackTime);
  player.on('seeked', snapToPlaybackTime);
  player.on('listclear', () => { request?.abort(); render([]); });
  player.on('destroy', () => request?.abort());
}
