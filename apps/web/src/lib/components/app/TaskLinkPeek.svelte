<script lang="ts">
  import { untrack } from 'svelte';
  import type { Task } from '#lib/tasks.js';
  import { PEEK_REST_MS } from '#lib/links.js';
  import { touchOnly } from '#lib/pointer.js';
  import { linkedTask, openInApp } from '#lib/task-links.svelte.js';
  import { notePeekPress, type TaskPeek } from '#lib/task-peek.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import FloatTaskCard from './FloatTaskCard.svelte';

  /**
   * Desktops, with a mouse (Q0MjQaym): resting on a link to a task (a chip in a title, a
   * description, a comment) shows that task's floating card beside it, without opening it. It goes
   * once the mouse has left the link and the card (and the way between them) for a moment, unless
   * it was pressed in: then it stays, like an open card, until a press outside it, Escape or
   * a swipe. Its ⤢, or a click on the link, opens the task.
   */
  const { sel, data } = getWorkspace();

  /** How long the mouse may be away from the link and the card before it goes, ms */
  const AWAY_MS = 300;
  /** Around the link and the card, still near them, px */
  const NEAR = 8;
  /** Room beside what holds the link for the card to show there (its narrowest, and gaps), px */
  const MIN_ROOM = 300;
  /** What's open or still fading out: a peek at another link is one going as the other comes */
  type Peek = { key: number; id: string; task: Task; open: boolean; link: Element; peek: TaskPeek };
  let peeks = $state.raw<Peek[]>([]);
  let n = 0;
  /** Pressed in: it stays until a press outside or Escape */
  let held = false;
  const shown = () => peeks.find((p) => p.open);
  const cardOf = () => document.querySelector<HTMLElement>('[data-testid=task-peek]');

  function close() {
    held = false;
    if (peeks.some((p) => p.open)) peeks = peeks.map((p) => (p.open ? { ...p, open: false } : p));
  }

  function show(link: HTMLAnchorElement, task: Task) {
    // Beside what holds the link (its card, the side panel, its row), at the link's height; beside
    // the link itself where there's no room beside that (a narrow window, a row as wide as it).
    const around = link.closest(
      '[data-float-card], [data-testid=detail-panel], main [data-task-id]',
    );
    const box = around?.getBoundingClientRect();
    const room = box ? Math.max(box.left, window.innerWidth - box.right) : 0;
    const holder = around && room >= MIN_ROOM ? around : link;
    let last = new DOMRect();
    const at = () => {
      // (The link gone meanwhile: where it was.)
      if (!link.isConnected) return last;
      const l = link.getBoundingClientRect();
      const h = holder.getBoundingClientRect();
      return (last = new DOMRect(h.left, l.top, h.width, l.height));
    };
    const href = link.href;
    close();
    peeks = [
      ...peeks,
      {
        key: ++n,
        id: task.id,
        task,
        open: true,
        link,
        peek: {
          at,
          close,
          open: () => {
            close();
            openInApp(href);
          },
        },
      },
    ];
  }

  /** A link to a task this device has, not the one open already */
  function peekable(link: HTMLAnchorElement | null | undefined) {
    // (Not in the peek, nor the link's own menu's address: the peek is shown for that link.)
    if (!link || link.closest('[data-testid=task-peek], [data-link-menu]')) return null;
    const task = linkedTask(link.href);
    return task && task.id !== sel.selectedId ? task : null;
  }

  // Another task opened (the link clicked, its ⤢, a row), or the open one closed: it goes.
  $effect(() => {
    void sel.selectedId;
    untrack(close);
  });
  // Its task gone (trashed or moved from its menu, elsewhere): it goes too.
  $effect(() => {
    const p = peeks.find((x) => x.open);
    if (!p) return;
    const now = data.view.tasks.get(p.id);
    if (!now || now.deletedAt) untrack(close);
  });

  $effect(() => {
    let resting: ReturnType<typeof setTimeout> | undefined;
    let away: ReturnType<typeof setTimeout> | undefined;
    /** The link last pressed: no peek from it until the mouse comes to it again */
    let pressed: Element | null = null;
    const linkAt = (t: EventTarget | null) =>
      (t as Element | null)?.closest?.<HTMLAnchorElement>('a[href]') ?? null;
    const near = (x: number, y: number, r: DOMRect) =>
      x >= r.left - NEAR && x <= r.right + NEAR && y >= r.top - NEAR && y <= r.bottom + NEAR;

    const over = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse' || e.buttons || touchOnly()) return;
      const link = linkAt(e.target);
      if (!link || link === shown()?.link || !peekable(link)) return;
      // (Moving within it, from one of its parts to another, isn't coming to it again.)
      if (link.contains(e.relatedTarget as Node | null)) return;
      pressed = null;
      clearTimeout(resting);
      resting = setTimeout(() => {
        if (!link.isConnected || !link.matches(':hover') || pressed === link || held) return;
        const task = peekable(link);
        if (task) show(link, task);
      }, PEEK_REST_MS);
    };
    const out = (e: PointerEvent) => {
      if (linkAt(e.target) && !linkAt(e.relatedTarget)) clearTimeout(resting);
    };
    const down = (e: PointerEvent) => {
      clearTimeout(resting);
      pressed = linkAt(e.target);
      const p = shown();
      if (!p) return;
      const t = e.target as Element | null;
      if (t?.closest?.('[data-testid=task-peek]')) {
        held = true;
        clearTimeout(away);
        away = undefined;
      }
      // (On its link: the click opens the task, and it goes with that. A press beside it only
      // closes it, as one beside a popover: the card open below stays, WindowShortcuts.)
      // (Nor one in a menu, picker or dialog: its own ⋯'s, portalled out of it.)
      else if (
        e.button === 0 &&
        !p.link.contains(t) &&
        !t?.closest?.(
          '[data-bits-floating-content-wrapper],[role=menu],[role=dialog],[role=alertdialog],[role=listbox]',
        )
      ) {
        notePeekPress(e);
        close();
      }
    };
    const move = (e: PointerEvent) => {
      const p = shown();
      if (!p || held || e.pointerType !== 'mouse') return;
      const { clientX: x, clientY: y } = e;
      const l = p.link.getBoundingClientRect();
      const c = cardOf()?.getBoundingClientRect();
      // The link, the card, and the way from one to the other (the box around both)
      const way = c
        ? new DOMRect(
            Math.min(l.left, c.left),
            Math.min(l.top, c.top),
            Math.max(l.right, c.right) - Math.min(l.left, c.left),
            Math.max(l.bottom, c.bottom) - Math.min(l.top, c.top),
          )
        : l;
      // (…and the link's own menu, shown for the mouse resting on it too, LinkMenu)
      const menu = document.querySelector('[data-link-menu]')?.getBoundingClientRect();
      if (near(x, y, way) || (menu && near(x, y, menu))) {
        clearTimeout(away);
        away = undefined;
      } else away ??= setTimeout(close, AWAY_MS);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing || e.defaultPrevented || !shown()) return;
      // A menu, dialog or popover has it (the link's own menu, one in the card): that goes first.
      if (
        document.querySelector(
          '[role=dialog]:not([data-state=closed]),[role=alertdialog]:not([data-state=closed]),[role=menu]:not([data-state=closed]),[data-state=open][role=listbox],[data-bits-floating-content-wrapper]:not(:has([data-testid=tip],> [data-state=closed]))',
        )
      )
        return;
      // Only the peek: the card it was shown from stays (WindowShortcuts skips it then).
      e.preventDefault();
      close();
    };
    document.addEventListener('pointerover', over, true);
    document.addEventListener('pointerout', out, true);
    document.addEventListener('pointerdown', down, true);
    document.addEventListener('pointermove', move, { capture: true, passive: true });
    window.addEventListener('keydown', key, true);
    return () => {
      clearTimeout(resting);
      clearTimeout(away);
      document.removeEventListener('pointerover', over, true);
      document.removeEventListener('pointerout', out, true);
      document.removeEventListener('pointerdown', down, true);
      document.removeEventListener('pointermove', move, { capture: true });
      window.removeEventListener('keydown', key, true);
    };
  });
</script>

{#each peeks as p (p.key)}
  <FloatTaskCard
    task={data.view.tasks.get(p.id) ?? p.task}
    open={p.open}
    max={false}
    beside
    peek={p.peek}
    onclosed={() => (peeks = peeks.filter((x) => x.key !== p.key))}
  />
{/each}
