/**
 * Right-edge annotation dock: pinned to the right edge of the viewport,
 * completely separate from the article card. Shown when wide floating cards
 * are collapsed or on narrower screens (<= 1359px).
 */
import { icon } from './icons';
import { h } from './render';
import { visibleRect } from './text-index';

export interface MarkerThread {
  id: string;
  range: Range;
  /** Root + replies */
  count: number;
}

export interface MarkerHandlers {
  onPick: (ids: string[]) => void;
  onHover: (ids: string[] | undefined) => void;
}

/** Threads whose first lines are closer than this share a marker */
const SAME_LINE = 18;

export function createMarkers(handlers: MarkerHandlers) {
  const el = h('div', { class: 'anno-markers', hidden: true });
  document.body.append(el);
  let threads: MarkerThread[] = [];
  let activeIds = new Set<string>();
  let allowed = false;
  let frame = 0;
  let lastSig = '';

  el.addEventListener('click', (e) => {
    const m = (e.target as Element).closest<HTMLElement>('.anno-marker');
    if (m) handlers.onPick(m.dataset.ids!.split(' '));
  });
  el.addEventListener('pointerover', (e) => {
    const m = (e.target as Element).closest<HTMLElement>('.anno-marker');
    handlers.onHover(m ? m.dataset.ids!.split(' ') : undefined);
  });
  el.addEventListener('pointerleave', () => handlers.onHover(undefined));

  function layout() {
    if (el.hidden || !threads.length) {
      lastSig = '';
      return el.replaceChildren();
    }
    const lines: { top: number; height: number; ids: string[]; count: number }[] = [];
    const sorted = threads
      .map((t) => ({ t, r: visibleRect(t.range) }))
      .filter(({ r }) => r.width > 0 || r.height > 0)
      .sort((a, b) => a.r.top - b.r.top);
    for (const { t, r } of sorted) {
      const top = r.top + scrollY;
      const last = lines.at(-1);
      if (last && top - last.top < SAME_LINE) {
        last.ids.push(t.id);
        last.count += t.count;
      } else {
        lines.push({ top, height: r.height, ids: [t.id], count: t.count });
      }
    }
    const sig = lines.map((l) => `${l.ids.join(',')}:${l.count}:${Math.round(l.top + l.height / 2)}`).join('|');
    if (sig === lastSig) return;
    lastSig = sig;
    el.replaceChildren(
      ...lines.map((l) =>
        h(
          'button',
          {
            type: 'button',
            class: 'anno-marker',
            'data-ids': l.ids.join(' '),
            'data-active': l.ids.some((id) => activeIds.has(id)),
            'aria-label': `查看 ${l.count} 条批注`,
            title: `${l.count} 条批注`,
            style: `top:${Math.round(l.top + l.height / 2)}px`,
          },
          icon('annotate'),
          h('span', { class: 'anno-marker-count' }, String(l.count)),
        ),
      ),
    );
  }

  const syncHidden = () => {
    el.hidden = !allowed || !threads.length;
    layout();
  };

  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(() => ((frame = 0), layout()));
  };
  addEventListener('resize', schedule);

  return {
    update(next: MarkerThread[], active?: readonly string[]) {
      threads = next;
      activeIds = new Set(active ?? []);
      syncHidden();
    },
    show(on: boolean) {
      allowed = on;
      syncHidden();
    },
    setActive(active?: readonly string[]) {
      activeIds = new Set(active ?? []);
      for (const m of el.querySelectorAll<HTMLElement>('.anno-marker')) {
        const ids = m.dataset.ids!.split(' ');
        m.toggleAttribute('data-active', ids.some((id) => activeIds.has(id)));
      }
    },
    layout: schedule,
    destroy() {
      cancelAnimationFrame(frame);
      removeEventListener('resize', schedule);
      el.remove();
    },
  };
}

export type Markers = ReturnType<typeof createMarkers>;
