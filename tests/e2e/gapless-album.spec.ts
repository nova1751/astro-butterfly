import { expect, test } from '@playwright/test';

type StreamSummary = { trackIds: number[]; ended: number[]; resetsAfterStart: number };

declare global {
  interface Window { albumStream?: StreamSummary }
}

function wav(frames: number) {
  const rate = 44100;
  const buffer = Buffer.alloc(44 + frames * 2);
  buffer.write('RIFF'); buffer.writeUInt32LE(buffer.length - 8, 4); buffer.write('WAVEfmt ', 8);
  buffer.writeUInt32LE(16, 16); buffer.writeUInt16LE(1, 20); buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(rate, 24); buffer.writeUInt32LE(rate * 2, 28);
  buffer.writeUInt16LE(2, 32); buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36); buffer.writeUInt32LE(frames * 2, 40);
  return buffer;
}

for (const type of ['playlist', 'album']) {
  test(`${type} embeds schedule adjacent tracks on the same audio frame @mobile`, async ({ page }) => {
    await page.addInitScript(() => {
      const summary: StreamSummary = { trackIds: [], ended: [], resetsAfterStart: 0 };
      window.albumStream = summary;
      const original = MessagePort.prototype.postMessage;
      MessagePort.prototype.postMessage = function (message: unknown, ...rest: unknown[]) {
        if (message && typeof message === 'object') {
          const msg = message as { type?: string; trackId?: number };
          if (msg.type === 'push' && typeof msg.trackId === 'number') {
            if (!summary.trackIds.includes(msg.trackId)) summary.trackIds.push(msg.trackId);
          } else if (msg.type === 'endTrack' && typeof msg.trackId === 'number') {
            summary.ended.push(msg.trackId);
          } else if (msg.type === 'reset' && summary.trackIds.length > 0) {
            summary.resetsAfterStart++;
          }
        }
        return (original as (...args: unknown[]) => void).call(this, message, ...rest);
      };
    });
    // The starter theme has no music page. Insert the markup produced by its music directive.
    await page.route((url) => url.pathname === '/', async (route) => {
      const response = await route.fetch();
      const embed = `<div data-meting data-api="/test-album/list" data-type="${type}" data-server="netease" data-id="fixture"></div>`;
      await route.fulfill({ response, body: (await response.text()).replace('</body>', embed + '</body>') });
    });
    const tracks = [50013, 63127, 77249].map((frames, index) => ({
      lrc: 'data:text/plain,' + encodeURIComponent(`[00:00]${'A long opening line '.repeat(12)}\n[00:01]playing gypsy`),
      frames, name: `Part ${index + 1}`, album: 'Continuous', url: `/test-album/${index}.wav`,
    }));
    await page.route('**/test-album/list', (route) => route.fulfill({ json: tracks }));
    for (const track of tracks) {
      await page.route('**' + track.url, (route) => route.fulfill({ contentType: 'audio/wav', body: wav(track.frames) }));
    }
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    const player = page.locator(`[data-meting][data-type="${type}"]`).first();
    await expect(player.locator('.aplayer-icon-order')).toHaveAttribute('aria-pressed', 'false');
    const lyric = player.locator('.aplayer-lrc');
    await expect(lyric.locator('p').nth(1)).toHaveText('playing gypsy');
    const fitsBothRows = await lyric.evaluate((viewport) => {
      const rows = viewport.querySelectorAll('p');
      return rows[0]!.getBoundingClientRect().top >= viewport.getBoundingClientRect().top - 0.5 &&
        rows[1]!.getBoundingClientRect().bottom <= viewport.getBoundingClientRect().bottom + 0.5;
    });
    expect(fitsBothRows).toBe(true);
    await player.locator('.aplayer-button').click();
    await expect(player.locator('.aplayer-title')).toHaveText('Part 3');
    await expect.poll(() => page.evaluate(() => {
      const track = navigator.mediaSession.metadata;
      return [track?.title, track?.album];
    })).toEqual(['Part 3', 'Continuous']);
    const stream = await page.evaluate(() => window.albumStream);
    expect(stream?.trackIds.slice(0, 3)).toHaveLength(3);
    expect(stream?.ended.slice(0, 2)).toEqual(stream?.trackIds.slice(0, 2));
    expect(stream?.resetsAfterStart).toBe(0);
  });
}

test('media keys leave pointer focus quiet on the seek bar and music page', async ({ page }) => {
  await page.route((url) => url.pathname === '/', async (route) => {
    const response = await route.fetch();
    const embed = '<div data-meting data-api="/focus-list" data-type="playlist" data-server="netease" data-id="fixture"></div>';
    await route.fulfill({ response, body: (await response.text()).replace('</main>', embed + '</main>') });
  });
  const tracks = ['First', 'Second'].map((name) => ({ name, artist: 'Artist', url: '/focus-test.wav' }));
  await page.route('**/focus-list', (route) => route.fulfill({ json: tracks }));
  await page.route('**/focus-test.wav', (route) => route.fulfill({ contentType: 'audio/wav', body: wav(44100 * 12) }));
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  const player = page.locator('[data-meting][data-type="playlist"]').first();
  const slider = player.getByRole('slider').first();
  await slider.scrollIntoViewIfNeeded();
  const bounds = (await slider.boundingBox())!;
  await page.mouse.move(bounds.x + 10, bounds.y + bounds.height / 2);
  await page.mouse.down();
  await page.mouse.move(bounds.x + 50, bounds.y + bounds.height / 2, { steps: 3 });
  await page.mouse.up();
  const shell = page.locator('#main-content');
  for (const focus of [slider, shell]) {
    if (focus === shell) await player.locator('li').first().click({ position: { x: 4, y: 8 } });
    await expect(focus).toBeFocused();
    const y = await page.evaluate(() => scrollY);
    for (const key of ['MediaTrackNext', 'MediaTrackPrevious', 'MediaPlayPause']) {
      await page.keyboard.press(key);
      await expect(focus).toBeFocused();
      await expect(focus).toHaveCSS('outline-style', 'none');
    }
    expect(await page.evaluate(() => scrollY)).toBe(y);
  }
  await slider.click();
  await page.keyboard.press('ArrowRight');
  await expect(slider).toHaveCSS('outline-style', 'solid');
  await slider.click();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Shift+Tab');
  await expect(slider).toBeFocused();
  await page.keyboard.press('MediaTrackNext');
  await expect(slider).toHaveCSS('outline-style', 'solid');

  // Observe the browser's real window blur/focus events, including the same
  // element regaining focus when the user returns to the music tab.
  const context = page.context();
  const client = await context.newCDPSession(page);
  await client.send('Emulation.setFocusEmulationEnabled', { enabled: false });
  const otherTab = await context.newPage();
  const otherClient = await context.newCDPSession(otherTab);
  await otherClient.send('Emulation.setFocusEmulationEnabled', { enabled: false });
  await page.bringToFront();
  for (const outline of ['none', 'solid']) {
    await slider.click();
    await page.keyboard.press(outline === 'solid' ? 'ArrowRight' : 'Control+ArrowRight');
    await page.keyboard.press('MediaTrackNext');
    await expect(slider).toHaveCSS('outline-style', outline);
    await otherTab.bringToFront();
    await expect.poll(() => page.evaluate(() => document.hasFocus())).toBe(false);
    await page.bringToFront();
    await expect(slider).toBeFocused();
    await expect(slider).toHaveCSS('outline-style', outline);
    await page.keyboard.press('MediaTrackPrevious');
    await expect(slider).toHaveCSS('outline-style', outline);
  }
  await otherTab.close();
});

test('embedded playlist can be folded, reopened and selected @mobile', async ({ page, isMobile }) => {
  if (isMobile) await page.setViewportSize({ width: 320, height: 812 });
  const songs = Array.from({ length: 12 }, (_, i) => ({ name: `Track ${i + 1}`, artist: 'Test artist', url: '/track.wav' }));
  await page.route((url) => url.pathname === '/', async (route) => {
    const response = await route.fetch();
    const embed = '<div class="music-embed" data-meting data-type="playlist" data-api="/test-playlist" data-server="netease" data-id="fixture"></div>';
    await route.fulfill({ response, body: (await response.text()).replace('</body>', embed + '</body>') });
  });
  await page.route((url) => url.pathname === '/test-playlist', (route) => route.fulfill({ json: songs }));
  await page.route('**/track.wav', (route) => route.fulfill({ contentType: 'audio/wav', body: wav(44100 * 5) }));
  await page.goto('/', { waitUntil: 'domcontentloaded' });

  const player = page.locator('[data-meting][data-type="playlist"]').first();
  const menu = player.locator('.aplayer-icon-menu');
  const list = player.locator('.aplayer-list');
  const toggle = () => isMobile ? menu.tap() : menu.click();

  const order = player.locator('.aplayer-icon-order');
  const loop = player.locator('.aplayer-icon-loop');
  await expect(order).toBeVisible();
  await expect(loop).toBeVisible();
  const clock = (await player.locator('.aplayer-time-inner').boundingBox())!;
  for (const control of [order, loop, menu]) {
    const button = (await control.boundingBox())!;
    expect(Math.abs(button.y + button.height / 2 - clock.y - clock.height / 2)).toBeLessThan(3);
  }
  await expect(menu).toHaveAttribute('aria-expanded', 'true');
  if (isMobile) {
    await expect(list).toHaveCSS('height', '300px');
    const target = (await menu.boundingBox())!;
    expect(Math.min(target.width, target.height)).toBeGreaterThanOrEqual(24);
    await order.tap();
    await expect(order).toHaveAttribute('aria-pressed', 'true');
    const originalLoop = await loop.getAttribute('aria-label');
    await loop.tap();
    await expect(loop).not.toHaveAttribute('aria-label', originalLoop!);
    const seek = (await player.getByRole('slider').first().boundingBox())!;
    expect(seek.width).toBeGreaterThanOrEqual(48);
  }
  await toggle();
  await expect(menu).toHaveAttribute('aria-expanded', 'false');
  await expect(list).toBeHidden();
  await toggle();
  await expect(menu).toHaveAttribute('aria-expanded', 'true');
  const secondTrack = list.getByRole('button', { name: 'Track 2 — Test artist', exact: true });
  if (isMobile) await secondTrack.tap();
  else await secondTrack.click();
  await expect(player.locator('.aplayer-title')).toHaveText('Track 2');
});
