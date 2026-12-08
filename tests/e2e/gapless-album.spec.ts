import { expect, test } from '@playwright/test';

type Start = { when: number; frames: number; rate: number };

declare global {
  interface Window { albumStarts?: Start[] }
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
      const starts: Start[] = [];
      window.albumStarts = starts;
      const original = AudioBufferSourceNode.prototype.start;
      AudioBufferSourceNode.prototype.start = function (...args) {
        original.apply(this, args);
        if (this.buffer) starts.push({ when: args[0] ?? 0, frames: this.buffer.length, rate: this.buffer.sampleRate });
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
    const starts = await page.evaluate(() => window.albumStarts?.slice(0, 3) ?? []);
    expect(starts).toHaveLength(3);
    for (const [index, current] of starts.slice(1).entries()) {
      const previous = starts[index]!;
      expect(current.rate).toBe(previous.rate);
      expect(Math.round(current.when * current.rate) - Math.round(previous.when * previous.rate)).toBe(previous.frames);
    }
  });
}
