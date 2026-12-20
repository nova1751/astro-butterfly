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
