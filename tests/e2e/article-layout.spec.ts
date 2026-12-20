import { expect, test, type Page } from '@playwright/test';

async function expectNoOverflow(page: Page) {
  expect(await page.evaluate(() => {
    const root = document.documentElement;
    return root.scrollWidth - root.clientWidth;
  })).toBe(0);
}

test('article tooltips stay in the column across viewport changes @mobile', async ({ page, isMobile }) => {
  await page.goto('/posts/4d5e6f70/');
  await page.evaluate(() => document.fonts.ready);
  const trigger = page.locator('.bubble-content').filter({ hasText: 'Astro' }).first();
  const bubble = trigger.locator('+ .bubble-notation .bubble-item');
  await expect(bubble).toBeHidden();
  await expectNoOverflow(page);
  if (isMobile) await trigger.tap();
  else await trigger.focus();
  await expect(bubble).toBeVisible();
  for (const width of [412, 320, 768, 1280, 393]) {
    await page.setViewportSize({ width, height: 900 });
    await expect.poll(() => bubble.evaluate((el) => {
      const tip = el.getBoundingClientRect();
      const article = el.closest('#article-container')!.getBoundingClientRect();
      return tip.width > 0 && tip.left >= article.left && tip.right <= article.right;
    })).toBe(true);
    await expectNoOverflow(page);
  }
  await page.keyboard.press('Escape');
  await expect(bubble).toBeHidden();
  await expectNoOverflow(page);
});

test('wide diagrams scroll locally and fullscreen stays outside the drawing @mobile', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 850 });
  await page.goto('/posts/2b3c4d5e/');
  const diagram = page.locator('.mermaid-diagram').first();
  await diagram.scrollIntoViewIfNeeded();
  const chart = diagram.locator('.mermaid-viewport');
  await expect(chart).toBeVisible();
  await expect(chart).toHaveAttribute('tabindex', '0');
  await expect(chart).toHaveAttribute('data-scrollable', '');
  expect(await chart.evaluate((el) => {
    el.scrollLeft = el.scrollWidth;
    return el.scrollLeft > 0 && el.getBoundingClientRect().bottom <=
      el.parentElement!.querySelector('button')!.getBoundingClientRect().top;
  })).toBe(true);
  await expectNoOverflow(page);
  await diagram.getByRole('button', { name: '全屏查看图表' }).click();
  await expect(page.locator('dialog.mermaid-modal[open] svg').first()).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('dialog.mermaid-modal')).toBeHidden();
});

test('pinch zoom follows the fingers and continues as a one-finger pan @mobile', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'Requires a touch viewport');
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto('/posts/2b3c4d5e/');
  const diagram = page.locator('.mermaid-diagram').first();
  await diagram.scrollIntoViewIfNeeded();
  await diagram.getByRole('button', { name: '全屏查看图表' }).tap();
  const stage = page.locator('.mermaid-modal-stage');
  const svg = stage.locator(':scope > svg');
  await expect(svg).toBeVisible();
  const scale = page.locator('.mermaid-modal-scale');
  const box = (await stage.boundingBox())!;
  const x = Math.round(box.x + box.width / 2);
  const y = Math.round(box.y + box.height / 2);
  const client = await page.context().newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd' | 'touchCancel', ...offsets: number[]) =>
    client.send('Input.dispatchTouchEvent', {
      type, touchPoints: offsets.map((dx, id) => ({ x: x + dx, y, id })),
    });
  const point = (dx: number) => svg.evaluate((el, p) => {
    const matrix = (el as SVGSVGElement).getScreenCTM()!;
    return new DOMPoint(p.x, p.y).matrixTransform(matrix.inverse()).x;
  }, { x: x + dx, y });
  const anchor = await point(0);
  await touch('touchStart', -40, 40);
  await touch('touchMove', -60, 100);
  await expect(scale).toHaveText('200%');
  expect(Math.abs(await point(20) - anchor)).toBeLessThan(1);
  await touch('touchEnd', -60);
  await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + 130, y, id: 1 }] });
  await expect.poll(async () => Math.abs(await point(50) - anchor)).toBeLessThan(1);
  await expect(scale).toHaveText('200%');
  await touch('touchEnd');
  await touch('touchStart', -60, 60);
  await touch('touchMove', -30, 30);
  await expect(scale).toHaveText('100%');
  await touch('touchCancel');
  await touch('touchStart', -10, 10);
  await touch('touchMove', -90, 90);
  await expect(scale).toHaveText('500%');
  await touch('touchEnd');
  await page.locator('[data-zoom="reset"]').tap();
  await expect(scale).toHaveText('100%');
  expect(await page.evaluate(() => window.visualViewport?.scale)).toBe(1);
  await page.locator('[data-zoom="close"]').tap();
  await expect(stage).toBeHidden();
});

test('Mermaid labels fit their measured SVG boxes @mobile', async ({ page }) => {
  await page.goto('/posts/2b3c4d5e/');
  const diagrams = page.locator('.mermaid-diagram:visible');
  await expect(diagrams.first()).toBeAttached();
  let checked = 0;
  for (const diagram of await diagrams.all()) {
    await diagram.scrollIntoViewIfNeeded();
    await expect(diagram.locator('.mermaid-viewport > svg')).toBeVisible();
    const labels = await diagram.locator('foreignObject').evaluateAll((boxes) =>
      boxes.filter((box) => box.textContent?.trim()).map((box) => {
        const content = box.firstElementChild as HTMLElement;
        return {
          text: box.textContent,
          height: content.offsetHeight,
          available: Number(box.getAttribute('height')),
          wordBreak: getComputedStyle(content).wordBreak,
        };
      }),
    );
    for (const label of labels) {
      expect(label.height, label.text ?? '').toBeLessThanOrEqual(label.available + 1);
      expect(label.wordBreak).toBe('normal');
    }
    checked += labels.length;
  }
  expect(checked).toBeGreaterThan(0);
});
