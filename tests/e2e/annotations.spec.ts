import { createHash } from 'node:crypto';
import { test, expect, type Page } from '@playwright/test';

const POST = '/posts/1a2b3c4d/';
const ENV = 'https://twikoo.test/';

interface Stored {
  id: string;
  nick: string;
  avatar: string;
  comment: string;
  created: number;
  url: string;
  pid?: string;
  rid?: string;
  ruser?: string;
  replies?: Stored[];
}

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');

async function fakeTwikoo(page: Page) {
  const comments: Stored[] = [];
  const submits: Record<string, unknown>[] = [];
  // The theme ships without a Twikoo envId, so the build has annotations off: switch them on in the served page.
  await page.route(/\/posts\/[\w-]+\/$/, async (route) => {
    const response = await route.fetch();
    const pathname = new URL(route.request().url()).pathname;
    const html = (await response.text()).replace('id="article-container"', `id="article-container" data-anno-env="${ENV}" data-anno-path="${pathname}"`);
    await route.fulfill({ response, body: html });
  });
  await page.route(/twikoo\.test/, async (route) => {
    const body = route.request().postDataJSON() as Record<string, string>;
    if (body.event === 'COMMENT_SUBMIT') {
      submits.push(body);
      const parent = comments.find((c) => c.id === body.pid);
      const c: Stored = {
        id: `c${comments.length + 1}`,
        nick: body.nick,
        avatar: '',
        comment: body.comment,
        created: Date.now() + comments.length,
        url: body.url,
        pid: body.pid,
        rid: body.rid,
        ruser: parent?.nick,
      };
      comments.push(c);
      return route.fulfill({ json: { id: c.id, accessToken: 'tok' } });
    }
    if (body.event === 'COMMENT_GET') {
      const roots = comments
        .filter((c) => c.url === body.url && !c.rid)
        .map((r) => ({ ...r, replies: comments.filter((c) => c.rid === r.id) }));
      return route.fulfill({ json: { data: roots.reverse(), more: false, count: roots.length } });
    }
    if (body.event === 'GET_CONFIG') {
      return route.fulfill({ json: { config: { SHOW_EMOTION: 'true', EMOTION_CDN: 'https://emoji.test/text.json, https://emoji.test/img.json' } } });
    }
    return route.fulfill({ json: { data: [] } });
  });
  await page.route('https://emoji.test/*.json', (route) =>
    route.fulfill({
      json: route.request().url().endsWith('text.json')
        ? { 颜文字: { type: 'emoticon', container: [{ text: 'Hi', icon: '|´・ω・)ノ' }] } }
        : { 贴吧: { type: 'image', container: [{ text: 'tieba_laugh', icon: '<img src="https://emoji.test/tieba_laugh.png">' }] } },
    }),
  );
  await page.route(/\.(png|jpe?g|gif|webp|svg)(\?.*)?$|weavatar\.com|qlogo\.cn/, (route) =>
    route.request().url().includes('127.0.0.1') ? route.continue() : route.fulfill({ status: 200, contentType: 'image/png', body: PNG }),
  );
  return { comments, submits };
}

async function select(page: Page, text: string) {
  await page.evaluate((t) => {
    const walker = document.createTreeWalker(document.querySelector('#article-container')!, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const i = (n as Text).data.indexOf(t);
      if (i === -1 || n.parentElement!.closest('pre, code')) continue;
      (n.parentElement as HTMLElement).scrollIntoView({ block: 'center', behavior: 'instant' });
      const r = document.createRange();
      r.setStart(n, i);
      r.setEnd(n, i + t.length);
      getSelection()!.removeAllRanges();
      getSelection()!.addRange(r);
      return;
    }
    throw new Error(`text not found: ${t}`);
  }, text);
}

/** A phrase inside one plain text node of the first prose paragraph (the sample post opens with <strong>). */
const firstPhrase = (page: Page) =>
  page.evaluate(() => {
    for (const p of document.querySelectorAll('#article-container > p'))
      for (const n of p.childNodes) if (n.nodeType === Node.TEXT_NODE && (n.textContent ?? '').trim().length > 20) return n.textContent!.trim().slice(4, 14);
    throw new Error('no plain paragraph text');
  });

const highlightSize = (page: Page, name: string) =>
  page.evaluate((n) => (CSS.highlights.get(n) as Highlight | undefined)?.size ?? 0, name);

type Backend = Awaited<ReturnType<typeof fakeTwikoo>>;

const seed = (backend: Backend, id: string, quote: string, note = '早先的批注') =>
  backend.comments.push({
    id,
    nick: '读者',
    avatar: '',
    url: `${POST}#annotations`,
    created: backend.comments.length + 1,
    comment: `<blockquote data-anno="2" data-anno-prefix="" data-anno-suffix="" data-anno-start="0"><p>${quote}</p></blockquote><p>${note}</p>`,
  });

const clickHighlight = async (page: Page, phrase?: string) => {
  const box = await page.evaluate((p) => {
    const ranges = [...(CSS.highlights.get('anno') as Highlight)] as Range[];
    const r = p ? ranges.find((x) => x.toString().includes(p))! : ranges[0];
    (r.startContainer.parentElement as Element).scrollIntoView({ block: 'center', behavior: 'instant' });
    const b = r.getClientRects()[0];
    return { x: b.left + Math.min(8, b.width / 2), y: b.top + b.height / 2 };
  }, phrase);
  await page.mouse.click(box.x, box.y);
};

test('wide: floating rail beside article, edge tabs only when collapsed, full email, and preserved reply drafts', async ({ page, isMobile }) => {
  test.skip(isMobile, 'wide layout');
  const backend = await fakeTwikoo(page);
  await page.goto(POST);

  const entry = page.locator('[data-anno-btn]');
  await expect(entry).toBeAttached();

  const quote = await firstPhrase(page);
  await select(page, quote);
  await page.locator('.anno-trigger').click();

  // compact floating card appears beside the article
  const rail = page.locator('.anno-rail');
  await expect(rail).toHaveJSProperty('hidden', false);
  await expect(page.locator('#anno-panel')).toBeHidden();
  const draft = rail.locator('.anno-draft');
  await expect(draft.locator('.anno-quote')).toHaveText(quote);
  await expect(draft.locator('textarea')).toBeFocused();
  expect((await draft.boundingBox())!.width).toBeLessThanOrEqual(300);
  expect((await draft.boundingBox())!.x).toBeGreaterThan((await page.locator('#article-container').boundingBox())!.x);

  await draft.locator('textarea').fill('这里可以再展开讲讲');
  await draft.locator('input[name=nick]').fill('测试读者');
  await draft.locator('input[name=mail]').fill('reader@example.com');
  await draft.getByRole('button', { name: '发布批注' }).click();

  const thread = rail.locator('.anno-thread');
  await expect(thread).toHaveCount(1);
  await expect(thread.locator('.anno-quote')).toHaveText(quote);
  await expect(thread.locator('.anno-content').first()).toHaveText('这里可以再展开讲讲');
  await expect(entry).toHaveAttribute('aria-label', /查看 1 条批注/);
  expect(await highlightSize(page, 'anno')).toBe(1);

  // wide floating rail active: right-edge markers stay hidden so prose stays clean
  await expect(page.locator('.anno-markers')).toHaveJSProperty('hidden', true);

  // reply shows persistent target banner, full (unmasked) email, and survives background DOM mutations
  await thread.locator('[data-comment-id="c1"] .anno-actions').getByRole('button', { name: '回复' }).click();
  await expect(thread.locator('.anno-reply-to')).toHaveText('正在回复 @测试读者');
  const who = thread.locator('.anno-identity-summary');
  await expect(who).toContainText('测试读者');
  await expect(who).toContainText('reader@example.com');
  await expect(who).not.toContainText('r***@');

  const replyTextarea = thread.locator('.anno-reply-slot textarea');
  await replyTextarea.fill('同意');
  await page.evaluate(() => {
    const span = document.createElement('span');
    span.dataset.probe = '1';
    document.getElementById('article-container')!.append(span);
  });
  await page.waitForTimeout(450);
  await expect(replyTextarea).toHaveValue('同意');

  await thread.getByRole('button', { name: '回复', exact: true }).last().click();
  await expect(thread.locator('.anno-replies .anno-comment')).toHaveCount(1);
  expect(backend.submits[1]).toMatchObject({ pid: 'c1', rid: 'c1' });

  // collapsing the rail shows the right-edge marker dock; clicking it restores the rail and focuses the card
  // (the sample post's first paragraph sits near the top, where the rightside tools are still tucked away)
  await page.evaluate(() => scrollBy({ top: 400, behavior: 'instant' }));
  await expect(page.locator('html')).toHaveClass(/show-rightside/);
  await entry.click();
  await expect(rail).toHaveJSProperty('hidden', true);
  const marker = page.locator('.anno-marker');
  await expect(marker).toHaveCount(1);
  await expect(marker.locator('.anno-marker-count')).toHaveText('2');
  const mBox = (await marker.boundingBox())!;
  expect(Math.round(mBox.x + mBox.width)).toBe(1440);
  await marker.click();
  await expect(rail).toHaveJSProperty('hidden', false);
  await expect(thread).toHaveAttribute('data-active', '');

  // Escape unfocuses card; clicking highlight focuses it again
  await page.locator('body').press('Escape');
  await expect(thread).not.toHaveAttribute('data-active', '');
  await clickHighlight(page);
  await expect(thread).toHaveAttribute('data-active', '');
});

test('wide: clicking a card quote lines its text up with the card, and a later highlight click does not jump', async ({ page, isMobile }) => {
  test.skip(isMobile, 'wide layout');
  const backend = await fakeTwikoo(page);
  await page.goto(POST);
  // two phrases from plain text nodes far apart in the article
  const [early, late] = await page.evaluate(() => {
    const found: string[] = [];
    for (const p of document.querySelectorAll('#article-container > p'))
      for (const n of p.childNodes)
        if (n.nodeType === Node.TEXT_NODE && (n.textContent ?? '').trim().length > 20) found.push(n.textContent!.trim().slice(2, 12));
    return [found[0], found[found.length - 1]];
  });
  seed(backend, 'early', early, '前面的批注');
  seed(backend, 'late', late, '后面的批注');
  await page.reload();
  await expect(page.locator('.anno-rail [data-thread-id="late"]')).toBeVisible();

  const textTop = (phrase: string) =>
    page.evaluate((p) => {
      const r = ([...(CSS.highlights.get('anno') as Highlight)] as Range[]).find((x) => x.toString().includes(p))!;
      return r.getClientRects()[0].top;
    }, phrase);
  const quoteTop = async (id: string) => (await page.locator(`.anno-rail [data-thread-id="${id}"] .anno-quote`).boundingBox())!.y;
  const settled = async () => {
    let last = -1;
    await expect.poll(async () => {
      const y = await page.evaluate(() => scrollY);
      const still = y === last;
      last = y;
      return still;
    }, { intervals: [150] }).toBe(true);
  };

  // clicking the late card's quote brings its text level with the card in one click
  await page.locator('.anno-rail [data-thread-id="late"] .anno-quote').click();
  await settled();
  await expect.poll(async () => Math.abs((await textTop(late)) - (await quoteTop('late')))).toBeLessThanOrEqual(6);

  // clicking the early highlight keeps the article steady and scrolls the rail card beside it
  await page.evaluate((p) => {
    const r = ([...(CSS.highlights.get('anno') as Highlight)] as Range[]).find((x) => x.toString().includes(p))!;
    scrollBy({ top: r.getClientRects()[0].top - 220, behavior: 'instant' });
  }, early);
  const before = await textTop(early);
  const at = await page.evaluate((p) => {
    const b = ([...(CSS.highlights.get('anno') as Highlight)] as Range[]).find((x) => x.toString().includes(p))!.getClientRects()[0];
    return { x: b.left + Math.min(8, b.width / 2), y: b.top + b.height / 2 };
  }, early);
  await page.mouse.click(at.x, at.y);
  await settled();
  expect(Math.abs((await textTop(early)) - before)).toBeLessThanOrEqual(2);
  await expect(page.locator('.anno-rail [data-thread-id="early"]')).toHaveAttribute('data-active', '');
});

test('wide: margin cards scroll naturally with the page, stay steady when on-screen, and never creep on repeat clicks', async ({ page, isMobile }) => {
  test.skip(isMobile, 'wide layout');
  const backend = await fakeTwikoo(page);
  await page.goto(POST);
  const mid = await page.evaluate(() => {
    const found: string[] = [];
    for (const p of document.querySelectorAll('#article-container > p'))
      for (const n of p.childNodes)
        if (n.nodeType === Node.TEXT_NODE && (n.textContent ?? '').trim().length > 20) found.push(n.textContent!.trim().slice(2, 12));
    return found[Math.floor(found.length / 2)];
  });
  seed(backend, 'mid', mid, '中间的批注');
  await page.reload();
  const card = page.locator('.anno-rail [data-thread-id="mid"]');
  await expect(card).toBeVisible();
  const quote = card.locator('.anno-quote');
  const settled = async () => {
    let last = -1;
    await expect.poll(async () => {
      const y = await page.evaluate(() => Math.round(scrollY));
      const still = y === last;
      last = y;
      return still;
    }, { intervals: [150] }).toBe(true);
  };
  const textTop = () =>
    page.evaluate((p) => {
      const r = ([...(CSS.highlights.get('anno') as Highlight)] as Range[]).find((x) => x.toString().includes(p))!;
      return r.getClientRects()[0].top;
    }, mid);

  const vh = page.viewportSize()!.height;
  await page.evaluate((d) => scrollBy({ top: d, behavior: 'instant' }), (await quote.boundingBox())!.y - 260);
  await settled();
  const ySteady = await page.evaluate(() => scrollY);
  await quote.click();
  await expect(card).toHaveAttribute('data-active', '');
  await settled();
  expect(Math.abs((await page.evaluate(() => scrollY)) - ySteady)).toBeLessThanOrEqual(2);
  expect(Math.abs((await textTop()) - (await quote.boundingBox())!.y)).toBeLessThanOrEqual(4);

  await page.evaluate((d) => scrollBy({ top: d, behavior: 'instant' }), (await quote.boundingBox())!.y - (vh - 70));
  await settled();
  await quote.click();
  await settled();
  const centeredTop = await textTop();
  expect(centeredTop).toBeGreaterThan(vh * 0.2);
  expect(centeredTop).toBeLessThan(vh * 0.6);
  expect(Math.abs(centeredTop - (await quote.boundingBox())!.y)).toBeLessThanOrEqual(4);

  const y0 = await page.evaluate(() => scrollY);
  for (let k = 0; k < 3; k++) {
    await quote.click();
    await settled();
  }
  expect(Math.abs((await page.evaluate(() => scrollY)) - y0)).toBeLessThanOrEqual(2);

  await page.evaluate(() => scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }));
  await settled();
  expect((await card.boundingBox())!.y).toBeLessThan(0);
});

test('medium: docked right-edge drawer opens from a highlight and keeps overlapping annotations independent', async ({ page, isMobile }) => {
  test.skip(isMobile, 'desktop medium layout');
  await page.setViewportSize({ width: 1200, height: 900 });
  const backend = await fakeTwikoo(page);
  await page.goto(POST);
  const phrase = await firstPhrase(page);
  seed(backend, 'm1', phrase, '第一条');
  seed(backend, 'm2', phrase.slice(2, 8), '第二条，只针对中间几个字');
  seed(backend, 'orphan', '这句话已经被作者删掉了', '旧批注');
  await page.reload();

  await expect(page.locator('.anno-rail')).toHaveJSProperty('hidden', true);
  const marker = page.locator('.anno-marker');
  await expect(marker).toHaveCount(1);
  await expect(marker.locator('.anno-marker-count')).toHaveText('2');
  const mBox = (await marker.boundingBox())!;
  expect(Math.round(mBox.x + mBox.width)).toBe(1200);

  const articleBefore = (await page.locator('#article-container').boundingBox())!;
  await clickHighlight(page, phrase.slice(2, 8));
  const panel = page.locator('#anno-panel');
  await expect(panel).toBeVisible();
  await expect(panel).toHaveAttribute('data-focus', '');
  await expect(panel.locator('.anno-thread')).toHaveCount(2);
  await expect(panel.locator('.anno-thread').first()).toHaveAttribute('data-thread-id', 'm2');
  await expect(panel.locator('.anno-thread').first()).toHaveAttribute('data-active', '');

  // docked flush to the right viewport edge, compact width, zero layout shift on article
  await panel.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
  const pBox = (await panel.boundingBox())!;
  expect(Math.round(pBox.x + pBox.width)).toBe(1200);
  expect(pBox.width).toBeLessThanOrEqual(324);
  const articleAfter = (await page.locator('#article-container').boundingBox())!;
  expect(Math.abs(articleAfter.x - articleBefore.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(articleAfter.width - articleBefore.width)).toBeLessThanOrEqual(1);

  await panel.getByRole('button', { name: '全部 3 条' }).click();
  await expect(panel).not.toHaveAttribute('data-focus', '');
  await expect(panel.locator('.anno-thread')).toHaveCount(3);
  await expect(panel.getByRole('heading', { name: '原文已修改' })).toBeVisible();
  await expect(panel.locator('[data-thread-id="orphan"]')).toHaveAttribute('data-orphan', '');
});

test('medium: opening the drawer from a marker aligns text beside the card in one click across navbar flips', async ({ page, isMobile }) => {
  test.skip(isMobile, 'desktop medium layout');
  await page.setViewportSize({ width: 1200, height: 800 });
  const backend = await fakeTwikoo(page);
  await page.goto(POST);
  const mid = await page.evaluate(() => {
    const found: string[] = [];
    for (const p of document.querySelectorAll('#article-container > p'))
      for (const n of p.childNodes)
        if (n.nodeType === Node.TEXT_NODE && (n.textContent ?? '').trim().length > 20) found.push(n.textContent!.trim().slice(2, 12));
    return found[Math.floor(found.length / 2)];
  });
  seed(backend, 'mid', mid, '中间的批注');
  await page.reload();

  const settled = async () => {
    let last = -1;
    await expect
      .poll(
        async () => {
          const y = await page.evaluate(() => Math.round(scrollY));
          const still = y === last;
          last = y;
          return still;
        },
        { intervals: [150] },
      )
      .toBe(true);
  };
  const textTop = () =>
    page.evaluate(() => ([...(CSS.highlights.get('anno') as Highlight)][0] as Range).getClientRects()[0].top);

  const marker = page.locator('.anno-marker');
  await expect(marker).toHaveCount(1);
  await page.evaluate(() => {
    const m = document.querySelector('.anno-marker')!;
    scrollBy({ top: m.getBoundingClientRect().top - 360, behavior: 'instant' });
  });
  const yBeforeOpen = await page.evaluate(() => scrollY);
  await marker.click();
  const panel = page.locator('#anno-panel');
  await expect(panel).toBeVisible();
  const quote = panel.locator('[data-thread-id="mid"] .anno-quote');
  await settled();
  expect(Math.abs((await page.evaluate(() => scrollY)) - yBeforeOpen)).toBeLessThanOrEqual(2);

  await quote.click();
  await settled();
  await expect.poll(async () => Math.abs((await textTop()) - (await quote.boundingBox())!.y)).toBeLessThanOrEqual(4);

  await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
  await quote.click();
  await settled();
  await expect.poll(() => page.evaluate(() => Math.round(document.getElementById('anno-panel')!.getBoundingClientRect().top))).toBe(0);
  expect(Math.abs((await textTop()) - (await quote.boundingBox())!.y)).toBeLessThanOrEqual(4);
  const yAfterDown = await page.evaluate(() => scrollY);
  await quote.click();
  await settled();
  expect(Math.abs((await page.evaluate(() => scrollY)) - yAfterDown)).toBeLessThanOrEqual(2);

  await page.evaluate(() => scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }));
  await expect.poll(() => page.evaluate(() => Math.round(document.getElementById('anno-panel')!.getBoundingClientRect().top))).toBe(0);
  await quote.click();
  await settled();
  await expect.poll(() => page.evaluate(() => Math.round(document.getElementById('anno-panel')!.getBoundingClientRect().top))).toBe(60);
  expect(Math.abs((await textTop()) - (await quote.boundingBox())!.y)).toBeLessThanOrEqual(4);
});

test('wide: clicking a collapsed right-edge marker keeps its annotated line steady on screen even for a tall card', async ({ page, isMobile }) => {
  test.skip(isMobile, 'wide layout');
  await page.setViewportSize({ width: 1440, height: 900 });
  const backend = await fakeTwikoo(page);
  await page.addInitScript(() => localStorage.setItem('anno-rail-hidden', '1'));
  await page.goto(POST);
  const mid = await page.evaluate(() => {
    const found: string[] = [];
    for (const p of document.querySelectorAll('#article-container > p'))
      for (const n of p.childNodes)
        if (n.nodeType === Node.TEXT_NODE && (n.textContent ?? '').trim().length > 20) found.push(n.textContent!.trim().slice(2, 12));
    return found[Math.floor(found.length / 2)];
  });
  seed(backend, 'mid', mid, '主批注：长卡片测试');
  for (let i = 1; i <= 5; i++) {
    backend.comments.push({
      id: `mr${i}`,
      nick: `读者${i}`,
      avatar: '',
      url: `${POST}#annotations`,
      created: 100 + i,
      comment: `<p>第 ${i} 条回复：把卡片撑高，验证点收起的右侧标签绝不会拽动页面。</p>`,
      pid: i === 1 ? 'mid' : `mr${i - 1}`,
      rid: 'mid',
      ruser: i === 1 ? '读者' : `读者${i - 1}`,
    });
  }
  await page.reload();

  const marker = page.locator('.anno-marker');
  await expect(marker).toHaveCount(1);
  await page.evaluate(() => {
    const m = document.querySelector('.anno-marker')!;
    scrollBy({ top: m.getBoundingClientRect().top - 560, behavior: 'instant' });
  });
  await expect(page.locator('html')).toHaveClass(/show-rightside/);
  const mBox = (await marker.boundingBox())!;
  const leftHit = await page.evaluate(({ x, y }) => Boolean(document.elementFromPoint(x, y)?.closest('.anno-marker')), {
    x: mBox.x + 8,
    y: mBox.y + mBox.height / 2,
  });
  expect(leftHit).toBe(true);

  await page.evaluate(() => {
    const m = document.querySelector('.anno-marker')!;
    scrollBy({ top: m.getBoundingClientRect().top - 160, behavior: 'instant' });
  });
  const textTop = () =>
    page.evaluate(() => ([...(CSS.highlights.get('anno') as Highlight)][0] as Range).getClientRects()[0].top);
  const beforeTop = await textTop();
  const topBox = (await marker.boundingBox())!;
  await page.mouse.click(topBox.x + 8, topBox.y + topBox.height / 2);
  await expect(page.locator('.anno-rail')).toHaveJSProperty('hidden', false);
  await page.waitForTimeout(350);
  expect(Math.abs((await textTop()) - beforeTop)).toBeLessThanOrEqual(3);

  await page.evaluate(() => {
    const r = ([...(CSS.highlights.get('anno') as Highlight)][0] as Range).getClientRects()[0];
    scrollBy({ top: r.top - 660, behavior: 'instant' });
  });
  await page.locator('.anno-rail [data-thread-id="mid"] .anno-content').first().click();
  let lastY = -1;
  await expect
    .poll(
      async () => {
        const y = await page.evaluate(() => Math.round(scrollY));
        const still = y === lastY;
        lastY = y;
        return still;
      },
      { intervals: [150] },
    )
    .toBe(true);
  expect(await textTop()).toBeLessThan(460);
  const yCentered = await page.evaluate(() => scrollY);
  await page.locator('.anno-rail [data-thread-id="mid"] .anno-content').first().click();
  await page.waitForTimeout(250);
  expect(Math.abs((await page.evaluate(() => scrollY)) - yCentered)).toBeLessThanOrEqual(2);
});

test('wide: clicking a later card natively scrolls the rail to align without changing card gaps, and scrolling over the rail chains inner then outer', async ({ page, isMobile }) => {
  test.skip(isMobile, 'wide layout');
  const backend = await fakeTwikoo(page);
  await page.goto(POST);
  const p1 = await firstPhrase(page);
  seed(backend, 'multi', p1, '主批注：这段很有意思');
  for (let i = 1; i <= 6; i++) {
    backend.comments.push({
      id: `mr${i}`,
      nick: `读者${i}`,
      avatar: '',
      url: `${POST}#annotations`,
      created: 100 + i,
      comment: `<p>第 ${i} 条回复：验证所有回复默认展开、不折叠，点后面卡片只滚动批注栏不改间距，并支持先滚内层再滚外层。</p>`,
      pid: i === 1 ? 'multi' : `mr${i - 1}`,
      rid: 'multi',
      ruser: i === 1 ? '读者' : `读者${i - 1}`,
    });
  }
  seed(backend, 'next', p1.slice(1, 6), '同一处的第二条批注');
  seed(backend, 'third', p1.slice(2, 7), '同一处的第三条批注');
  seed(backend, 'gone', '一段已经不存在的旧原文', '孤儿批注');
  await page.reload();

  const c1 = page.locator('.anno-rail [data-thread-id="multi"]');
  const c2 = page.locator('.anno-rail [data-thread-id="next"]');
  const c3 = page.locator('.anno-rail [data-thread-id="third"]');
  await expect(c1).toBeVisible();
  await expect(c2).toBeVisible();
  await expect(c3).toBeVisible();
  await expect(c1.locator('.anno-replies .anno-comment')).toHaveCount(6);

  const initial = await page.evaluate((phrase) => {
    const r = ([...(CSS.highlights.get('anno') as Highlight)] as Range[]).find((x) => x.toString().includes(phrase))!.getClientRects()[0];
    const e1 = document.querySelector('.anno-rail [data-thread-id="multi"]')!;
    const e2 = document.querySelector('.anno-rail [data-thread-id="next"]')!;
    const e3 = document.querySelector('.anno-rail [data-thread-id="third"]')!;
    const b1 = e1.getBoundingClientRect();
    const b2 = e2.getBoundingClientRect();
    const b3 = e3.getBoundingClientRect();
    return {
      textY: r.top,
      q1Y: e1.querySelector('.anno-quote')!.getBoundingClientRect().top,
      gap12: Math.round(b2.top - b1.bottom),
      gap23: Math.round(b3.top - b2.bottom),
    };
  }, p1);
  expect(Math.abs(initial.textY - initial.q1Y)).toBeLessThanOrEqual(4);
  expect(initial.gap12).toBeGreaterThanOrEqual(8);
  expect(initial.gap23).toBeGreaterThanOrEqual(8);

  const orphanCheck = await page.evaluate(() => {
    const copy = document.querySelector('#post .post-copyright')!.getBoundingClientRect();
    const lastNormal = document.querySelector('.anno-rail [data-thread-id="third"]')!.getBoundingClientRect();
    const title = document.querySelector('.anno-rail .anno-orphans-title')!.getBoundingClientRect();
    const rail = document.querySelector<HTMLElement>('.anno-rail')!;
    const expectedTop = Math.max(Math.round(copy.top), Math.round(lastNormal.bottom + 20));
    return {
      topDiff: Math.abs(Math.round(title.top) - expectedTop),
      scrollable: rail.scrollHeight > rail.clientHeight,
    };
  });
  expect(orphanCheck.topDiff).toBeLessThanOrEqual(2);
  expect(orphanCheck.scrollable).toBe(false);

  await c2.locator('.anno-quote').click();
  await expect
    .poll(async () =>
      page.evaluate((phrase) => {
        const r = ([...(CSS.highlights.get('anno') as Highlight)] as Range[]).find((x) => x.toString().includes(phrase))!.getClientRects()[0];
        const q2 = document.querySelector('.anno-rail [data-thread-id="next"] .anno-quote')!.getBoundingClientRect();
        return Math.round(Math.abs(r.top - q2.top));
      }, p1.slice(1, 6)),
    )
    .toBeLessThanOrEqual(4);

  const aligned = await page.evaluate(() => {
    const railEl = document.querySelector<HTMLElement>('.anno-rail')!;
    const rail = railEl.getBoundingClientRect();
    const b1 = document.querySelector('.anno-rail [data-thread-id="multi"]')!.getBoundingClientRect();
    const b2 = document.querySelector('.anno-rail [data-thread-id="next"]')!.getBoundingClientRect();
    const b3 = document.querySelector('.anno-rail [data-thread-id="third"]')!.getBoundingClientRect();
    return {
      scrollTop: railEl.scrollTop,
      c1Top: b1.top,
      railTop: rail.top,
      gap12: Math.round(b2.top - b1.bottom),
      gap23: Math.round(b3.top - b2.bottom),
    };
  });
  expect(aligned.scrollTop).toBeGreaterThan(100);
  expect(aligned.c1Top).toBeLessThan(aligned.railTop);
  expect(Math.abs(aligned.gap12 - initial.gap12)).toBeLessThanOrEqual(1);
  expect(Math.abs(aligned.gap23 - initial.gap23)).toBeLessThanOrEqual(1);

  await page.locator('#post').click({ position: { x: 16, y: 16 } });
  await expect(c2).not.toHaveAttribute('data-active', '');
  await page.waitForTimeout(250);
  expect(Math.abs((await page.evaluate(() => document.querySelector<HTMLElement>('.anno-rail')!.scrollTop)) - aligned.scrollTop)).toBeLessThanOrEqual(2);

  await page.evaluate(() => scrollTo({ top: 320, behavior: 'instant' }));
  const railBox = await page.locator('.anno-rail').boundingBox();
  await page.mouse.move(railBox!.x + railBox!.width / 2, Math.max(railBox!.y + 80, 200));
  await page.mouse.wheel(0, -120);
  await expect.poll(() => page.evaluate(() => document.querySelector<HTMLElement>('.anno-rail')!.scrollTop)).toBeLessThan(aligned.scrollTop);
  expect(await page.evaluate(() => Math.round(scrollY))).toBe(320);

  for (let i = 0; i < 8; i++) await page.mouse.wheel(0, -250);
  await expect.poll(() => page.evaluate(() => document.querySelector<HTMLElement>('.anno-rail')!.scrollTop)).toBe(0);
  await expect.poll(() => page.evaluate(() => scrollY)).toBeLessThan(320);

  await expect
    .poll(() =>
      page.evaluate(() => {
        const r = document.querySelector<HTMLElement>('.anno-rail')!;
        return r.scrollHeight <= r.clientHeight;
      }),
    )
    .toBe(true);
  const yBeforeDown = await page.evaluate(() => scrollY);
  await page.mouse.wheel(0, 200);
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(yBeforeDown);
  expect(await page.evaluate(() => document.querySelector<HTMLElement>('.anno-rail')!.scrollTop)).toBe(0);

  await page.evaluate((phrase) => {
    const r = ([...(CSS.highlights.get('anno') as Highlight)] as Range[]).find((x) => x.toString().includes(phrase))!.getClientRects()[0];
    scrollBy({ top: r.top + 120, behavior: 'instant' });
  }, p1);
  await c2.locator('.anno-content').first().click();
  await expect
    .poll(() =>
      page.evaluate((phrase) => {
        const r = ([...(CSS.highlights.get('anno') as Highlight)] as Range[]).find((x) => x.toString().includes(phrase))!.getClientRects()[0];
        const q2 = document.querySelector('.anno-rail [data-thread-id="next"] .anno-quote')!.getBoundingClientRect();
        return r.top >= 40 && r.bottom <= innerHeight && Math.abs(r.top - q2.top) <= 4;
      }, p1.slice(1, 6)),
    )
    .toBe(true);
});

test('wide: overlapping highlight marks related cards, cycles on repeat click, and rail stays symmetrically centred', async ({ page, isMobile }) => {
  test.skip(isMobile, 'wide layout');
  const backend = await fakeTwikoo(page);
  await page.goto(POST);
  const phrase = await firstPhrase(page);
  seed(backend, 'outer', phrase, '整段批注');
  seed(backend, 'inner', phrase.slice(2, 7), '局部词批注');
  await page.reload();

  const outer = page.locator('.anno-rail [data-thread-id="outer"]');
  const inner = page.locator('.anno-rail [data-thread-id="inner"]');
  await expect(outer).toBeVisible();
  await expect(inner).toBeVisible();

  const checkSymmetry = async () => {
    const { leftEdge, rightEdge, vw } = await page.evaluate(() => {
      const aside = document.getElementById('aside-content')!.getBoundingClientRect();
      const post = document.getElementById('post')!.getBoundingClientRect();
      const rail = document.querySelector('.anno-rail .anno-thread')!.getBoundingClientRect();
      return {
        leftEdge: Math.min(aside.left, post.left),
        rightEdge: rail.right,
        vw: document.documentElement.clientWidth,
      };
    });
    expect(Math.abs(leftEdge - (vw - rightEdge))).toBeLessThanOrEqual(2);
  };
  await checkSymmetry();
  await page.setViewportSize({ width: 1920, height: 1000 });
  await page.waitForTimeout(200);
  await checkSymmetry();

  await clickHighlight(page, phrase.slice(2, 7));
  await expect(inner).toHaveAttribute('data-active', '');
  await expect(outer).toHaveAttribute('data-related', '');
  await expect(outer).not.toHaveAttribute('data-active', '');

  await clickHighlight(page, phrase.slice(2, 7));
  await expect(outer).toHaveAttribute('data-active', '');
  await expect(inner).toHaveAttribute('data-related', '');
  await expect(inner).not.toHaveAttribute('data-active', '');
});

test('deep link from the newest-comments card focuses the thread', async ({ page, isMobile }) => {
  test.skip(isMobile, 'desktop layout');
  const backend = await fakeTwikoo(page);
  await page.goto(POST);
  const quote = await firstPhrase(page);
  backend.comments.push({
    id: 'root1',
    nick: '读者',
    avatar: '',
    url: `${POST}#annotations`,
    created: 1,
    comment: `<blockquote data-anno="${encodeURIComponent(JSON.stringify({ exact: quote, prefix: '', suffix: '', start: 0 }))}"><p>${quote}</p></blockquote><p>早先的批注</p>`,
  });
  backend.comments.push({ id: 'reply1', nick: '博主', avatar: '', url: `${POST}#annotations`, created: 2, comment: '<p>谢谢</p>', pid: 'root1', rid: 'root1' });
  await page.goto(`${POST}#anno-reply1`);
  const card = page.locator('.anno-rail [data-thread-id="root1"]');
  await expect(card).toHaveAttribute('data-active', '');
  await expect(card.locator('[data-comment-id="reply1"]')).toBeVisible();
});

test('clicking same-page annotation links focuses, switches, re-focuses, and reopens collapsed rail', async ({ page, isMobile }) => {
  test.skip(isMobile, 'desktop layout');
  await page.setViewportSize({ width: 1440, height: 900 });
  const backend = await fakeTwikoo(page);
  await page.goto(POST);
  const phrases = await page.evaluate(() => {
    const out: string[] = [];
    for (const p of document.querySelectorAll('#article-container > p')) {
      for (const n of p.childNodes) {
        if (n.nodeType !== Node.TEXT_NODE) continue;
        const s = (n.textContent ?? '').trim();
        if (s.length >= 20) {
          out.push(s.slice(2, 14));
          break;
        }
      }
      if (out.length >= 2) break;
    }
    return out;
  });
  expect(phrases.length).toBeGreaterThanOrEqual(2);
  seed(backend, 'same1', phrases[0], '第一条批注');
  backend.comments.push({ id: 'same1r', nick: '博主', avatar: '', url: `${POST}#annotations`, created: 15, comment: '<p>第一条的回复</p>', pid: 'same1', rid: 'same1' });
  seed(backend, 'same2', phrases[1], '第二条批注');

  await page.goto(POST);
  await expect(page.locator('.anno-rail .anno-thread')).toHaveCount(2);

  await page.evaluate((post) => {
    const box = document.createElement('div');
    box.id = 'test-recent-links';
    box.innerHTML = `<a id="lnk-1r" href="${post}#anno-same1r">r1</a> <a id="lnk-2" href="${post}#anno-same2">a2</a>`;
    document.querySelector('#aside-content')?.prepend(box);
  }, POST);

  await page.locator('#lnk-1r').click();
  await expect(page.locator('.anno-rail [data-thread-id="same1"]')).toHaveAttribute('data-active', '');
  await expect(page.locator('.anno-rail [data-comment-id="same1r"]')).toHaveClass(/anno-flash/);

  await page.locator('#lnk-2').click();
  await expect(page.locator('.anno-rail [data-thread-id="same2"]')).toHaveAttribute('data-active', '');
  await expect(page.locator('.anno-rail [data-thread-id="same1"]')).not.toHaveAttribute('data-active', '');

  await page.mouse.click(10, 10);
  await expect(page.locator('.anno-rail [data-thread-id="same2"]')).not.toHaveAttribute('data-active', '');
  await page.locator('#lnk-2').click();
  await expect(page.locator('.anno-rail [data-thread-id="same2"]')).toHaveAttribute('data-active', '');

  await page.locator('[data-anno-btn]').click();
  await expect(page.locator('.anno-rail')).toBeHidden();
  await page.locator('#lnk-1r').click();
  await expect(page.locator('.anno-rail')).toBeVisible();
  await expect(page.locator('.anno-rail [data-thread-id="same1"]')).toHaveAttribute('data-active', '');
});

test('narrow: clicking a same-page annotation link opens the focused panel', async ({ page, isMobile }) => {
  test.skip(isMobile, 'tablet layout');
  await page.setViewportSize({ width: 1024, height: 768 });
  const backend = await fakeTwikoo(page);
  await page.goto(POST);
  seed(backend, 'narrow1', await firstPhrase(page), '窄屏批注');

  await page.goto(POST);
  await expect(page.locator('[data-anno-btn]')).toHaveAttribute('aria-label', /查看 1 条批注/);
  await page.evaluate((post) => {
    const a = document.createElement('a');
    a.id = 'lnk-narrow';
    a.href = `${post}#anno-narrow1`;
    a.textContent = '窄屏批注';
    document.querySelector('#aside-content')?.prepend(a);
  }, POST);

  await page.locator('#lnk-narrow').click();
  await expect(page.locator('#anno-panel')).toBeVisible();
  await expect(page.locator('#anno-panel [data-thread-id="narrow1"]')).toHaveAttribute('data-active', '');
});

test('annotations inside collapsed <details> and inactive .tab-panel anchor beside headers and auto-expand on focus', async ({ page, isMobile }) => {
  test.skip(isMobile, 'desktop layout');
  await page.setViewportSize({ width: 1440, height: 900 });
  const TAG_POST = '/posts/4d5e6f70/';
  const backend = await fakeTwikoo(page);
  await page.goto(TAG_POST);
  const { detailsQuote, tabQuote } = await page.evaluate(() => {
    const pick = (root: Element | null, allowCode = false) => {
      if (!root) return '';
      const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let n = w.nextNode(); n; n = w.nextNode()) {
        const s = (n.textContent ?? '').trim();
        if (s.length >= 6 && (allowCode || !n.parentElement?.closest('pre, code')) && !n.parentElement?.closest('.gutter, button, figcaption')) return s.slice(0, 12);
      }
      return '';
    };
    const closedDetails = document.querySelector('#article-container details.folding-tag:not([open]) .content');
    return { detailsQuote: pick(closedDetails), tabQuote: 'pnpm install' };
  });
  expect(detailsQuote.length).toBeGreaterThanOrEqual(4);
  expect(tabQuote.length).toBeGreaterThanOrEqual(4);
  const enc = (exact: string) => `<blockquote data-anno="${encodeURIComponent(JSON.stringify({ exact, prefix: '', suffix: '', start: 0 }))}"><p>${exact}</p></blockquote><p>批注</p>`;
  backend.comments.push(
    { id: 'hid-det', nick: '读者', avatar: '', url: `${TAG_POST}#annotations`, created: 10, comment: enc(detailsQuote) },
    { id: 'hid-tab', nick: '读者', avatar: '', url: `${TAG_POST}#annotations`, created: 20, comment: enc(tabQuote) },
  );

  await page.goto(TAG_POST);
  const details = page.locator('#article-container details.folding-tag:not([open])').first();
  const hiddenPanel = page.locator('#article-container .tabs > .tab-panel[hidden]').first();
  const detCard = page.locator('.anno-rail [data-thread-id="hid-det"]');
  const tabCard = page.locator('.anno-rail [data-thread-id="hid-tab"]');
  await expect(detCard).toBeVisible();
  await expect(tabCard).toBeVisible();

  // Both hidden annotations anchor beside their collapsed headers (second stacks cleanly below the first)
  const gaps = await page.evaluate(() => {
    const s = document.querySelector('#article-container details.folding-tag:not([open]) > summary')!.getBoundingClientRect();
    const dQ = document.querySelector('.anno-rail [data-thread-id="hid-det"] .anno-quote')!.getBoundingClientRect();
    const tl = document.querySelector('#article-container .tabs > .tab-list')!.getBoundingClientRect();
    const tQ = document.querySelector('.anno-rail [data-thread-id="hid-tab"] .anno-quote')!.getBoundingClientRect();
    return { detGap: Math.abs(dQ.top - s.top), tabBelowDet: tQ.top > dQ.top, tabNearTabs: Math.abs(tQ.top - tl.top) };
  });
  expect(gaps.detGap).toBeLessThan(35);
  expect(gaps.tabBelowDet).toBe(true);
  expect(gaps.tabNearTabs).toBeLessThan(200);

  // Clicking the hidden-details card auto-expands <details>
  await detCard.click();
  await expect(page.locator('#article-container details.folding-tag').first()).toHaveAttribute('open', '');
  await expect(detCard).toHaveAttribute('data-active', '');

  // Clicking the hidden-tab card switches the active tab so the panel is visible (and stays active!)
  const panelId = await hiddenPanel.getAttribute('id');
  await tabCard.click();
  await expect(page.locator(`#${panelId}`)).toBeVisible();
  await expect(tabCard).toHaveAttribute('data-active', '');
});

test('Twikoo mail links (#<comment id>) focus the annotation thread', async ({ page, isMobile }) => {
  test.skip(isMobile, 'desktop layout');
  const backend = await fakeTwikoo(page);
  await page.goto(POST);
  seed(backend, 'mailroot', await firstPhrase(page), '来自邮件');
  await page.goto('/');
  await page.goto(`${POST}#mailroot`);
  await expect(page.locator('.anno-rail [data-thread-id="mailroot"]')).toHaveAttribute('data-active', '');
});

test('a heading hash does not focus any annotation', async ({ page }) => {
  const backend = await fakeTwikoo(page);
  await page.goto(POST);
  seed(backend, 'x1', await firstPhrase(page));
  const id = await page.evaluate(() => [...document.querySelectorAll('#article-container [id]')].map((e) => e.id).find((x) => /^[\w-]+$/.test(x)));
  expect(id).toBeTruthy();
  await page.goto('/');
  await page.goto(`${POST}#${id}`);
  await expect(page.locator('[data-anno-btn]')).toHaveAttribute('aria-label', /查看 1 条批注/);
  await page.waitForTimeout(800);
  await expect(page.locator('#anno-panel')).toBeHidden();
  await expect(page.locator('[data-thread-id][data-active]')).toHaveCount(0);
});

test('email is required before publishing', async ({ page }) => {
  const backend = await fakeTwikoo(page);
  await page.goto(POST);
  await select(page, await firstPhrase(page));
  await page.locator('.anno-trigger').click();
  const draft = page.locator('.anno-draft:visible');
  await draft.locator('textarea').fill('批注');
  await draft.locator('input[name=nick]').fill('没填邮箱');
  await draft.getByRole('button', { name: '发布批注' }).click();
  await expect(draft.locator('input[name=mail]')).toBeFocused();
  expect(backend.submits).toHaveLength(0);
});

test('emoji packs work with no-referrer and remembered identity shows avatar and full email', async ({ page, isMobile }) => {
  test.skip(isMobile, 'wide layout');
  await fakeTwikoo(page);
  await page.addInitScript(() => localStorage.setItem('twikoo', JSON.stringify({ nick: '老读者', mail: 'Reader@Example.com ', link: '' })));
  await page.goto(POST);
  await select(page, await firstPhrase(page));
  await page.locator('.anno-trigger').click();
  const rail = page.locator('.anno-rail');

  const summary = rail.locator('.anno-draft .anno-identity-summary');
  await expect(summary).toContainText('老读者');
  await expect(summary).toContainText('Reader@Example.com');
  const hash = createHash('sha256').update('reader@example.com').digest('hex');
  await expect(summary.locator('img')).toHaveAttribute('src', new RegExp(`^https://weavatar\\.com/avatar/${hash}\\?d=initials`));
  await expect(summary.locator('img')).toBeVisible();
  await summary.getByRole('button', { name: '修改资料' }).click();
  await expect(rail.locator('.anno-draft input[name=nick]')).toBeFocused();

  const textarea = rail.locator('.anno-draft textarea');
  await textarea.fill('好耶');
  await rail.getByRole('button', { name: '插入表情' }).click();
  await rail.getByRole('tab', { name: '颜文字' }).click();
  await rail.getByRole('option', { name: 'Hi' }).click();
  await rail.getByRole('tab', { name: '贴吧' }).click();
  await expect(rail.locator('.anno-emoji-item img').first()).toHaveAttribute('referrerpolicy', 'no-referrer');
  await rail.getByRole('option', { name: 'tieba_laugh' }).click();
  await expect(textarea).toHaveValue('好耶|´・ω・)ノ:tieba_laugh: ');
  await expect(rail.locator('.anno-emoji')).toBeVisible();

  // 预览 works like Twikoo's: rendered as published, and kept live while typing
  const previewBtn = rail.getByRole('button', { name: '预览' });
  await previewBtn.click();
  await expect(rail.locator('.anno-emoji')).toBeHidden();
  await expect(previewBtn).toHaveAttribute('aria-pressed', 'true');
  const preview = rail.locator('.anno-draft .anno-preview');
  await expect(preview.locator('img.tk-owo-emotion')).toHaveAttribute('src', 'https://emoji.test/tieba_laugh.png');
  await textarea.press('End');
  await textarea.pressSequentially('!');
  await expect(preview).toContainText('好耶|´・ω・)ノ !');
  await previewBtn.click();
  await expect(preview).toBeHidden();

  await rail.getByRole('button', { name: '插入表情' }).click();
  await expect(rail.locator('.anno-emoji')).toBeVisible();
  await textarea.press('Escape');
  await expect(rail.locator('.anno-emoji')).toBeHidden();
  await expect(rail.locator('.anno-draft')).toBeVisible();

  await rail.getByRole('button', { name: '发布批注' }).click();
  const content = rail.locator('.anno-thread .anno-content').first();
  await expect(content.locator('img.tk-owo-emotion')).toHaveAttribute('src', 'https://emoji.test/tieba_laugh.png');
  await expect(content.locator('img.tk-owo-emotion')).toHaveAttribute('referrerpolicy', 'no-referrer');
  await expect(content).toContainText('好耶|´・ω・)ノ');
});

test('phones: tapping a highlight opens bottom sheet and scrolls text above it @mobile', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'mobile only');
  const backend = await fakeTwikoo(page);
  await page.goto(POST);
  seed(backend, 'p1', await firstPhrase(page), '手机上的批注');
  seed(backend, 'p2', '这句话已经被作者删掉了');
  await page.reload();

  const marker = page.locator('.anno-marker');
  await expect(marker).toHaveCount(1);
  const m = (await marker.boundingBox())!;
  const article = (await page.locator('#article-container').boundingBox())!;
  expect(m.x).toBeGreaterThanOrEqual(article.x + article.width);

  const target = await page.evaluate(() => {
    const r = ([...(CSS.highlights.get('anno') as Highlight)][0] as Range).getClientRects()[0];
    scrollBy({ top: r.top - (innerHeight - 80), behavior: 'instant' });
    const b = ([...(CSS.highlights.get('anno') as Highlight)][0] as Range).getClientRects()[0];
    return { x: b.left + Math.min(8, b.width / 2), y: b.top + b.height / 2 };
  });
  await page.touchscreen.tap(target.x, target.y);

  const panel = page.locator('#anno-panel');
  await expect(panel).toBeVisible();
  await expect(panel).toHaveAttribute('data-focus', '');
  await expect(panel.locator('.anno-sheet-handle')).toBeVisible();
  await expect(panel.locator('.anno-thread')).toHaveCount(1);
  await expect(panel.locator('.anno-content').first()).toHaveText('手机上的批注');
  await panel.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
  await expect
    .poll(() =>
      page.evaluate(() => {
        const r = ([...(CSS.highlights.get('anno-active') as Highlight)][0] as Range).getClientRects()[0];
        return document.getElementById('anno-panel')!.getBoundingClientRect().top - r.bottom;
      }),
    )
    .toBeGreaterThan(0);

  await page.locator('.anno-backdrop').click({ position: { x: 20, y: 20 } });
  await expect(panel).toBeHidden();
});

test('annotating works as a bottom sheet on phones @mobile', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'mobile only');
  await fakeTwikoo(page);
  await page.goto(POST);
  await select(page, await firstPhrase(page));
  await page.locator('.anno-trigger').click();
  const panel = page.locator('#anno-panel');
  await expect(panel).toBeVisible();
  await panel.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
  const box = (await panel.boundingBox())!;
  const vp = page.viewportSize()!;
  expect(Math.round(box.y + box.height)).toBe(vp.height);
  expect(Math.round(box.width)).toBe(vp.width);
  expect(await panel.locator('.anno-draft textarea').evaluate((el) => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(16);
  const close = (await panel.locator('.anno-close').boundingBox())!;
  expect(Math.min(close.width, close.height)).toBeGreaterThanOrEqual(40);
});

test('with a mouse the button waits for the release and sits next to where the drag ended', async ({ page, isMobile }) => {
  test.skip(isMobile, 'mouse only');
  await fakeTwikoo(page);
  await page.goto(POST);
  // two points of one long text node, a few lines apart
  const pts = await page.evaluate(() => {
    const walker = document.createTreeWalker(document.querySelector('#article-container')!, NodeFilter.SHOW_TEXT);
    let t: Text | undefined;
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (n.parentElement!.closest('pre, code, h1, h2, h3, h4, a')) continue;
      if (!t || (n as Text).data.length > t.data.length) t = n as Text;
    }
    t!.parentElement!.scrollIntoView({ block: 'center', behavior: 'instant' });
    const at = (i: number) => {
      const r = document.createRange();
      r.setStart(t!, i);
      r.setEnd(t!, i + 1);
      const b = r.getBoundingClientRect();
      return { x: b.left + 2, y: b.top + b.height / 2 };
    };
    return { start: at(3), end: at(Math.min(110, t!.data.length - 3)) };
  });
  expect(pts.end.y).toBeGreaterThan(pts.start.y);
  const trigger = page.locator('.anno-trigger');
  // button and selection measured in the same frame
  const measure = () =>
    page.evaluate(() => {
      const rects = getSelection()!.getRangeAt(0).getClientRects();
      const b = document.querySelector('.anno-trigger')!.getBoundingClientRect();
      return { btn: { x: b.x, y: b.y, width: b.width, height: b.height }, sel: { top: rects[0].top, bottom: rects[rects.length - 1].bottom } };
    });
  const drag = async (from: { x: number; y: number }, to: { x: number; y: number }) => {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 12 });
    await page.waitForTimeout(400);
    // nothing chases the pointer mid-drag
    await expect(trigger).toBeHidden();
    await page.mouse.up();
    await expect(trigger).toBeVisible();
    await trigger.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
    return measure();
  };

  // forward: below the last line, centred on the release point
  const fwd = await test.step('forward drag', () => drag(pts.start, pts.end));
  expect(fwd.btn.y).toBeGreaterThanOrEqual(fwd.sel.bottom);
  expect(Math.abs(fwd.btn.x + fwd.btn.width / 2 - pts.end.x)).toBeLessThan(12);

  await page.mouse.click(5, 300);
  await expect(trigger).toBeHidden();

  // backward: above the first line, centred on the release point
  const back = await test.step('backward drag', () => drag(pts.end, pts.start));
  expect(back.btn.y + back.btn.height).toBeLessThanOrEqual(back.sel.top);
  expect(Math.abs(back.btn.x + back.btn.width / 2 - pts.start.x)).toBeLessThan(12);
});

test('on touch the button sits below the selection, clear of the system menu @mobile', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'mobile only');
  await fakeTwikoo(page);
  await page.goto(POST);
  const quote = await firstPhrase(page);
  await page.touchscreen.tap(5, 300);
  await select(page, quote);
  const trigger = page.locator('.anno-trigger');
  await expect(trigger).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => document.querySelector('.anno-trigger')!.getBoundingClientRect().top - getSelection()!.getRangeAt(0).getBoundingClientRect().bottom))
    .toBeGreaterThanOrEqual(0);
});

test('the bottom sheet stays above the on-screen keyboard @mobile', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'mobile only');
  await fakeTwikoo(page);
  await page.goto(POST);
  await select(page, await firstPhrase(page));
  await page.locator('.anno-trigger').click();
  const panel = page.locator('#anno-panel');
  await expect(panel).toBeVisible();
  await page.evaluate(() => {
    const vv = window.visualViewport!;
    const h = innerHeight - 300;
    Object.defineProperty(vv, 'height', { configurable: true, get: () => h });
    Object.defineProperty(vv, 'offsetTop', { configurable: true, get: () => 0 });
    vv.dispatchEvent(new Event('resize'));
  });
  const vp = page.viewportSize()!;
  await expect.poll(async () => Math.round((await panel.boundingBox())!.y + (await panel.boundingBox())!.height)).toBeLessThanOrEqual(vp.height - 300);
});

test('toast and annotation drawer drop their top offset when the navbar hides on scroll down', async ({ page, isMobile }) => {
  test.skip(isMobile, 'desktop layout');
  await page.setViewportSize({ width: 1200, height: 800 });
  const backend = await fakeTwikoo(page);
  await page.goto(POST);
  seed(backend, 't1', await firstPhrase(page), '测试批注');
  await page.reload();

  // At page top (navbar visible), open the drawer via the rightside button and trigger a toast
  await page.evaluate(() => {
    document.querySelector<HTMLButtonElement>('[data-anno-btn]')!.click();
    document.querySelector<HTMLButtonElement>('[data-darkmode]')!.click();
  });
  const panel = page.locator('#anno-panel');
  await expect(panel).toBeVisible();
  await expect(page.locator('#toast')).toBeVisible();
  await expect.poll(() => page.evaluate(() => Math.round(parseFloat(getComputedStyle(document.getElementById('anno-panel')!).top)))).toBe(60);
  await expect.poll(() => page.evaluate(() => Math.round(parseFloat(getComputedStyle(document.getElementById('toast')!).top)))).toBe(76);

  // Scroll down so the navbar hides (html.nav-fixed:not(.nav-visible))
  await page.evaluate(() => window.scrollTo({ top: 500, behavior: 'instant' }));
  await expect(page.locator('html')).toHaveClass(/nav-fixed/);
  await expect(page.locator('html')).not.toHaveClass(/nav-visible/);
  await expect.poll(() => page.evaluate(() => Math.round(parseFloat(getComputedStyle(document.getElementById('anno-panel')!).top)))).toBe(0);
  await expect.poll(() => page.evaluate(() => Math.round(parseFloat(getComputedStyle(document.getElementById('toast')!).top)))).toBe(16);

  // Scroll up so the navbar returns (html.nav-fixed.nav-visible)
  await page.evaluate(() => window.scrollTo({ top: 300, behavior: 'instant' }));
  await expect(page.locator('html')).toHaveClass(/nav-visible/);
  await expect.poll(() => page.evaluate(() => Math.round(parseFloat(getComputedStyle(document.getElementById('anno-panel')!).top)))).toBe(60);
  await expect.poll(() => page.evaluate(() => Math.round(parseFloat(getComputedStyle(document.getElementById('toast')!).top)))).toBe(76);
});
