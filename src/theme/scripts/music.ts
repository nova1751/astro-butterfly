/**
 * Lightweight entry for the music player. Defers the runtime (lyrics, Meting,
 * APlayer) until the visitor opens, focuses or hovers the player, or visits a music embed
 * page.
 */
let runtime: Promise<typeof import('./music-runtime')> | undefined;
const loadRuntime = () => (runtime ??= import('./music-runtime'));

function warmOnIntent(event: Event) {
  if ((event.target as Element).closest?.('[data-music-start]')) void loadRuntime().then((m) => m.warmUp());
}

let started = false;

export function initMusic() {
  if (!started) {
    started = true;
    document.addEventListener('click', (e) => {
      if ((e.target as Element).closest('[data-music-start]')) void loadRuntime().then((m) => m.initGlobal());
    });
    document.addEventListener('pointerover', warmOnIntent);
    document.addEventListener('focusin', warmOnIntent);
  }
  if (document.querySelector('[data-meting]') || runtime) {
    void loadRuntime().then((m) => m.initEmbeds());
  }
}
