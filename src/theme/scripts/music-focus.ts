// A media key can turn on :focus-visible for a pointer-focused slider or its
// enclosing panel without moving focus. Keep Tab and slider navigation native.
const pointerFocus = 'data-music-pointer-focus';

function markPointerFocus(el: Element) {
  if (el.closest('.aplayer') || (el.matches('main, [tabindex], [role="tabpanel"]') && el.querySelector('[data-meting]'))) {
    el.setAttribute(pointerFocus, '');
  }
}

document.addEventListener('focusin', ({ target }) => {
  if (target instanceof Element && !target.matches(':focus-visible')) markPointerFocus(target);
});
document.addEventListener('pointerdown', ({ target, button, isPrimary }) => {
  const el = document.activeElement;
  // Pressing an already focused control does not dispatch another focusin.
  if (button === 0 && isPrimary && target instanceof Node && el?.contains(target)) markPointerFocus(el);
}, true);
document.addEventListener('focusout', ({ target }) => {
  if (target instanceof Element) target.removeAttribute(pointerFocus);
});
document.addEventListener('keydown', ({ key, target }) => {
  if (target instanceof Element && /^(Tab|Arrow(Up|Down|Left|Right)|Home|End|Page(Up|Down))$/.test(key)) {
    target.removeAttribute(pointerFocus);
  }
}, true);
