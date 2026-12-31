/**
 * What each view of the feature player does (components/FeaturePlayer.astro): from the start state
 * render.ts draws to its end state, in small steps on the player's clock (`sleep` holds while the
 * tour is paused or off screen). Elements that only the end state has are taken from its render.
 */
import type { Demo, Form, View } from './render';

type Ctx = { sleep: (ms: number) => Promise<void>; end: () => string; demo: Demo };

const parse = (html: string) => {
  const div = document.createElement('div');
  div.innerHTML = html;
  return div;
};
/** Restart a CSS animation class */
const kick = (el: Element, cls: string) => {
  el.classList.remove(cls);
  void (el as HTMLElement).offsetWidth;
  el.classList.add(cls);
};
const show = (el: HTMLElement | null, cls = 'enter') => {
  if (!el) return;
  el.hidden = false;
  kick(el, cls);
};
/** The canvas's zoom: rects are in page px, transforms inside in app px */
const zoomOf = (c: HTMLElement, form: Form) =>
  c.getBoundingClientRect().width / (form === 'desk' ? 1280 : 390);

/** Lists: the task opens (beside the list, or as the phone's card), a checklist item is ticked */
async function lists(c: HTMLElement, form: Form, { sleep, end }: Ctx) {
  const q = <T extends HTMLElement = HTMLElement>(s: string) => c.querySelector<T>(s)!;
  const after = parse(end());
  const row = q('[data-open]');
  await sleep(700);
  row.dataset.sel = '';
  await sleep(450);
  if (form === 'desk') {
    q('[data-main]').classList.add('with-detail');
    show(q('[data-detail]'));
  } else {
    delete row.dataset.sel;
    show(q('[data-scrim]'));
    show(q('[data-card-open]'));
  }
  await sleep(1500);
  const todo = q('[data-todo]');
  const items = [...todo.querySelectorAll<HTMLElement>('.cl-item')];
  const done = after.querySelector('[data-done]')
    ? [...after.querySelectorAll('[data-done] .cl-item')]
    : [];
  // The item to tick: the first one the end state has among the done (desk) or ticked (phone)
  const name =
    form === 'desk' ? done[0]?.textContent : after.querySelector('.cl-item.ticked')?.textContent;
  const item = items.find((el) => el.textContent === name);
  if (!item) return;
  const box = item.querySelector('.box')!;
  box.classList.add('on');
  kick(box, 'pop');
  if (form === 'phone') item.classList.add('ticked');
  // The task's progress, in the list behind
  const meta = row.querySelector('.meta');
  const metaAfter = after.querySelector('[data-open] .meta');
  if (meta && metaAfter) meta.replaceWith(metaAfter);
  if (form === 'phone') return;
  await sleep(650);
  kick(item, 'going');
  await sleep(260);
  item.remove();
  const moved = done[0]!.cloneNode(true) as HTMLElement;
  q('[data-done]').prepend(moved);
  kick(moved, 'coming');
  q('[data-done-count]').textContent = String(done.length);
}

/** Today: a new task is typed in plain words, its time lights up, and it lands in the list */
async function today(c: HTMLElement, form: Form, { sleep, end, demo }: Ctx) {
  const q = <T extends HTMLElement = HTMLElement>(s: string) => c.querySelector<T>(s)!;
  const after = parse(end());
  const qa = q('[data-qa]');
  const typed = q('[data-typed]');
  const when = q('[data-when]');
  const full = demo.today.typed;
  const at = full.lastIndexOf(demo.today.when);
  await sleep(600);
  if (form === 'phone') {
    kick(q('.fab'), 'press');
    await sleep(320);
    show(q('[data-scrim]'));
  }
  show(qa);
  await sleep(550);
  for (let i = 0; i < full.length; i++) {
    if (at >= 0 && i >= at) when.textContent += full[i];
    else typed.textContent += full[i];
    await sleep(full[i] === ' ' ? 110 : 75);
  }
  await sleep(200);
  when.classList.add('lit');
  show(q('[data-qa-chip]'), 'pop');
  await sleep(1100);
  kick(q('[data-save]'), 'press');
  await sleep(260);
  kick(qa, 'leave');
  if (form === 'phone') q('[data-scrim]').hidden = true;
  await sleep(220);
  qa.hidden = true;
  const rows = q('[data-into] .rows');
  const fresh = after.querySelector('[data-into] .rows > .row:last-child') as HTMLElement;
  rows.append(fresh);
  kick(fresh, 'flash');
  q('[data-into] [data-count]').textContent = String(rows.children.length);
}

/** Boards: a card is picked up and dropped at the end of the next column */
async function board(c: HTMLElement, form: Form, { sleep, end }: Ctx) {
  const q = <T extends HTMLElement = HTMLElement>(s: string) => c.querySelector<T>(s)!;
  const after = parse(end());
  const card = q('[data-card]');
  const to = after.querySelector('[data-card]')!.closest<HTMLElement>('[data-col]')!.dataset.col!;
  const target = q(`[data-col="${to}"] .rows`);
  await sleep(800);
  const k = zoomOf(c, form);
  const from = card.getBoundingClientRect();
  card.classList.add('lift');
  card.style.transform = 'scale(1.03) rotate(-1.5deg)';
  await sleep(320);
  const ph = document.createElement('div');
  ph.className = 'ph';
  target.append(ph);
  const spot = ph.getBoundingClientRect();
  void ph.offsetHeight;
  ph.style.height = `${card.offsetHeight}px`;
  if (form === 'phone') {
    const track = q('[data-track]');
    const col = target.closest<HTMLElement>('[data-col]')!;
    track.style.transform = `translateX(${-(col.offsetLeft - 16)}px)`;
  }
  card.style.transform = `translate(${(spot.left - from.left) / k}px, ${(spot.top - from.top) / k}px) scale(1.03) rotate(-1.5deg)`;
  await sleep(760);
  // The drop: the card takes its spot, the gap it left closes
  const gap = document.createElement('div');
  gap.className = 'gap';
  gap.style.height = `${card.offsetHeight}px`;
  card.replaceWith(gap);
  ph.replaceWith(card);
  card.style.transition = 'none';
  card.style.transform = '';
  void card.offsetHeight;
  card.style.transition = '';
  card.classList.remove('lift');
  void gap.offsetHeight;
  gap.style.height = '0px';
  for (const col of c.querySelectorAll<HTMLElement>('[data-col]')) {
    const n = after.querySelector(`[data-col="${col.dataset.col}"] [data-count]`)?.textContent;
    const count = col.querySelector('[data-count]');
    if (count && n) count.textContent = n;
  }
  await sleep(320);
  gap.remove();
}

/** Calendar: a task without a time is dragged onto an hour (desktop); the phone's month gets it */
async function calendar(c: HTMLElement, form: Form, { sleep, end }: Ctx) {
  const q = <T extends HTMLElement = HTMLElement>(s: string) => c.querySelector<T>(s)!;
  const after = parse(end());
  const block = after.querySelector<HTMLElement>('[data-dropped]');
  if (!block) return;
  const off = block.closest<HTMLElement>('[data-off]')!.dataset.off!;
  if (form === 'phone') {
    await sleep(800);
    kick(q('.fab'), 'press');
    await sleep(500);
    const day = q(`.md[data-off="${off}"]`);
    day.classList.add('glow');
    await sleep(300);
    day.append(block);
    kick(block, 'drop');
    await sleep(1400);
    day.classList.remove('glow');
    return;
  }
  const chip = q('[data-drag]');
  const day = q(`.day[data-off="${off}"]`);
  await sleep(900);
  const k = zoomOf(c, form);
  const from = chip.getBoundingClientRect();
  block.style.visibility = 'hidden';
  day.append(block);
  const spot = block.getBoundingClientRect();
  chip.classList.add('lift');
  chip.style.transform = 'scale(1.04)';
  await sleep(300);
  chip.style.transform = `translate(${(spot.left - from.left) / k}px, ${(spot.top - from.top) / k}px)`;
  await sleep(850);
  chip.remove();
  block.style.visibility = '';
  kick(block, 'drop');
}

/** Routines: today's circle gets its check-in, the streak grows */
async function routines(c: HTMLElement, _form: Form, { sleep, end }: Ctx) {
  const after = parse(end());
  const row = c.querySelector<HTMLElement>('[data-tick]')!;
  const rowAfter = after.querySelector<HTMLElement>('[data-tick]')!;
  await sleep(1300);
  const cell = rowAfter.querySelector('.cell.now')!;
  row.querySelector('.cell.now')!.replaceWith(cell);
  kick(cell, 'pop');
  await sleep(350);
  const streak = rowAfter.querySelector('.streak')!;
  row.querySelector('.streak')!.replaceWith(streak);
  kick(streak, 'bump');
}

const SCENES: Record<View, (c: HTMLElement, form: Form, ctx: Ctx) => Promise<void>> = {
  lists,
  today,
  board,
  calendar,
  routines,
};
export const play = (view: View, form: Form, c: HTMLElement, ctx: Ctx) =>
  SCENES[view](c, form, ctx);
