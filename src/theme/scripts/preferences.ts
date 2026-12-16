import { load, save, toast } from './store';

const root = document.documentElement;

function setTheme(theme: 'light' | 'dark') {
  // Flip colours instantly, with no per-element colour transitions. No view-transition cross-fade
  // either: while one runs the whole page ignores clicks, so the next toolbar tap was lost.
  root.classList.add('theme-switching');
  root.dataset.theme = theme;
  requestAnimationFrame(() => requestAnimationFrame(() => root.classList.remove('theme-switching')));
  // Butterfly autoChangeMode: an explicit choice is remembered for 2 days, then follow the system again
  save('theme', theme, 2);
  document.dispatchEvent(new CustomEvent('theme-change', { detail: theme }));
}

/** The settings group's open state lives in one place: the html class, mirrored to aria-expanded. */
function setConfigOpen(open: boolean) {
  root.classList.toggle('rightside-config-open', open);
  document.querySelector('[data-rightside-config]')?.setAttribute('aria-expanded', String(open));
}

export function initPreferences() {
  document.addEventListener('click', (e) => {
    const el = e.target instanceof Element ? e.target : e.target instanceof Node ? e.target.parentElement : null;
    const t = el?.closest('[data-darkmode],[data-hide-aside],[data-readmode],[data-readmode-exit],[data-rightside-config]');
    if (!t) return;

    if (t.matches('[data-darkmode]')) {
      const next = root.dataset.theme === 'dark' ? 'light' : 'dark';
      setTheme(next);
      toast(next === 'dark' ? '已切换为深色模式' : '已切换为浅色模式', next);
    } else if (t.matches('[data-hide-aside]')) {
      const hidden = root.classList.toggle('hide-aside');
      save('aside-status', hidden ? 'hide' : 'show', 2);
    } else if (t.matches('[data-readmode]')) {
      root.classList.add('read-mode');
      setConfigOpen(false);
    } else if (t.matches('[data-readmode-exit]')) {
      root.classList.remove('read-mode');
    } else if (t.matches('[data-rightside-config]')) {
      setConfigOpen(!root.classList.contains('rightside-config-open'));
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || document.querySelector('dialog[open]')) return;
    if (root.classList.contains('read-mode')) root.classList.remove('read-mode');
    else if (root.classList.contains('rightside-config-open')) {
      // the group is about to hide: keep focus on its toggle rather than losing it
      const inGroup = document.activeElement?.closest('#rightside-config-hide');
      setConfigOpen(false);
      if (inGroup) document.querySelector<HTMLElement>('[data-rightside-config]')?.focus();
    }
  });

  // follow OS changes when the user hasn't chosen explicitly (or after the 2-day preference expires)
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', (e) => {
    if (load<string>('theme')) return;
    const next = e.matches ? 'dark' : 'light';
    root.dataset.theme = next;
    document.dispatchEvent(new CustomEvent('theme-change', { detail: next }));
  });

  // read mode is per-page
  document.addEventListener('astro:before-swap', () => root.classList.remove('read-mode', 'rightside-config-open'));
  document.addEventListener('astro:after-swap', () => setConfigOpen(false));
}
