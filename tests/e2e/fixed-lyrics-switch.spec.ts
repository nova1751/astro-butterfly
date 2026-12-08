import { expect, test } from '@playwright/test';

test('tracks with immediate lyrics never flash a title or an empty floating lyric pill @mobile', async ({ page }) => {
  await page.route('**/switch-playlist', (route) => route.fulfill({
    json: ['One', 'Two'].map((name) => ({ name, url: 'data:audio/mpeg,', lrc: `/switch-${name}.lrc` })),
  }));
  let firstTrack = '';
  let finishLyrics!: () => void;
  const delayed = new Promise<void>((resolve) => { finishLyrics = resolve; });
  await page.route('**/switch-*.lrc', async (route) => {
    const name = new URL(route.request().url()).pathname.slice(8, -4);
    firstTrack ||= name;
    if (name !== firstTrack) await delayed;
    await route.fulfill({ body: `[00:00.00]${name} first line` });
  });
  await page.addInitScript(() => {
    document.addEventListener('DOMContentLoaded', () => {
      const root = document.querySelector<HTMLElement>('[data-global-music]');
      if (root) root.dataset.api = '/switch-playlist';
      else document.body.insertAdjacentHTML('beforeend',
        '<div id="global-music" data-global-music data-api="/switch-playlist"><button data-music-start>Open</button></div>');
    });
  });
  await page.goto('/');
  const player = page.locator('#global-music');
  const pill = player.locator('.aplayer-lrc');
  const current = pill.locator('.aplayer-lrc-current');
  await player.locator('[data-music-start]').click();
  await expect(player).toHaveAttribute('data-state', 'ready');
  await expect(player.locator('.aplayer-icon-order')).toHaveAttribute('aria-pressed', 'true');
  await player.locator('.aplayer-icon-lrc').click();
  await expect(current).toHaveText(/first line/);
  await expect(pill).toHaveCSS('opacity', '1');
  const original = await current.textContent();
  const skip = (direction: 'back' | 'forward') =>
    player.locator(`.aplayer-icon-${direction}`).first().evaluate((button: HTMLElement) => button.click());
  try {
    await skip('forward');
    // A delayed response may still contain a cue at zero: keep the whole pill hidden.
    const painted = await pill.evaluate(async (el) => {
      for (let i = 0; i < 4; i++) {
        await new Promise(requestAnimationFrame);
        const style = getComputedStyle(el);
        if (style.visibility === 'visible' && Number(style.opacity) > 0) return true;
      }
      return false;
    });
    expect(painted).toBe(false);
    await skip('back');
    await expect(current).toHaveText(original!);
    await skip('forward');
  } finally {
    finishLyrics();
  }
  await expect(current).toHaveText(firstTrack === 'One' ? 'Two first line' : 'One first line');
  await expect(pill).toHaveCSS('opacity', '1');
});
