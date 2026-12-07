import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { createMarkdownProcessor } from '@astrojs/markdown-remark';
import type { Code, Root } from 'mdast';
import remarkDirective from 'remark-directive';
import remarkMath from 'remark-math';
import { visit } from 'unist-util-visit';

const FRONTMATTER_RE = /^\uFEFF?---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/;
const REFERENCE_FILE_RE = /\.(?:html|css|js|mjs|xml|rss|atom|json|webmanifest|svg|txt)$/i;
const RAW_IMAGE_RE = /^(.+)\.(?:png|jpe?g)$/i;
const OPTIMIZED_IMAGE_RE = /\.(?:avif|webp|png|jpe?g)$/i;

/**
 * Scan Markdown sources using the real Remark/CommonMark parser to detect whether
 * any file contains an actual `mermaid` code block (including inside blockquotes,
 * lists, or directives), so Mermaid's ~5 MB runtime is omitted when unused without
 * false negatives or false positives on literal mentions.
 */
export async function detectMermaid(roots: string[] = ['source', 'src/content']): Promise<boolean> {
  const candidates: string[] = [];
  const stack = roots.filter(existsSync);
  while (stack.length) {
    const dir = stack.pop();
    if (!dir) continue;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) stack.push(full);
      else if (entry.name.endsWith('.md')) {
        const body = readFileSync(full, 'utf8').replace(FRONTMATTER_RE, '');
        if (body.includes('mermaid')) candidates.push(body);
      }
    }
  }
  if (!candidates.length) return false;

  let found = false;
  const processor = await createMarkdownProcessor({
    syntaxHighlight: false,
    remarkPlugins: [
      remarkMath,
      remarkDirective,
      () => (tree: Root) => {
        visit(tree, 'code', (node: Code) => {
          if (node.lang === 'mermaid') found = true;
        });
      },
    ],
  });
  for (const body of candidates) {
    await processor.render(body);
    if (found) return true;
  }
  return false;
}

/**
 * Remove unreferenced Vite original PNG/JPG assets in `dist/_astro/` that have
 * proven Astro-optimized derivatives (`<base>_<transformHash>.<ext>`).
 *
 * Double safeguard:
 * 1. Only considers originals with an optimized sibling in `_astro/`.
 * 2. Scans all generated text outputs (including `.webmanifest` and `.svg`) for
 *    both raw and URL-encoded filename references before deleting.
 */
export function pruneUnusedImagesInDist(distDir: string): string[] {
  const assetDir = join(distDir, '_astro');
  if (!existsSync(assetDir)) return [];

  const assetFiles = readdirSync(assetDir);
  const candidates = assetFiles.filter((file) => {
    const match = file.match(RAW_IMAGE_RE);
    if (!match) return false;
    const prefix = `${match[1]}_`;
    return assetFiles.some((other) => other !== file && other.startsWith(prefix) && OPTIMIZED_IMAGE_RE.test(other));
  });
  if (!candidates.length) return [];

  const corpus: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (REFERENCE_FILE_RE.test(entry.name)) corpus.push(readFileSync(full, 'utf8'));
    }
  };
  walk(distDir);
  const text = corpus.join('\n');

  const removed: string[] = [];
  for (const file of candidates) {
    if (!text.includes(file) && !text.includes(encodeURIComponent(file))) {
      rmSync(join(assetDir, file), { force: true });
      removed.push(file);
    }
  }
  return removed;
}
