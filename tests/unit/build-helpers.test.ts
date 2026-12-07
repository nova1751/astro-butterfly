import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { detectMermaid, pruneUnusedImagesInDist } from '../../src/lib/build-helpers';

const tempDirs: string[] = [];
function makeTempDir(prefix: string) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

describe('detectMermaid', () => {
  it('detects mermaid fences inside blockquotes, lists, and directives', async () => {
    const blockquoteDir = makeTempDir('mermaid-quote-');
    writeFileSync(join(blockquoteDir, 'quote.md'), '---\ntitle: q\n---\n\n> ```mermaid\n> graph TD\n> A-->B\n> ```\n');
    expect(await detectMermaid([blockquoteDir])).toBe(true);

    const listDir = makeTempDir('mermaid-list-');
    writeFileSync(join(listDir, 'list.md'), '- item\n\n  ~~~mermaid\n  graph TD\n  A-->B\n  ~~~\n');
    expect(await detectMermaid([listDir])).toBe(true);

    const directiveDir = makeTempDir('mermaid-dir-');
    writeFileSync(join(directiveDir, 'note.md'), ':::note\n```mermaid\ngraph TD\nA-->B\n```\n:::\n');
    expect(await detectMermaid([directiveDir])).toBe(true);
  });

  it('ignores prose mentions, frontmatter, and literal examples inside outer fences', async () => {
    const dir = makeTempDir('mermaid-none-');
    writeFileSync(
      join(dir, 'prose.md'),
      '---\ntitle: mermaid\ndescription: ```mermaid\n---\n\nInline `mermaid` mention.\n\n````md\n```mermaid\ngraph TD\nA-->B\n```\n````\n',
    );
    expect(await detectMermaid([dir])).toBe(false);
  });
});

describe('pruneUnusedImagesInDist', () => {
  it('prunes only unreferenced replaced originals and preserves manifest, svg, html, and standalone images', () => {
    const dist = makeTempDir('prune-dist-');
    const astro = join(dist, '_astro');
    mkdirSync(astro, { recursive: true });

    const files = [
      // Replaced original, unreferenced anywhere -> should be pruned
      'hero.AbCd1234.png',
      'hero.AbCd1234_2eeI1H.avif',
      // Replaced original, referenced only in .webmanifest -> must stay
      'icon.EfGh5678.png',
      'icon.EfGh5678_9abC12.avif',
      // Replaced original, referenced only in .svg -> must stay
      'photo.IjKl9012.jpg',
      'photo.IjKl9012_3deF45.webp',
      // Replaced original, referenced only in .rss -> must stay
      'rss-cover.YzAb1234.jpg',
      'rss-cover.YzAb1234_5cdE67.webp',
      // Replaced original, referenced only in .atom -> must stay
      'atom-cover.CdEf5678.png',
      'atom-cover.CdEf5678_9ghI01.avif',
      // Replaced original, referenced in HTML -> must stay
      'direct.MnOp3456.png',
      'direct.MnOp3456_6ghI78.avif',
      // Replaced original with non-ASCII name referenced URL-encoded -> must stay
      '截图.QrSt7890.png',
      '截图.QrSt7890_9jkL01.avif',
      // Standalone original with NO optimized sibling -> must stay even if unreferenced
      'standalone.UvWx1122.png',
    ];
    for (const f of files) writeFileSync(join(astro, f), 'x');

    writeFileSync(join(dist, 'manifest.webmanifest'), JSON.stringify({ icons: [{ src: '/_astro/icon.EfGh5678.png' }] }));
    writeFileSync(join(dist, 'diagram.svg'), '<svg><image href="/_astro/photo.IjKl9012.jpg" /></svg>');
    writeFileSync(join(dist, 'feed.rss'), '<rss><channel><item><enclosure url="/_astro/rss-cover.YzAb1234.jpg" /></item></channel></rss>');
    writeFileSync(join(dist, 'feed.atom'), '<feed><entry><link href="/_astro/atom-cover.CdEf5678.png" /></entry></feed>');
    writeFileSync(
      join(dist, 'index.html'),
      `<img src="/_astro/hero.AbCd1234_2eeI1H.avif"><img src="/_astro/direct.MnOp3456.png"><img src="/_astro/${encodeURIComponent('截图.QrSt7890.png')}">`,
    );

    const removed = pruneUnusedImagesInDist(dist);
    expect(removed).toEqual(['hero.AbCd1234.png']);
    expect(existsSync(join(astro, 'hero.AbCd1234.png'))).toBe(false);
    expect(existsSync(join(astro, 'hero.AbCd1234_2eeI1H.avif'))).toBe(true);
    expect(existsSync(join(astro, 'icon.EfGh5678.png'))).toBe(true);
    expect(existsSync(join(astro, 'photo.IjKl9012.jpg'))).toBe(true);
    expect(existsSync(join(astro, 'rss-cover.YzAb1234.jpg'))).toBe(true);
    expect(existsSync(join(astro, 'atom-cover.CdEf5678.png'))).toBe(true);
    expect(existsSync(join(astro, 'direct.MnOp3456.png'))).toBe(true);
    expect(existsSync(join(astro, '截图.QrSt7890.png'))).toBe(true);
    expect(existsSync(join(astro, 'standalone.UvWx1122.png'))).toBe(true);
  });
});
