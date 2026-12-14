import { describe, expect, it } from 'vitest';
import { createAnchor, locateAnchor, MAX_QUOTE, textFragment, trimSpan } from '../../src/theme/scripts/annotations/anchor';
import { decodeThread, encodeAnnotation, MAX_HTML, MAX_TEXT, textToHtml, visibleLength, type TkComment } from '../../src/theme/scripts/annotations/api';

const root = (comment: string, replies: TkComment[] = []): TkComment => ({ id: 'r1', nick: 'a', avatar: '', comment, created: 1, replies });

describe('text anchors', () => {
  const text = '缓存可以加速读取。写入时要让缓存失效。缓存的一致性最难。';

  it('finds the same occurrence it was created from', () => {
    const start = text.indexOf('缓存', 5); // the second one
    const a = createAnchor(text, start, start + 2);
    expect(locateAnchor(text, a)).toEqual({ start, end: start + 2 });
  });

  it('follows the quote when text is inserted before it', () => {
    const start = text.indexOf('缓存失效');
    const a = createAnchor(text, start, start + 4);
    const edited = `前言：本文讲缓存。${text}`;
    const found = locateAnchor(edited, a)!;
    expect(edited.slice(found.start, found.end)).toBe('缓存失效');
  });

  it('uses context, not the old offset, to pick between repeats', () => {
    const start = text.lastIndexOf('缓存');
    const a = { ...createAnchor(text, start, start + 2), start: 0 };
    expect(locateAnchor(text, a)!.start).toBe(start);
  });

  it('returns null once the quote is gone', () => {
    const a = createAnchor(text, 0, 4);
    expect(locateAnchor('全部重写了', a)).toBeNull();
  });

  it('matches across scripts through a fold', () => {
    const a = createAnchor('緩存失效', 0, 4);
    const fold = (s: string) => s.replace(/緩/g, '缓');
    expect(locateAnchor(text, a, fold)).toEqual({ start: text.indexOf('缓存失效'), end: text.indexOf('缓存失效') + 4 });
  });

  it('trims whitespace from a sloppy selection', () => {
    expect(trimSpan('  ab \n', { start: 0, end: 6 })).toEqual({ start: 2, end: 4 });
  });

  it('builds text fragment links, start,end for long quotes', () => {
    expect(textFragment('a-b c')).toBe(':~:text=a%2Db%20c');
    expect(textFragment('x'.repeat(80))).toBe(`:~:text=${'x'.repeat(20)},${'x'.repeat(20)}`);
  });
});

describe('annotation comments', () => {
  it('round-trips the anchor through the comment HTML', () => {
    const anchor = createAnchor('前文 "引号" <b> 后文', 3, 9);
    const thread = decodeThread(root(encodeAnnotation(anchor, '我的看法\n第二行')))!;
    expect(thread.anchor).toEqual(anchor);
    expect(thread.note).toBe('<p>我的看法<br>第二行</p>');
  });

  it('reads the first prototype format (URI-encoded JSON in data-anno)', () => {
    const anchor = { exact: '原文', prefix: '前', suffix: '后', start: 3 };
    const html = `<blockquote data-anno="${encodeURIComponent(JSON.stringify(anchor))}"><p>原文</p></blockquote><p>x</p>`;
    expect(decodeThread(root(html))!.anchor).toEqual(anchor);
  });

  it('decodes attributes the way DOMPurify re-serialises them', () => {
    const html = '<blockquote data-anno="2" data-anno-prefix="a &amp; &quot;b&quot; &lt;c&gt;" data-anno-suffix="&#39;d&#x27;" data-anno-start="7"><p>引&amp;用</p></blockquote>';
    expect(decodeThread(root(html))!.anchor).toEqual({ exact: '引&用', prefix: 'a & "b" <c>', suffix: "'d'", start: 7 });
  });

  it('fits the largest annotation under the 2.x limits (visible text and HTML)', () => {
    const text = '中'.repeat(400);
    const typical = encodeAnnotation(createAnchor(text, 100, 150), '这'.repeat(100));
    expect(typical.length).toBeLessThan(300);
    const largest = encodeAnnotation(createAnchor(text, 100, 100 + MAX_QUOTE), '这'.repeat(500));
    expect(visibleLength(largest)).toBeLessThanOrEqual(MAX_TEXT);
    expect(largest.length).toBeLessThanOrEqual(MAX_HTML);
  });

  it('turns known :emoji: into Twikoo emoji images and leaves the rest as text', () => {
    const emoji = new Map([
      ['tieba_laugh', 'https://cdn.example/tieba_laugh.png'],
      ['tv_亲亲', 'https://cdn.example/a"b.png'],
    ]);
    expect(textToHtml('哈哈:tieba_laugh: 和 :tv_亲亲: 但 :nope: 与 12:30:00', emoji)).toBe(
      '<p>哈哈<img class="tk-owo-emotion" loading="lazy" src="https://cdn.example/tieba_laugh.png" alt=":tieba_laugh:"> 和 ' +
        '<img class="tk-owo-emotion" loading="lazy" src="https://cdn.example/a&#34;b.png" alt=":tv_亲亲:"> 但 :nope: 与 12:30:00</p>',
    );
    // without the emoji list (still loading / disabled) the tokens stay text
    expect(textToHtml(':tieba_laugh:')).toBe('<p>:tieba_laugh:</p>');
    // emoji images don't count toward the visible length
    expect(visibleLength(textToHtml(':tieba_laugh:'.repeat(5), emoji))).toBe(0);
  });

  it('survives the server re-serialising attributes (falls back to the visible quote)', () => {
    const thread = decodeThread(root('<blockquote data-anno="broken%"><p>原文 &amp; 引用</p></blockquote><p>x</p>'))!;
    expect(thread.anchor.exact).toBe('原文 & 引用');
  });

  it('ignores ordinary comments', () => {
    expect(decodeThread(root('<blockquote><p>普通引用</p></blockquote>'))).toBeNull();
  });

  it('sorts replies oldest first', () => {
    const reply = (id: string, created: number): TkComment => ({ id, nick: 'b', avatar: '', comment: '', created });
    const html = encodeAnnotation(createAnchor('abc', 0, 3), 'n');
    expect(decodeThread(root(html, [reply('2', 20), reply('1', 10)]))!.replies.map((r) => r.id)).toEqual(['1', '2']);
  });

  it('escapes user text', () => {
    expect(textToHtml('<img src=x onerror=alert(1)>')).not.toContain('<img');
  });

  it('decodes what Twikoo 2.x DOMPurify actually stores (raw < > inside attributes)', () => {
    // captured from a live COMMENT_SUBMIT → COMMENT_GET round trip on twikoo 2.0.20
    const stored =
      '<blockquote data-anno="2" data-anno-prefix="前文上下文 &quot;a&quot; &amp; <b>" data-anno-suffix="后文上下文 ’全角’ 结束" data-anno-start="1234">' +
      '<p>批注线上验证：引号"和&lt;尖括号&gt;&amp;符号 \'single\'</p></blockquote>' +
      '<p>这是一条线上测试批注，测完会删除。</p><p>第二段 &amp; &lt;b&gt;不应变粗&lt;/b&gt;</p>';
    const t = decodeThread(root(stored));
    expect(t?.anchor).toEqual({
      exact: '批注线上验证：引号"和<尖括号>&符号 \'single\'',
      prefix: '前文上下文 "a" & <b>',
      suffix: '后文上下文 ’全角’ 结束',
      start: 1234,
    });
    expect(t?.note).toBe('<p>这是一条线上测试批注，测完会删除。</p><p>第二段 &amp; &lt;b&gt;不应变粗&lt;/b&gt;</p>');
  });

  it('skips a plain quote before the annotation quote', () => {
    const html = encodeAnnotation({ exact: 'x => y', prefix: 'a > b ', suffix: ' c', start: 3 }, 'n');
    const t = decodeThread(root(`<blockquote><p>plain</p></blockquote>${html}`.replace(/&#62;/g, '>')));
    expect(t?.anchor).toEqual({ exact: 'x => y', prefix: 'a > b ', suffix: ' c', start: 3 });
  });
});
