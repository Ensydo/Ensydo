import {
  errors as pw,
  expect,
  type BrowserContext,
  type Locator,
  type Page,
} from '@playwright/test';
import { createItem, orderBetween, type SyncEngine } from '@ensydo/kernel';
import { held, heldIn, placesOn, type Held, type HeldTask } from './held';
import {
  aimDrag,
  allLists,
  cardLeft,
  entriesLanded,
  headerAdd,
  inNewList,
  layers,
  localDay,
  phoneTool,
  phoneView,
  settled,
  tasks,
} from './helpers';

/**
 * A random user (wfgdxuBA): does what a person does in the real app, seeded, and keeps its own
 * account of it. After every step the app must have no error, something on its screen, nothing
 * stuck, and its core must hold what was done; now and then another device of the account too.
 * Taken over from the native Android app's (apps/android/native/monkey).
 */

/** The app is wrong. Anything else a step throws is a `Missed`, or the test's own fault. */
export class Broken extends Error {}
/** The screen had nothing for this step (no row to tick); not an error, another step is taken */
export class Missed extends Error {}

/** Why a press found nothing: what it waited for and what it last met, on one line */
export function missedBy(message: string) {
  const lines = message.split('\n').map((l) => l.trim().slice(0, 160));
  return [...lines.slice(0, 3), ...lines.slice(3).slice(-6)].join(' | ');
}

/** mulberry32: the same seed makes the same choices while the screens are the same */
export function seeded(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Known = Omit<HeldTask, 'notes' | 'section' | 'files'> & {
  /** undefined: wherever the app put it (then read from the core) */
  section: string | null | undefined;
  /** The words written into its description */
  notes: string[];
  /** A comment begun and not sent, on this device */
  draft: string;
};

/** How long a press may wait for its button */
const PRESS = 4000;
/** How long the screen and the core have to show what was done */
const SHOWS = 10_000;
const OPEN =
  '[role=dialog]:visible, [data-slot=popover-content]:visible, [role=menu]:visible, [role=listbox]:visible, [data-testid=task-detail]:visible, ' +
  '[data-testid=new-task-card]:visible, [data-testid=nav-menu-places]:visible, [data-testid=nav-menu-go]:visible';

export interface Setting {
  page: Page;
  seed: number;
  /** A finger and a phone's width, else a mouse and keys */
  phone: boolean;
  /** Another device of the account */
  other: SyncEngine;
}

export class RandomUser {
  page: Page;
  readonly #ctx: BrowserContext;
  readonly #phone: boolean;
  readonly #other: SyncEngine;
  readonly #random: () => number;
  /** By title: no two tasks have the same */
  #tasks = new Map<string, Known>();
  #trash = new Set<string>();
  #lists: string[] = [];
  #sections: string[] = [];
  #areas: string[] = [];
  /** As it was before the last change, when Undo takes that back */
  #before: { tasks: Map<string, Known>; trash: Set<string> } | null = null;
  /** The Undo that showed before the last change (its entry), so not that change's */
  #undoWas: string | null = null;
  /** The last change is one a page going away keeps (kept-edits.ts) */
  #kept = false;
  /** Dragged, with its subtasks: where they are now is read from the core, the rest stayed */
  #moved: string[] = [];
  /** Dragged in a view: sorted by priority, it takes its neighbour's (group-drop.ts) */
  #takes: { title: string; priorities: number[] } | null = null;
  #words = 0;
  #offline = false;
  /** The page shown, as gone to; null: somewhere else (Back, a search) */
  #at: string | null = null;
  /** The new task typed and left: the next new task's card brings it back */
  #draft: string | null = null;
  /** The page is new since the last look: the start, or a reload it did itself */
  #loaded = true;
  readonly did: string[] = [];
  #step = 0;
  #missed = 0;
  readonly #errors: string[] = [];
  /** What the console said last: with a red, why the app says something went wrong */
  readonly console: string[] = [];

  constructor({ page, seed, phone, other }: Setting) {
    this.page = page;
    // (The test itself has no time limit in the nightly: a click on what isn't there says so.)
    page.setDefaultTimeout(60_000);
    this.#ctx = page.context();
    this.#phone = phone;
    this.#other = other;
    this.#random = seeded(seed);
    this.#listen(page);
  }

  #listen(page: Page) {
    page.on('pageerror', (e) => this.#errors.push(`${e.message}\n${e.stack ?? ''}`));
    page.on('console', (said) => {
      if (said.type() === 'error') this.console.push(`${said.text()} (step ${this.#step})`);
    });
    page.on('crash', () => this.#errors.push('the tab crashed'));
  }

  // --- choices and words

  #chance = (p: number) => this.#random() < p;
  #one = <T>(of: readonly T[], what = 'something'): T => {
    if (!of.length) throw new Missed(what);
    return of[Math.floor(this.#random() * of.length)]!;
  };
  /** A word nobody else has, and nothing in it the app would take out of a title */
  #word() {
    let n = ++this.#words;
    let letters = '';
    do {
      letters += 'bdfgklmnprstvz'[n % 14]! + 'aeiou'[Math.floor(n / 14) % 5]!;
      n = Math.floor(n / 70);
    } while (n);
    return `Qu${letters}x`;
  }
  #told(...words: string[]) {
    this.did.push(`${this.#step}: ${words.join(' ')}`);
    console.log(`  ${this.did.at(-1)!}`);
  }

  /** The model changes: `undo`: the app offers one for it */
  #change(change: () => void, { undo = false, kept = true } = {}) {
    this.#before = undo
      ? { tasks: structuredClone(this.#tasks), trash: new Set(this.#trash) }
      : null;
    change();
    this.#kept = kept;
  }

  #new(title: string, of: Partial<Known> = {}) {
    this.#tasks.set(title, {
      title,
      list: 'Inbox',
      section: null,
      parent: null,
      note: false,
      done: false,
      priority: 0,
      day: null,
      checklist: [],
      notes: [],
      comments: [],
      draft: '',
      ...of,
    });
  }

  // --- where it is

  get #detail() {
    return this.page.getByTestId('task-detail').filter({ visible: true });
  }
  get #field() {
    return this.#detail.getByLabel('Title', { exact: true });
  }
  /** By its own title: a subtask's row names its parent too. */
  #row = (title: string) =>
    tasks(this.page)
      .filter({
        has: this.page
          .getByTestId('task-title')
          .filter({ hasText: new RegExp(`^\\s*${title}\\s*$`) }),
      })
      .first();
  #press = (el: Locator) =>
    this.#phone ? el.tap({ timeout: PRESS }) : el.click({ timeout: PRESS });
  /**
   * In the sidebar, on its icon: with a board scrolled sideways only the icons stay out, and the
   * rest of the button is under the board.
   */
  #pressIcon = (el: Locator) => el.first().click({ timeout: PRESS, position: { x: 14, y: 14 } });

  /** The titles of the rows shown */
  #shown = () =>
    tasks(this.page).evaluateAll((rows) =>
      rows.flatMap((r) => {
        const title = r.querySelector('[data-testid=task-title]');
        const box = r.getBoundingClientRect();
        return title && box.width && box.height ? [title.textContent.trim()] : [];
      }),
    );

  async #closed() {
    if (await this.page.locator(OPEN).count()) await this.home();
  }

  /** What's pressed next offers an Undo: which one shows before it */
  async #offersUndo() {
    // (A phone shows the last one again once a sheet is gone.)
    await settled(this.page);
    this.#undoWas = await this.page
      .getByTestId('undo-dock')
      .evaluateAll((all) => all.at(-1)?.getAttribute('data-entry') ?? null);
  }

  /** The task (not a note) that's open; opens one when none is, or not one that `can` */
  #task = (can: (t: Known) => boolean = () => true) => this.#opened((t) => !t.note && can(t));

  async #opened(can: (t: Known) => boolean = () => true): Promise<Known> {
    // (A card on its way out is none: the task just added, or deleted.)
    const title = await this.#openTitle();
    if (title !== null) {
      const task = this.#tasks.get(title);
      if (task && can(task)) return task;
      if (task) return this.#open(can);
      // (One just deleted: its card is on its way out.)
      if (this.#trash.has(title))
        await this.#sees(`the deleted ${title}'s details close`, () =>
          expect(this.#detail).toHaveCount(0, { timeout: SHOWS }),
        );
      // (`i` opens a new task's card, with the one left last time.)
      else if (title && title !== this.#draft)
        throw new Broken(`the open task's title is ${JSON.stringify(title)}`);
    }
    return this.#open(can);
  }

  async #open(can: (t: Known) => boolean = () => true): Promise<Known> {
    await this.#closed();
    const rows = (await this.#rows()).filter((t) => can(this.#tasks.get(t)!));
    const title = this.#one(rows, 'a row');
    this.#told('open', title);
    // (A list just gone to still comes in: pressed then, it's the row that came under the finger.)
    await settled(this.page);
    await this.#press(this.#row(title).getByTestId('task-title'));
    await this.#sees(`${title}'s details open`, () =>
      expect(this.#field).toHaveValue(title, { timeout: SHOWS }),
    );
    return this.#tasks.get(title)!;
  }

  #rows = async () => (await this.#shown()).filter((t) => this.#tasks.has(t)).sort();

  /** Something the app must show; `Broken` when it doesn't */
  async #sees(what: string, look: () => Promise<unknown>) {
    try {
      await look();
    } catch (e) {
      throw new Broken(`expected: ${what}\n${e instanceof Error ? e.message : String(e)}`);
    }
  }

  /**
   * Leaves everything open, with Back or Escape as a person does: something that doesn't go away
   * with it is stuck.
   */
  async home() {
    const { page } = this;
    for (let i = 0; i < 12; i++) {
      // (A card just closed still has its entry until the app's own Back has left it: counted, the
      // Back pressed for it came after that one and left the list too.)
      await this.#sees('its own Back to land', async () => {
        await entriesLanded(page);
        await cardLeft(page);
      });
      if (!(await page.locator(OPEN).count())) return;
      if (this.#phone && (await layers(page)) > 0) await page.goBack({ timeout: PRESS });
      else await page.keyboard.press('Escape');
      await expect(page.locator(OPEN))
        .toHaveCount(0, { timeout: 500 })
        .catch(() => undefined);
    }
    const open = await page
      .locator(OPEN)
      .evaluateAll((all) =>
        all.map((e) => e.getAttribute('data-testid') ?? e.getAttribute('role')),
      );
    throw new Broken(`stuck: ${open.join(', ')} doesn't go away with Escape or Back`);
  }

  // --- what a person does; each throws Missed when the screen has nothing for it

  async #goTo(place: string) {
    await this.#closed();
    this.#told('go to', place);
    if (this.#phone) await phoneView(this.page, place);
    else {
      // (The calendar and the routines have a sidebar of their own.)
      if (this.#at === null) await this.#pressIcon(this.page.getByTestId('tool-tasks'));
      await this.#pressIcon(
        this.page
          .locator('[data-sidebar=sidebar]')
          .getByRole('link', { name: new RegExp(`^${place}`) }),
      );
    }
    await this.#sees(`the page ${place}`, () =>
      expect(this.page.getByRole('heading', { level: 1 }).first()).toHaveText(place, {
        timeout: SHOWS,
      }),
    );
    this.#at = place;
  }

  go = () => this.#goTo(this.#one(['Inbox', 'Today', 'Upcoming', ...this.#lists, ...this.#lists]));

  add = async () => {
    const { page } = this;
    await this.#closed();
    // (The calendar and the routines add things of their own.)
    if (this.#at === null) await this.go();
    const title = `${this.#word()} ${this.#word()}`;
    const abandoned = this.#chance(0.1);
    this.#told(abandoned ? 'type a new task and leave it' : 'add', title);
    // (A phone shows it as a card or, where the card doesn't fit, as a sheet.)
    const card = page.locator('[data-testid=new-task-card], [data-testid=new-task-sheet]');
    let over: Known | undefined;
    if (this.#phone) await this.#press(page.getByTestId('fab-add'));
    else {
      const row = page.locator('main [data-testid=task]:hover').getByTestId('task-title');
      const [title] = await row.allInnerTexts();
      over = this.#tasks.get(title?.trim() ?? '');
      await page.keyboard.press('t');
    }
    await this.#sees("the new task's card", () => expect(card).toBeVisible({ timeout: SHOWS }));
    const field = card.getByLabel('Title');
    await field.fill(title, { timeout: PRESS });
    this.#draft = abandoned ? title : null;
    if (abandoned) return this.home();
    await field.press('Enter');
    const list = this.#lists.includes(this.#at!) ? this.#at! : 'Inbox';
    // (A phone's + adds to the section in sight, `t` to the one worked in last.)
    // (Added in one of these it's for a day: `t` below the open task under the pointer, for its.)
    const first = { Today: localDay(0), Upcoming: localDay(1) }[this.#at!];
    const day = first ? ((over?.done ? null : over?.day) ?? first) : null;
    this.#change(() => this.#new(title, { list, section: undefined, day }));
  };

  open = async () => void (await this.#open());

  rename = async () => {
    const task = await this.#opened();
    const word = this.#word();
    const was = task.title;
    this.#told('rename', was, 'to', `${was} ${word}`);
    await this.#press(this.#field);
    // (End alone stops at the end of its first line, where a long title wraps.)
    await this.page.keyboard.press('Control+End');
    await this.page.keyboard.type(` ${word}`);
    this.#change(() => {
      this.#tasks.delete(was);
      task.title = `${was} ${word}`;
      this.#tasks.set(task.title, task);
      for (const t of this.#tasks.values()) if (t.parent === was) t.parent = task.title;
    });
  };

  notes = async () => {
    const task = await this.#opened();
    const word = this.#word();
    this.#told('write in the description of', task.title, word);
    const field = task.note ? 'Note' : 'Description';
    // (By its role: a note's icon has the same label.)
    await this.#press(this.#detail.getByRole('textbox', { name: field, exact: true }));
    await this.page.keyboard.press('Control+End');
    await this.page.keyboard.type(` ${word}`);
    this.#change(() => task.notes.push(word));
  };

  /** Scrolled to the middle first: at the edge the band below a phone's details is over it */
  async #pressInside(el: Locator) {
    await el.evaluate((e) => e.scrollIntoView({ block: 'center' }), undefined, { timeout: PRESS });
    await settled(this.page);
    await this.#press(el);
  }

  /** The field for a comment on `task`, the cursor at its end: what was begun before is in it */
  async #commentField(task: Known) {
    const bar = this.#detail.getByTestId('comment-bar');
    const field = bar.getByRole('textbox', { name: 'Add a comment' });
    if (!(await field.count())) {
      const small = bar.getByTestId('comment-open');
      if (await small.count()) await this.#pressInside(small);
      else {
        await this.#press(this.#detail.getByTestId('detail-more'));
        await this.#press(this.page.getByTestId('add-comment'));
      }
    }
    await this.#sees(`the comment begun on ${task.title}: ${JSON.stringify(task.draft)}`, () =>
      expect(field).toHaveText(task.draft, { timeout: SHOWS }),
    );
    await this.#pressInside(field);
    await this.page.keyboard.press('Control+End');
    return { bar, field };
  }

  comment = async () => {
    const task = await this.#opened();
    const { bar, field } = await this.#commentField(task);
    const word = this.#word();
    const text = task.draft ? `${task.draft} ${word}` : word;
    const typed = task.draft ? ` ${word}` : word;
    if (this.#chance(0.35)) {
      this.#told('begin a comment on', task.title, text);
      await this.page.keyboard.type(typed);
      this.#change(() => (task.draft = text));
      return;
    }
    const file = !this.#offline && this.#chance(0.25);
    this.#told(file ? 'comment with a file on' : 'comment on', task.title, text);
    await this.page.keyboard.type(typed);
    if (file) {
      await bar.getByTestId('comment-attach-input').setInputFiles({
        name: `${word}.txt`,
        mimeType: 'text/plain',
        buffer: Buffer.from(word),
      });
      await expect(bar.getByTestId('comment-file')).toHaveCount(1, { timeout: PRESS });
    }
    if (!this.#phone && this.#chance(0.5)) await field.press('Enter', { timeout: PRESS });
    else await this.#press(bar.getByRole('button', { name: 'Send comment' }));
    // (Files picked aren't kept as a page goes away, only what's typed.)
    this.#change(() => ((task.draft = ''), task.comments.push(text)), { kept: !file });
    if (!file) return;
    // Typed while it's still on its way: it's the next comment's.
    const next = this.#word();
    this.#told('type on while it uploads', next);
    await this.#pressInside(field);
    await this.page.keyboard.press('Control+End');
    await this.page.keyboard.type(next);
    await this.#sees(`the comment with ${word}.txt sent, ${next} still in the field`, async () => {
      await expect(this.#comment(text)).toHaveCount(1, { timeout: SHOWS });
      await expect(bar.getByTestId('comment-file')).toHaveCount(0, { timeout: SHOWS });
      await expect(field).toContainText(next, { timeout: SHOWS });
    });
    task.draft = (await field.innerText()).trim();
  };

  #comment = (text: string) =>
    this.#detail
      .getByTestId('comment')
      .filter({ has: this.page.getByTestId('comment-body').getByText(text, { exact: true }) });

  /** An own comment's menu */
  async #commentMenu(item: string) {
    const task = await this.#opened((t) => t.comments.length > 0);
    const text = this.#one(task.comments, 'a comment');
    const comment = this.#comment(text);
    await this.#sees(`the comment ${text} on ${task.title}`, () =>
      expect(comment).toHaveCount(1, { timeout: SHOWS }),
    );
    await this.#pressInside(comment.getByRole('button', { name: 'Comment menu' }));
    return {
      task,
      text,
      press: () => this.#press(this.page.getByRole('menuitem', { name: item })),
    };
  }

  editComment = async () => {
    const { task, text, press } = await this.#commentMenu('Edit comment');
    await press();
    const word = this.#word();
    this.#told('edit the comment', text, 'on', task.title, 'adding', word);
    const edit = this.#detail.getByTestId('comment-edit');
    await this.#sees(`the comment ${text} to edit`, () =>
      expect(edit.getByRole('textbox')).toHaveText(text, { timeout: SHOWS }),
    );
    await this.#pressInside(edit.getByRole('textbox'));
    await this.page.keyboard.press('Control+End');
    await this.page.keyboard.type(` ${word}`);
    await this.#pressInside(
      this.#detail.getByTestId('comment').getByRole('button', { name: 'Save', exact: true }),
    );
    this.#change(
      () => (task.comments = task.comments.map((c) => (c === text ? `${text} ${word}` : c))),
    );
  };

  removeComment = async () => {
    const { task, text, press } = await this.#commentMenu('Delete comment');
    this.#told('delete the comment', text, 'on', task.title);
    await this.#offersUndo();
    await press();
    this.#change(() => (task.comments = task.comments.filter((c) => c !== text)), {
      undo: true,
      kept: false,
    });
    if (this.#chance(0.5)) await this.undo();
  };

  day = async () => {
    const task = await this.#task();
    const [words, days] = this.#one([
      ['today', 0],
      ['tomorrow', 1],
      ['in 3 days', 3],
    ] as const);
    this.#told('for', words, task.title);
    await this.#press(this.#detail.getByRole('button', { name: /^When\b/ }));
    const type = this.page.getByTestId('due-editor').getByTestId('when-type');
    await type.fill(words, { timeout: PRESS });
    await expect(this.page.getByTestId('when-typed')).toBeVisible({ timeout: PRESS });
    await type.press('Enter');
    this.#change(() => (task.day = localDay(days)), { kept: false });
  };

  checklist = async () => {
    const task = await this.#task();
    const add = this.#detail.getByTestId('checklist-add');
    if (!(await add.count())) await this.#press(this.#detail.getByTestId('checklist-toggle'));
    const word = this.#word();
    this.#told('add the line', word, 'to the checklist of', task.title);
    await add.fill(word, { timeout: PRESS });
    await add.press('Enter');
    this.#change(() => task.checklist.push(`[ ] ${word}`));
  };

  tickLine = async () => {
    const task = await this.#task((t) => t.checklist.length > 0);
    const line = this.#one(task.checklist, 'a checklist line');
    const word = line.slice(4);
    const item = this.#detail.getByTestId('checklist-item');
    const at = (
      await item.evaluateAll((all) =>
        all.map(
          (e) =>
            e.textContent +
            [...e.querySelectorAll('input,textarea')]
              .map((f) => (f as HTMLInputElement).value)
              .join(),
        ),
      )
    ).findIndex((t) => t.includes(word));
    if (at < 0) throw new Broken(`the checklist of ${task.title} doesn't show ${word}`);
    this.#told('tick the line', word, 'of', task.title);
    await this.#press(item.nth(at).getByRole('checkbox'));
    const now = line.startsWith('[x]') ? `[ ] ${word}` : `[x] ${word}`;
    this.#change(() => (task.checklist = task.checklist.map((l) => (l === line ? now : l))));
  };

  subtask = async () => {
    const task = await this.#task((t) => t.parent === null && !t.done);
    const add = this.#detail.getByLabel('Add a subtask');
    if (!(await add.count())) {
      await this.#press(this.#detail.getByTestId('detail-more'));
      await this.#press(this.page.getByTestId('menu-subtask'));
    }
    const title = `${this.#word()} ${this.#word()}`;
    this.#told('add the subtask', title, 'to', task.title);
    await add.fill(title, { timeout: PRESS });
    await add.press('Enter');
    const { list, section } = task;
    this.#change(() => this.#new(title, { list, section, parent: task.title }));
  };

  /** Those with subtasks or an open checklist may ask first: not this user's business. */
  #free = (t: Known) =>
    !t.checklist.some((l) => l.startsWith('[ ]')) &&
    ![...this.#tasks.values()].some((o) => o.parent === t.title);

  tick = async () => {
    await this.#closed();
    const title = this.#one(
      (await this.#rows()).filter(
        (t) => !this.#tasks.get(t)!.note && this.#free(this.#tasks.get(t)!),
      ),
      'a row to tick',
    );
    const task = this.#tasks.get(title)!;
    this.#told(task.done ? 'untick' : 'tick', title);
    await this.#offersUndo();
    await this.#press(this.#row(title).getByRole('checkbox').first());
    this.#change(() => (task.done = !task.done), { undo: !task.done });
    if (task.done && this.#chance(0.35)) await this.undo();
  };

  priority = async () => {
    const task = await this.#task();
    const [name, value] = this.#one([
      ['No priority', 0],
      ['Low', 1],
      ['Medium', 2],
      ['High', 3],
    ] as const);
    this.#told('priority', name, 'for', task.title);
    await this.#press(this.#detail.getByTestId('detail-more'));
    await this.#press(
      this.page.getByTestId('menu-priorities').getByRole('menuitemradio', { name }).first(),
    );
    this.#change(() => (task.priority = value));
  };

  #under = (title: string): string[] => [
    title,
    ...[...this.#tasks.values()]
      .filter((t) => t.parent === title)
      .flatMap((t) => this.#under(t.title)),
  ];

  remove = async () => {
    const task = await this.#opened();
    this.#told('delete', task.title);
    await this.#press(this.#detail.getByTestId('detail-more'));
    await this.#offersUndo();
    await this.#press(this.page.getByTestId('detail-delete'));
    this.#change(
      () => {
        for (const t of this.#under(task.title)) {
          this.#tasks.delete(t);
          this.#trash.add(t);
        }
      },
      { undo: true },
    );
    // (On a phone its card goes once the deletion is stored, and then leaves its entry: the app's
    // Back, which cancels a reload begun just before it. As a person, who sees the card go first.)
    if (this.#phone)
      await this.#sees(`the deleted ${task.title}'s details close`, () =>
        expect(this.#detail).toHaveCount(0, { timeout: SHOWS }),
      );
    if (this.#chance(0.6)) await this.undo();
  };

  move = async () => {
    const task = await this.#opened((t) => t.parent === null);
    const to = this.#one(this.#lists.filter((l) => l !== task.list));
    this.#told('move', task.title, 'to', to);
    await this.#press(this.#detail.getByTestId('detail-more'));
    await this.#offersUndo();
    await this.#press(this.page.getByTestId('more-move'));
    // (A list with sections opens them first; the list itself is the first there.)
    const target = this.page.getByTestId('move-target').filter({ hasText: to });
    const sections = this.page.getByTestId('move-list').filter({ hasText: to });
    // (On a computer an area opens its lists first, once there are areas of the user's own.)
    const areas = this.page.getByTestId('move-area');
    await expect(target.or(sections).or(areas).first()).toBeVisible({ timeout: PRESS });
    for (let i = 0; i < (await areas.count()) && !(await target.or(sections).count()); i++) {
      await this.#press(areas.nth(i));
      await settled(this.page);
    }
    await this.#sees(`${to} to move to`, () =>
      expect(target.or(sections).first()).toBeVisible({ timeout: PRESS }),
    );
    if (await sections.count()) await this.#press(sections.first());
    // Its files are copied on the server: without a connection the app says so and moves nothing.
    const all = this.#under(task.title);
    const refused =
      this.#offline &&
      (await held(this.page)).tasks.some((t) => t.files > 0 && all.includes(t.title));
    await this.#press(target.first());
    if (refused) {
      this.#told('(its files need a connection)');
      const note = this.page
        .getByTestId('crash-toast')
        .filter({ hasText: 'Attachments need a connection' });
      await this.#sees('that its files need a connection', () =>
        expect(note).toBeVisible({ timeout: SHOWS }),
      );
      // (Escape on it: a phone's has no × while it offers to send a report, it's swiped away.)
      await note.getByRole('button').first().press('Escape', { timeout: PRESS });
      await this.#sees('that note gone', () => expect(note).toHaveCount(0, { timeout: SHOWS }));
      return this.#change(() => undefined, { kept: false });
    }
    this.#change(
      () => {
        for (const t of all) Object.assign(this.#tasks.get(t)!, { list: to, section: null });
      },
      { undo: true, kept: false },
    );
    if (this.#chance(0.4)) await this.undo();
  };

  undo = async () => {
    if (!this.#before) throw new Missed('something to undo');
    // (A phone shows it once the task's sheet is gone. The one from before is there until then, and
    // would undo that.)
    if (this.#phone) await this.#closed();
    const button = this.page
      .locator(`[data-testid=undo-dock]:not([data-entry="${this.#undoWas}"])`)
      .filter({ visible: true })
      .getByTestId('undo');
    await this.#sees('an Undo', () => expect(button).toBeVisible({ timeout: SHOWS }));
    this.#told('undo');
    if (!this.#phone && this.#chance(0.5)) {
      // (In a field it takes back what was typed there, as everywhere.)
      await this.page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await this.page.keyboard.press('Control+z');
    } else await this.#press(button);
    const { tasks, trash } = this.#before;
    this.#change(() => ([this.#tasks, this.#trash] = [tasks, trash]), { kept: false });
  };

  drag = async () => {
    await this.#closed();
    const rows = (await this.#rows()).filter((t) => !this.#tasks.get(t)!.done);
    const what = this.#one(rows, 'a row');
    const onto = this.#one(
      // (Not its own subtasks: they fold away as it's lifted.)
      rows.filter((t) => !this.#under(what).includes(t)),
      'a second row',
    );
    const { page } = this;
    await settled(page);
    const [a, b] = await Promise.all([
      this.#row(what).boundingBox(),
      this.#row(onto).boundingBox(),
    ]);
    const high = page.viewportSize()!.height;
    if (!a || !b || [a, b].some((r) => r.y < 80 || r.y + r.height > high - 120))
      throw new Missed('two rows on the screen');
    // (A finger here goes up or down only. Beside each other on a board it stays where it is, and a
    // finger held still picks the row.)
    if (this.#phone && Math.abs(a.x - b.x) > a.width / 2) throw new Missed('two rows in a column');
    const below = b.y > a.y;
    this.#told('drag', what, below ? 'below' : 'above', onto);
    this.#moved = [what, ...this.#under(what)];
    const place = await page.getByRole('heading', { level: 1 }).first().innerText();
    const inList = this.#lists.includes(place);
    // (Only Today sorts by it, defaultConfig in lib/arrange.ts.)
    if (place === 'Today')
      this.#takes = { title: what, priorities: rows.map((t) => this.#tasks.get(t)!.priority) };
    // The rows as they show just before it's let go, its gap among them
    let held: string[] = [];
    const letGo = async () => {
      await settled(page);
      held = await this.#shown();
    };
    if (this.#phone) await this.#fingerDrag(a, b, letGo);
    else {
      await page.mouse.move(a.x + 60, a.y + a.height / 2);
      await page.mouse.down();
      await page.mouse.move(a.x + 60, a.y + a.height / 2 + (below ? 12 : -12), { steps: 4 });
      try {
        // (Where it can't go, it's dropped where it is: nothing may be lost by that either.)
        if (this.#chance(0.5)) await aimDrag(page, what, onto, below, SHOWS).catch(() => undefined);
        else await page.mouse.move(b.x + 60, b.y + b.height / 2, { steps: 8 });
        await letGo();
      } finally {
        await page.mouse.up();
      }
    }
    this.#change(() => undefined, { kept: false });
    await settled(page);
    // In a list it stays where it was let go. (In a view the day or the sorting decides.)
    if (!inList) return;
    await this.#here();
    const own = (titles: string[]) => titles.filter((t) => this.#tasks.get(t)?.parent === null);
    await this.#sees(`${what} where it was let go`, () =>
      expect.poll(async () => own(await this.#shown()), { timeout: SHOWS }).toEqual(own(held)),
    );
  };

  /** Held until the row lifts, then moved */
  async #fingerDrag(
    a: { x: number; y: number; height: number },
    b: { y: number; height: number },
    letGo: () => Promise<void>,
  ) {
    const cdp = await this.#ctx.newCDPSession(this.page);
    const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', y?: number) =>
      cdp.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: y === undefined ? [] : [{ x: a.x + 120, y }],
      });
    const [from, to] = [a.y + a.height / 2, b.y + b.height / 2];
    await send('touchStart', from);
    await this.page.waitForTimeout(500);
    for (let i = 1; i <= 12; i++) {
      await send('touchMove', from + ((to - from) * i) / 12);
      await this.page.waitForTimeout(25);
    }
    await this.page.waitForTimeout(200);
    await letGo();
    await send('touchEnd');
    await cdp.detach();
  }

  search = async () => {
    const { page } = this;
    await this.#closed();
    const title = this.#one([...this.#tasks.values()].filter((t) => !t.done).map((t) => t.title));
    const word = title.split(' ')[0]!;
    this.#told('search for', word);
    if (this.#phone) await phoneTool(page, 'search');
    else await page.keyboard.press(this.#chance(0.5) ? '/' : 'Control+k');
    const input = page.locator(
      '[data-testid=search-input]:visible, [data-testid=fs-input]:visible',
    );
    await input.first().fill(word, { timeout: PRESS });
    const hit = page
      .locator('[data-testid=search-task]:visible, [data-testid=fs-result]:visible')
      .filter({ hasText: title })
      .first();
    await this.#sees(`${title} found by ${word}`, () =>
      expect(hit).toBeVisible({ timeout: SHOWS }),
    );
    if (this.#chance(0.5)) return this.home();
    this.#told('open it from the search');
    await this.#press(hit);
    this.#at = null;
    await this.#sees(`${title}'s details open`, () =>
      expect(this.#field).toHaveValue(title, { timeout: SHOWS }),
    );
  };

  tool = async () => {
    const tool = this.#one(['calendar', 'habits', 'history'] as const);
    await this.#closed();
    this.#told('open', tool);
    if (this.#phone) await phoneTool(this.page, tool);
    else
      await this.#press(
        this.page.getByTestId(tool === 'history' ? 'sidebar-history' : `tool-${tool}`).first(),
      );
    this.#at = null;
  };

  layout = async () => {
    await this.#closed();
    if (this.#at === null || !this.#lists.includes(this.#at)) throw new Missed('a list');
    this.#told('the other layout');
    const { page } = this;
    await this.#press(page.getByTestId('view-options'));
    const layout = page.getByRole('radiogroup', { name: 'Layout' });
    await this.#press(layout.getByRole('radio', { checked: false }).first());
    await this.home();
  };

  list = async () => {
    if (this.#lists.length > 5) throw new Missed('room for another list');
    await this.#closed();
    const name = this.#word();
    this.#told('make the list', name);
    if (this.#phone) await inNewList(this.page, name);
    else {
      const { page } = this;
      if (this.#at === null) await this.#pressIcon(page.getByTestId('tool-tasks'));
      await this.#pressIcon(page.getByTestId('sidebar-new'));
      await this.#press(page.getByRole('menuitem', { name: /^(New list|List)$/ }));
      const field = page.getByTestId('list-editor').getByLabel('Name', { exact: true });
      await field.fill(name, { timeout: PRESS });
      await field.press('Enter');
      await this.#sees(`the new list ${name}`, () =>
        expect(page.getByRole('heading', { level: 1 }).first()).toHaveText(name, {
          timeout: SHOWS,
        }),
      );
    }
    this.#at = name;
    this.#change(() => this.#lists.push(name), { kept: false });
  };

  note = async () => {
    const list = this.#at;
    if (list === null || !this.#lists.includes(list)) throw new Missed('a list');
    await this.#closed();
    const title = `${this.#word()} ${this.#word()}`;
    this.#told('add the note', title, 'to', list);
    if (!this.#phone && this.#chance(0.5)) await this.page.keyboard.press('n');
    else await headerAdd(this.page, 'note');
    const card = this.page.locator('[data-testid=new-task-card], [data-testid=new-task-sheet]');
    await this.#sees("the new note's card", () => expect(card).toBeVisible({ timeout: SHOWS }));
    const field = card.getByLabel('Title');
    await field.fill(title, { timeout: PRESS });
    await field.press('Enter');
    this.#change(() => this.#new(title, { list, section: undefined, note: true }));
  };

  area = async () => {
    if (this.#areas.length > 3) throw new Missed('room for another area');
    await this.#closed();
    const { page } = this;
    const name = this.#word();
    this.#told('make the area', name);
    if (this.#phone) {
      await this.#press((await allLists(page)).getByTestId('sidebar-new'));
      await this.#press(page.getByTestId('new-sheet').getByTestId('new-area'));
    } else {
      if (this.#at === null) await this.#pressIcon(page.getByTestId('tool-tasks'));
      await this.#pressIcon(page.getByTestId('sidebar-new'));
      await this.#press(page.getByTestId('new-area'));
    }
    const dialog = page.getByRole('dialog').filter({ visible: true });
    await dialog.getByLabel('Name').fill(name, { timeout: PRESS });
    await this.#press(dialog.getByRole('button', { name: 'Create area' }));
    // (Its own page opens.)
    this.#at = null;
    this.#change(() => this.#areas.push(name), { kept: false });
  };

  section = async () => {
    const list = this.#at;
    if (list === null || list === 'Inbox' || !this.#lists.includes(list))
      throw new Missed('a list');
    if (this.#sections.length > 8) throw new Missed('room for another section');
    await this.#closed();
    const name = this.#word();
    this.#told('make the section', name, 'in', list);
    await headerAdd(this.page, 'section');
    const field = this.page.getByLabel('Section name');
    await field.fill(name, { timeout: PRESS });
    await field.press('Enter');
    this.#change(() => this.#sections.push(`${list} / ${name}`), { kept: false });
    await this.page.keyboard.press('Escape');
  };

  back = async () => {
    const on = this.#chance(0.7);
    // (Not past the app's first page, to the empty tab before it.)
    if (
      !(await this.page.evaluate((on) => (on ? navigation.canGoBack : navigation.canGoForward), on))
    )
      throw new Missed(on ? 'a page to go back to' : 'a page to go forward to');
    this.#told(on ? 'Back' : 'Forward');
    this.#at = null;
    await (on ? this.page.goBack({ timeout: SHOWS }) : this.page.goForward({ timeout: SHOWS }));
    await this.#leaveDeleted();
  };

  /**
   * The open task's title, null with none open. One task's details at most, once those before are
   * gone: Back from one to another shows both for a moment, so it's read only with one there.
   */
  async #openTitle() {
    let title: string | null = null;
    await settled(this.page);
    await this.#sees("one task's details at most", () =>
      expect(async () => {
        const all = await this.#detail.count();
        expect(all).toBeLessThan(2);
        title = all ? await this.#field.inputValue({ timeout: 500 }) : null;
      }).toPass({ timeout: SHOWS, intervals: [100] }),
    );
    return title as string | null;
  }

  /** On the address of a task deleted since its details are shown again, as its link would */
  async #leaveDeleted() {
    const title = await this.#openTitle();
    if (title !== null && this.#trash.has(title)) await this.home();
  }

  keys = async () => {
    if (this.#phone) throw new Missed('a keyboard');
    await this.#closed();
    const key = this.#one(['?', 'l', 'b', 'i', 'h', 'f', 'g', 'j', 'k', 'ArrowDown', 'ArrowUp']);
    this.#told('press', key);
    await this.page.keyboard.press(key);
    this.#at = null;
  };

  network = async () => {
    this.#offline = !this.#offline;
    this.#told(this.#offline ? 'no connection' : 'the connection is back');
    // (The app's copy for a reload is there a moment after the first start.)
    if (this.#offline)
      await this.page.waitForFunction(() => !!navigator.serviceWorker.controller, undefined, {
        timeout: 60_000,
      });
    await this.#ctx.setOffline(this.#offline);
  };

  reload = async () => {
    this.#told('reload');
    await expect(this.page.locator('html[data-saving]')).toHaveCount(0, { timeout: SHOWS });
    await this.#again();
  };

  async #again() {
    // (Not Playwright's own wait for `load`: right after a deletion, whose page the app leaves, it
    // sometimes never ended, with the page loaded and working. The page itself is asked.)
    const { page } = this;
    await page.evaluate(() => ((window as unknown as { __before: boolean }).__before = true));
    const both = [
      page.reload({ timeout: 60_000 }),
      page.waitForFunction(
        () => !('__before' in window) && document.readyState === 'complete',
        undefined,
        { timeout: 60_000 },
      ),
    ];
    // (The one that comes second may fail unheard.)
    for (const one of both) one.catch(() => undefined);
    await Promise.race(both);
    this.#before = null;
    this.#loaded = true;
    await this.#sees('the app again', () =>
      expect(this.page.getByRole('main').first()).toBeVisible({ timeout: SHOWS }),
    );
    await this.#leaveDeleted();
    await this.#where();
  }

  /**
   * The page a reload comes back to: the one it was on. Only the Inbox has no address of its own
   * for a task open in it that's in another list since (`/t/<code>`, lib/routes.ts): that's the
   * task's link, which opens it in its list.
   */
  async #where() {
    if (this.#at === null) return;
    const title = await this.#openTitle();
    const list = title === null ? undefined : this.#tasks.get(title)?.list;
    const at = this.#at === 'Inbox' && list ? list : this.#at;
    await this.#sees(`the page ${at} after the reload`, () =>
      expect(this.page.locator('h1').first()).toHaveText(at, { timeout: SHOWS }),
    );
    this.#at = at;
  }

  /** The account's other device adds a task: it must come in here */
  elsewhere = async () => {
    if (this.#offline) throw new Missed('a connection');
    const title = `${this.#word()} ${this.#word()}`;
    const list = this.#one(this.#lists);
    await this.#other.sync();
    const all = await this.#other.storage.all();
    const of = all.find((r) => r.payload?.type === 'list' && r.payload.fields.name === list);
    if (!of) throw new Missed('that list there yet');
    this.#told('on the other device, add', title, 'to', list);
    const last = all
      .flatMap((r) =>
        r.payload?.type === 'item' && r.spaceId === of.spaceId ? [r.payload.fields.order] : [],
      )
      .sort()
      .at(-1);
    const order = orderBetween(last ?? null, null);
    await createItem(this.#other, of.spaceId, { title, order });
    await this.#other.sync();
    this.#new(title, { list });
    this.#kept = false;
  };

  static readonly STEPS: [keyof RandomUser, number][] = [
    ['add', 12],
    ['open', 6],
    ['rename', 7],
    ['notes', 7],
    ['comment', 7],
    ['editComment', 3],
    ['removeComment', 2],
    ['day', 4],
    ['checklist', 6],
    ['tickLine', 4],
    ['subtask', 4],
    ['tick', 10],
    ['priority', 4],
    ['remove', 4],
    ['move', 4],
    ['drag', 7],
    ['search', 4],
    ['go', 12],
    ['tool', 3],
    ['layout', 3],
    ['list', 1],
    ['section', 2],
    ['note', 4],
    ['area', 1],
    ['back', 7],
    ['keys', 3],
    ['network', 3],
    ['reload', 3],
    ['elsewhere', 3],
  ];

  // --- the checks

  /** After every step: no error, and something on the screen that's right */
  async #look() {
    const { page } = this;
    if (this.#errors.length) throw new Broken(`an error in the app: ${this.#errors.join('\n')}`);
    const same = await page.evaluate(() => {
      const w = window as unknown as { __same?: true };
      const was = !!w.__same;
      w.__same = true;
      return was;
    });
    if (!same && !this.#loaded) throw new Broken('the page loaded again by itself');
    this.#loaded = false;
    await this.#sees('a page with something on it', async () => {
      await expect(page.getByRole('main').first()).toBeVisible({ timeout: SHOWS });
      await expect
        .poll(() => page.locator('body').innerText(), { timeout: SHOWS })
        .toMatch(/\S{2}/);
      await expect(page.locator('[data-testid=crash-toast], [data-testid=error-page]')).toHaveCount(
        0,
      );
    });
    await this.#sees('only rows of tasks there are', () =>
      expect
        .poll(async () => (await this.#shown()).filter((t) => !this.#tasks.has(t)), {
          timeout: SHOWS,
        })
        .toEqual([]),
    );
    // A list shows all its open tasks.
    if (this.#at !== null && this.#lists.includes(this.#at)) {
      if (await page.locator(OPEN).count()) return;
      const open = [...this.#tasks.values()]
        .filter((t) => t.list === this.#at && !t.done && t.parent === null)
        .map((t) => t.title);
      await this.#sees(`every open task of ${this.#at}`, () =>
        expect
          .poll(
            async () => {
              const shown = await this.#shown();
              return open.filter((t) => !shown.includes(t));
            },
            { timeout: SHOWS },
          )
          .toEqual([]),
      );
      // A row dragged stays where it was dropped only if the core has it there too.
      await this.#sees(`${this.#at} in the order the core has`, () =>
        expect.poll(() => this.#misplaced(), { timeout: SHOWS }).toEqual([]),
      );
    }
  }

  /** The rows shown below one the core has after them, in the same section */
  async #misplaced(): Promise<string[]> {
    const shown = await this.#shown();
    const places = await placesOn(this.page);
    const last = new Map<string, { title: string; order: string }>();
    return shown.flatMap((title) => {
      const place = places.get(title);
      if (!place) return [];
      const above = last.get(place.among);
      last.set(place.among, { title, order: place.order });
      return above && above.order > place.order ? [`${title} below ${above.title}`] : [];
    });
  }

  /** What of `there` isn't as it was done */
  #differs(there: Held): string[] {
    const wrong: string[] = [];
    const seen = new Map<string, HeldTask>();
    for (const t of there.tasks) {
      if (seen.has(t.title)) wrong.push(`${t.title} is there twice`);
      seen.set(t.title, t);
      if (!this.#tasks.has(t.title)) wrong.push(`${t.title} is there, and shouldn't be`);
    }
    for (const [title, task] of this.#tasks) {
      const t = seen.get(title);
      if (!t) {
        wrong.push(`${title} isn't there`);
        continue;
      }
      const same = (what: 'done' | 'priority' | 'list' | 'section' | 'parent' | 'day') => {
        if (task[what] !== undefined && t[what] !== task[what])
          wrong.push(`${title}: ${what} is ${t[what]}, not ${task[what]}`);
      };
      if (t.note !== task.note) wrong.push(`${title} is a ${t.note ? 'note' : 'task'}`);
      same('done');
      if (this.#takes?.title !== title || !this.#takes.priorities.includes(t.priority))
        same('priority');
      // (Dropped on another day in a view, it's for that day.)
      if (!this.#moved.includes(title))
        for (const what of ['list', 'section', 'parent', 'day'] as const) same(what);
      const said = [...task.comments].sort().join();
      if (t.comments.join() !== said)
        wrong.push(`${title}: its comments are ${t.comments.join()}, not ${said}`);
      for (const w of task.notes)
        if (t.notes.split(w).length !== 2)
          wrong.push(`${title}: ${w} is ${t.notes.split(w).length - 1} times in its description`);
      const lines = [...task.checklist].sort().join();
      if (t.checklist.join() !== lines)
        wrong.push(`${title}: its checklist is ${t.checklist.join()}, not ${lines}`);
    }
    for (const t of this.#trash)
      if (!there.trash.includes(t)) wrong.push(`${t} isn't in the trash`);
    for (const t of there.trash)
      if (!this.#trash.has(t)) wrong.push(`${t} is in the trash, and shouldn't be`);
    for (const l of this.#lists)
      if (there.lists.filter((o) => o === l).length !== 1)
        wrong.push(`the list ${l} isn't there once`);
    for (const s of this.#sections)
      if (there.sections.filter((o) => o === s).length !== 1)
        wrong.push(`the section ${s} isn't there once`);
    for (const a of this.#areas)
      if (there.areas.filter((o) => o === a).length !== 1)
        wrong.push(`the area ${a} isn't there once`);
    return wrong;
  }

  /** The core must come to hold what was done, and `where` it's read from says so */
  async #compare(where: string, read: () => Promise<Held>, ms: number) {
    const end = Date.now() + ms;
    for (;;) {
      const there = await read();
      const wrong = this.#differs(there);
      if (!wrong.length) {
        for (const { title, list, section, parent, priority, day } of there.tasks) {
          const task = this.#tasks.get(title)!;
          task.priority = priority;
          if (this.#moved.includes(title)) Object.assign(task, { list, section, parent, day });
          else if (task.section === undefined) task.section = section;
        }
        this.#moved = [];
        this.#takes = null;
        return;
      }
      if (Date.now() > end)
        throw new Broken(
          `${where} doesn't hold what was done:\n  ${wrong.slice(0, 12).join('\n  ')}`,
        );
      await new Promise((r) => setTimeout(r, 150));
    }
  }

  async #here() {
    // Written, or what was there before the change could be read as right.
    await this.#sees('everything saved', () =>
      expect(this.page.locator('html[data-saving]')).toHaveCount(0, { timeout: SHOWS }),
    );
    await this.#compare("the app's core", () => held(this.page), SHOWS * 2);
  }
  /** The account's other device, once it has synced */
  #there = () =>
    this.#compare(
      'the other device',
      async () => {
        await this.#other.sync();
        return heldIn(await this.#other.storage.all());
      },
      45_000,
    );

  // --- the run

  async #do() {
    const total = RandomUser.STEPS.reduce((n, [, w]) => n + w, 0);
    for (let tries = 0; tries < 40; tries++) {
      let at = this.#random() * total;
      const [name] = RandomUser.STEPS.find(([, w]) => (at -= w) < 0)!;
      const told = this.did.length;
      this.#kept = false;
      try {
        await (this[name] as () => Promise<unknown>)();
        return;
      } catch (e) {
        if (!(e instanceof Missed) && !(e instanceof pw.TimeoutError)) throw e;
        if (e instanceof Missed && this.did.length === told) continue;
        // Begun, then its button wasn't there: told, so a run that only misses is seen.
        this.#missed++;
        this.#told(`(${name}: missed: ${missedBy(e.message)})`);
        await this.home();
        return;
      }
    }
    await this.#goTo('Inbox');
  }

  /** Until `until` (ms since the epoch) or `steps` are done */
  async run({ until, steps }: { until: number; steps: number }) {
    const start = await held(this.page);
    this.#lists = [...start.lists];
    this.#sections = [...start.sections];
    this.#areas = [...start.areas];
    for (const { notes: _, ...t } of start.tasks) this.#new(t.title, t);
    await this.#goTo('Inbox');
    let unsynced = 0;
    let offline = 0;
    while (Date.now() < until && this.#step < steps) {
      this.#step++;
      await this.#do();
      if (this.#kept && this.#chance(0.12)) {
        this.#told('reload at once');
        await this.#again();
      }
      // (First what's stored: then a red says whether something is lost or just not shown.)
      await this.#here();
      await this.#look();
      // Nothing may stay open for good.
      if (this.#step % 10 === 0) await this.home();
      // The connection gone for a while, never for the rest of the run
      offline = this.#offline ? offline + 1 : 0;
      if (offline > 8) await this.network();
      if (!this.#offline && ++unsynced >= 8) {
        await this.#there();
        unsynced = 0;
      }
    }
    if (this.#offline) await this.network();
    await this.home();
    await this.#look();
    await this.#here();
    await this.#there();
    // Then the test doesn't do what it says any more (a renamed button).
    if (this.#missed > Math.max(4, this.#step / 5))
      throw new Error(`${this.#missed} of ${this.#step} steps found no button`);
    console.log(
      `${this.#step} steps (${this.#missed} missed), ${this.#tasks.size} tasks, nothing broken`,
    );
  }
}
