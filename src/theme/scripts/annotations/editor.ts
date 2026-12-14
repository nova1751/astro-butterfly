/**
 * WYSIWYG note input: plain text plus inline emoji images, so the draft looks
 * like the published comment. It is still a plain-text editor underneath —
 * paste and drop take text only, Enter inserts a line break — and value()
 * serialises back to the format textToHtml publishes (image emoji → `:name:`),
 * so stored comments are unchanged.
 */
import type { EmojiItem } from './emoji';
import { h } from './render';

/** Text of an editor element; also used to tell whether a form has a draft. */
export function editorValue(root: Element): string {
  let out = '';
  const walk = (parent: Node) => {
    for (const node of parent.childNodes) {
      if (node.nodeType === Node.TEXT_NODE) out += node.textContent ?? '';
      else if (node instanceof HTMLBRElement) out += '\n';
      else if (node instanceof HTMLImageElement) out += node.dataset.emoji ? `:${node.dataset.emoji}:` : '';
      else if (node instanceof HTMLElement) {
        // browsers may still wrap lines in <div>/<p> (e.g. after undo)
        if (/^(DIV|P)$/.test(node.tagName) && out && !out.endsWith('\n')) out += '\n';
        walk(node);
      }
    }
  };
  walk(root);
  return out.replace(/\u00a0/g, ' ');
}

export function noteEditor(placeholder: string, max: number) {
  const el = h('div', {
    class: 'anno-input',
    contenteditable: 'true',
    role: 'textbox',
    'aria-multiline': 'true',
    'aria-label': placeholder,
    'aria-placeholder': placeholder,
    'data-placeholder': placeholder,
    spellcheck: 'false',
  });
  let saved: Range | undefined;
  const length = () => editorValue(el).length;

  /** Put the caret back where it was before focus moved to the emoji picker. */
  const ensureCaret = () => {
    el.focus({ preventScroll: true });
    const sel = getSelection();
    if (!sel || (sel.rangeCount && el.contains(sel.getRangeAt(0).commonAncestorContainer))) return;
    let range = saved;
    if (!range) {
      range = document.createRange();
      range.selectNodeContents(el);
      range.collapse(false);
    }
    sel.removeAllRanges();
    sel.addRange(range);
  };
  const insertText = (text: string) => {
    const room = max - length();
    const clean = text.replace(/\r\n?/g, '\n').slice(0, Math.max(0, room));
    if (!clean) return;
    ensureCaret();
    document.execCommand('insertText', false, clean);
  };
  const insertEmoji = (item: EmojiItem) => {
    if (!item.src) return insertText(item.insert);
    if (length() + item.title.length + 2 > max) return;
    const img = h('img', {
      class: 'tk-owo-emotion',
      src: item.src,
      alt: `:${item.title}:`,
      'data-emoji': item.title,
      referrerpolicy: 'no-referrer',
      draggable: 'false',
    });
    ensureCaret();
    // insertHTML keeps the edit on the browser's undo stack
    if (!document.execCommand('insertHTML', false, img.outerHTML)) {
      const range = getSelection()!.getRangeAt(0);
      range.deleteContents();
      range.insertNode(img);
      range.setStartAfter(img);
      range.collapse(true);
    }
    el.dispatchEvent(new Event('input', { bubbles: true }));
  };

  el.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.isComposing || e.metaKey || e.ctrlKey) return;
    e.preventDefault();
    if (length() < max) document.execCommand('insertLineBreak');
  });
  el.addEventListener('beforeinput', (e) => {
    const typed = e.inputType === 'insertText' || e.inputType === 'insertReplacementText';
    if (typed && e.data && length() + e.data.length > max) e.preventDefault();
  });
  el.addEventListener('paste', (e) => {
    e.preventDefault();
    insertText(e.clipboardData?.getData('text/plain') ?? '');
  });
  el.addEventListener('drop', (e) => e.preventDefault());
  el.addEventListener('blur', () => {
    const sel = getSelection();
    if (sel?.rangeCount && el.contains(sel.getRangeAt(0).commonAncestorContainer)) saved = sel.getRangeAt(0).cloneRange();
  });
  // leftover <br>s keep :empty (the placeholder) from matching
  el.addEventListener('input', () => {
    if (!el.textContent && !el.querySelector('img')) el.replaceChildren();
  });

  return { el, value: () => editorValue(el), insertEmoji };
}
