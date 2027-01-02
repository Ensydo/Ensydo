import {
  errors as pw,
  expect,
  type BrowserContext,
  type Locator,
  type Page,
  type Request,
} from '@playwright/test';
import { linkCode } from '@ensydo/kernel';
import { localRecords, localWritten, saved, settled, syncNow, tasks } from './helpers';
import { Broken, missedBy, Missed, seeded } from './random-user';

/**
 * Several random hands at once (wfgdxuBA): devices of one account and of a list's other member,
 * each used at random and at the same time, all in the same few tasks, with a connection or
 * without. What comes in from the others lands in the middle of what each is doing, which one
 * random user (random-user.ts) never sees. Nobody can say beforehand what the tasks look like
 * after that, so what's checked is what must hold whatever the order: once all have synced they
 * hold the same, every word anyone wrote is still somewhere a person can find it (a task, the
 * trash, a draft, the history), and none is there twice.
 */

/** A word somebody typed: each is written once, so where it is says what became of the text */
interface Written {
  by: string;
  what: string;
  task: string;
  at: string;
  /** Taken away on purpose: who deleted its line, and didn't take that back */
  letGo: Set<string>;
  /** Written at the end of a line that was there, which starts with this word */
  onto?: string;
}

/** What everybody did, together: words are looked for on all devices */
export class Ledger {
  readonly words = new Map<string, Written>();
  /**
   * Which task each word was typed for, one that wasn't seen in its field as well: it may have been
   * taken from there already, and is in the task all the same.
   */
  readonly typed = new Map<string, string>();
  /** How often a task was duplicated on purpose, by its first word */
  readonly copies = new Map<string, number>();
  /**
   * Who moves which task until the next check. Two who do so at the same moment are left with two
   * copies, on purpose (docs/decisions/two-copies-of-a-task-moved-to-one-list-at-once-become-one.md).
   */
  readonly movers = new Map<string, string>();
  /** The done copies of the repeating task that were two for that reason: they stay */
  readonly doneTwice = new Set<string>();
  /**
   * Who turned which task's checklist into text or back until the next check. Where two did, each
   * made lines of their own of the same boxes, which are then there twice: known, and nothing is
   * lost by it. Only those boxes and lines may be: `boxesTwice` has them from then on.
   */
  readonly turned = new Map<string, Set<string>>();
  /** …of them, who turned it into text */
  readonly madeText = new Map<string, Set<string>>();
  readonly boxesTwice = new Set<string>();
  /**
   * Words of a line one wrote on in while another turned the checklist into text: its new words go
   * beside its old box (docs/decisions/a-late-checklist-line-goes-into-the-notes.md). They may stay
   * there more than once from then on, but only while each of those boxes says something else.
   */
  readonly besideOld = new Set<string>();
  /**
   * Lines whose deletion was taken back. Where the checklist was made text and one again meanwhile
   * on another device, its line there is one of its own: there twice then, rather than not at all.
   */
  readonly takenBack = new Set<string>();
  /**
   * Who wrote on in a line that was there until the next check, by its first word. Of two who did,
   * the last one's text stays, as with a title.
   */
  readonly wroteOn = new Map<string, Set<string>>();
  /**
   * Done copies of the repeating task that somebody made "Not done" again, by ID: open beside the
   * one that goes on, as asked. Ticked again, one is done as before.
   */
  readonly reopened = new Set<string>();
  readonly did: string[] = [];
  #n = 0;

  word() {
    let n = ++this.#n;
    let letters = '';
    do {
      letters += 'bdfgklmnprstvz'[n % 14]! + 'aeiou'[Math.floor(n / 14) % 5]!;
      n = Math.floor(n / 70);
    } while (n);
    return `Qu${letters}x`;
  }
  told(by: string, what: string) {
    const line = `${new Date().toISOString().slice(14, 23)} ${by}: ${what}`;
    this.did.push(line);
    console.log(`  ${line}`);
  }
  turns(task: string, by: string, to: 'text' | 'checklist') {
    this.turned.set(task, (this.turned.get(task) ?? new Set()).add(by));
    if (to === 'text') this.madeText.set(task, (this.madeText.get(task) ?? new Set()).add(by));
  }
  /** Another round begins: what was done at once in the last one is over */
  nextRound() {
    for (const was of [this.movers, this.turned, this.madeText, this.wroteOn]) was.clear();
  }
  wrote(word: string, by: string, what: string, task: string) {
    const at = new Date().toISOString().slice(14, 23);
    this.words.set(word, { by, what, task, at, letGo: new Set() });
  }
  /** Whether a word may be gone: its line deleted, or written on in by another one as well */
  mayBeGone(word: string): boolean {
    const w = this.words.get(word);
    if (!w || w.letGo.size) return !!w;
    if (!w.onto) return false;
    return (this.wroteOn.get(w.onto)?.size ?? 0) > 1 || this.mayBeGone(w.onto);
  }
}

const WORD = /Qu(?:[bdfgklmnprstvz][aeiou])+x/g;
const wordsIn = (text: string) => text.match(WORD) ?? [];

/** How long a press may wait for its button: the task may have gone meanwhile */
const PRESS = 2500;
const SHOWS = 15_000;
const OPEN =
  '[role=dialog]:visible, [role=alertdialog]:visible, [data-slot=popover-content]:visible, [role=menu]:visible, ' +
  '[role=listbox]:visible, [data-testid=task-detail]:visible, [data-testid=new-task-card]:visible';

type Fields = Record<string, unknown>;
const fieldsOf = (r: { payload?: unknown }) =>
  (r.payload as { fields?: Fields } | null | undefined)?.fields ?? {};
/** Its ID, and those it had before it was moved */
const idsOf = (id: string, f: Fields) => [id, ...((f.formerIds as string[] | undefined) ?? [])];
type Line = { text?: string; deletedAt?: string | null };
/** A stored checklist's lines: entries, each with its own times */
const linesIn = (checklist: unknown) =>
  Object.values((checklist ?? {}) as Record<string, { fields?: Line }>).map((e) => e.fields ?? {});

export interface Hand {
  name: string;
  page: Page;
  seed: number;
  ledger: Ledger;
  /** The tasks all work in, by their first word, which nobody changes */
  tasks: string[];
  /** The lists they may be in, all shared with everybody */
  lists: string[];
}

export class RandomHand {
  readonly name: string;
  readonly page: Page;
  /** What was in the line this one deleted last: what its Undo brings back */
  #removed: string[] = [];
  /** Done copies of the repeating task that this one ticked again: what an Undo may open */
  readonly #closed = new Set<string>();
  readonly #ctx: BrowserContext;
  readonly #ledger: Ledger;
  readonly #tasks: string[];
  readonly #lists: string[];
  readonly #random: () => number;
  readonly #errors: string[] = [];
  readonly console: string[] = [];
  /** The task everybody is in at the moment */
  hot = '';
  #offline = false;
  #pushing = 0;
  steps = 0;
  missed = 0;

  constructor({ name, page, seed, ledger, tasks, lists }: Hand) {
    this.name = name;
    this.page = page;
    this.#ctx = page.context();
    this.#ledger = ledger;
    this.#tasks = tasks;
    this.#lists = lists;
    this.#random = seeded(seed);
    page.setDefaultTimeout(30_000);
    page.on('pageerror', (e) => this.#errors.push(`${e.message}\n${e.stack ?? ''}`));
    page.on('crash', () => this.#errors.push('the tab crashed'));
    page.on('console', (said) => {
      if (said.type() === 'error') this.console.push(said.text());
    });
    const push = (url: string) => new URL(url).pathname === '/api/sync/push';
    const gone = (r: Request) => {
      if (push(r.url())) this.#pushing--;
    };
    this.#ctx.on('request', (r) => {
      if (push(r.url())) this.#pushing++;
    });
    this.#ctx.on('requestfinished', gone);
    this.#ctx.on('requestfailed', gone);
  }

  #chance = (p: number) => this.#random() < p;
  #one = <T>(of: readonly T[], what = 'something'): T => {
    if (!of.length) throw new Missed(what);
    return of[Math.floor(this.#random() * of.length)]!;
  };
  #did = 0;
  #told = (what: string) => {
    this.#did++;
    this.#ledger.told(this.name, what);
  };
  #press = (el: Locator) => el.click({ timeout: PRESS });

  // --- where it is

  get #detail() {
    return this.page.getByTestId('task-detail').filter({ visible: true });
  }

  /** The first word of the open task's title; null: none is open */
  async #open() {
    const title = this.#detail.getByLabel('Title', { exact: true });
    if (!(await title.count())) return null;
    const value = await title
      .first()
      .inputValue({ timeout: 500 })
      .catch(() => '');
    return value.split(' ')[0] ?? null;
  }

  /** Leaves everything open, as a person does */
  async home() {
    for (let i = 0; i < 12; i++) {
      if (!(await this.page.locator(OPEN).count())) return;
      await this.page.keyboard.press('Escape');
      await expect(this.page.locator(OPEN))
        .toHaveCount(0, { timeout: 500 })
        .catch(() => undefined);
    }
    throw new Broken(`${this.name}: something open doesn't go away with Escape`);
  }

  async #goTo(list: string) {
    await this.home();
    await this.page
      .locator('[data-sidebar=sidebar]')
      .getByTestId('list')
      .filter({ hasText: list })
      .first()
      .click({ timeout: PRESS });
    await expect(this.page.getByRole('heading', { level: 1 }).first()).toHaveText(list, {
      timeout: PRESS,
    });
    await settled(this.page);
  }

  /** The task worked in, open; mostly the one everybody is in */
  async #task() {
    const key = this.#chance(0.85) ? this.hot : this.#one(this.#tasks);
    if ((await this.#open()) === key) return key;
    await this.home();
    const row = tasks(this.page).filter({
      has: this.page.getByTestId('task-title').filter({ hasText: new RegExp(`^\\s*${key}\\b`) }),
    });
    for (const list of [null, ...this.#lists]) {
      if (list) await this.#goTo(list);
      const n = await row.count();
      if (!n) continue;
      // (A copy has the same first word: one of them.)
      await this.#press(row.nth(Math.floor(this.#random() * n)).getByTestId('task-title'));
      await expect(this.#detail).toBeVisible({ timeout: PRESS });
      if ((await this.#open()) === key) return key;
      throw new Missed(`${key} opened`);
    }
    throw new Missed(`${key} in a list`);
  }

  /** As `#task`, made a task again when somebody turned it into a note: for what a note has none of */
  async #asTask() {
    const task = await this.#task();
    if (await this.#detail.getByTestId('checklist-toggle').count()) return task;
    await this.#press(this.#detail.getByTestId('detail-more'));
    this.#told(`a task again (${task})`);
    await this.#menu('detail-convert');
    await expect(this.#detail.getByTestId('checklist-toggle')).toBeVisible({ timeout: PRESS });
    return task;
  }

  /** The task that's open, by the code in its address; undefined: the address names none */
  async #opened() {
    // (The card shows first: until then the address is the one before.)
    await expect(this.page.locator('html[data-writing]')).toHaveCount(0);
    const code = /\/t\/([^/?#]+)/.exec(this.page.url())?.[1];
    if (!code) return undefined;
    const found = (await localRecords(this.page)).filter(
      (r) => r.payload?.type === 'item' && (r.id === code || linkCode(r.id) === code),
    );
    return found.length === 1 ? found[0] : undefined;
  }

  /** Which of the copies this one ticked again are open on its device */
  async #openAgain() {
    if (!this.#closed.size) return [];
    await saved(this.page);
    return (await localRecords(this.page))
      .filter((r) => this.#closed.has(r.id) && r.payload && !fieldsOf(r).completedAt)
      .map((r) => r.id);
  }

  /** In one go, as a paste: half a word typed as its card goes would say nothing */
  async #type(field: Locator, word: string, what: string, task: string, before = '') {
    this.#ledger.typed.set(word, task);
    await this.page.keyboard.insertText(before + word);
    // Only what was in the field counts as written: the card may have gone just before.
    const there = await field
      .evaluate((e) => ('value' in e ? String(e.value) : (e.textContent ?? '')), undefined, {
        timeout: 1000,
      })
      .catch(() => '');
    if (!there.includes(word)) throw new Missed(`${what} ${word}`);
    this.#ledger.wrote(word, this.name, what, task);
    this.#told(`${what} ${word} (${task})`);
  }

  /** Something else is done meanwhile, or not */
  async #pause() {
    if (this.#chance(0.4)) await this.page.waitForTimeout(this.#random() * 700);
  }

  // --- what a person does; Missed when the screen has nothing for it

  title = async () => {
    const task = await this.#task();
    const field = this.#detail.getByLabel('Title', { exact: true });
    await this.#press(field);
    await field.press('Control+End', { timeout: PRESS });
    await this.#type(field, this.#ledger.word(), 'title', task, ' ');
    if (this.#chance(0.5)) await this.home();
  };

  line = async () => {
    const task = await this.#task();
    const field = this.#detail.getByRole('textbox', { name: /^(Description|Note)$/ });
    await field.focus({ timeout: PRESS });
    // The editor puts its own cursor back just after it's focused: a person's keys come later.
    const key = async (k: string) => {
      await this.page.waitForTimeout(60);
      await field.press(k, { timeout: PRESS });
    };
    const empty = !(await field.innerText({ timeout: PRESS })).trim();
    const top = !empty && this.#chance(0.3);
    await key(top ? 'Control+Home' : 'Control+End');
    if (!empty) await key('Enter');
    // (The empty line made first, then written in: nobody else's line is ever changed.)
    if (top) await key('Control+Home');
    await this.page.waitForTimeout(60);
    // (In a list of checkboxes the keys may end up in the line below it, and a person looks.)
    const inEmpty = await field.evaluate(() => {
      const at = getSelection()?.anchorNode;
      const el = at instanceof Element ? at : at?.parentElement;
      return !(el?.closest('p, h1, h2, h3, h4, h5, h6, pre') ?? el)?.textContent?.trim();
    });
    if (!inEmpty) throw new Missed('an empty line');
    await this.#type(field, this.#ledger.word(), top ? 'line on top' : 'line', task);
    // The cursor stays in it more often than not: what comes in then waits until it's left.
    await this.#pause();
    if (this.#chance(0.25)) await this.home();
  };

  checklist = async () => {
    const task = await this.#asTask();
    const toggle = this.#detail.getByTestId('checklist-toggle');
    const was = await toggle.getAttribute('aria-pressed', { timeout: PRESS });
    this.#told(`checklist ${was === 'true' ? 'off' : 'on'} (${task})`);
    this.#ledger.turns(task, this.name, was === 'true' ? 'text' : 'checklist');
    await this.#press(toggle);
  };

  item = async () => {
    const task = await this.#asTask();
    const add = this.#detail.getByTestId('checklist-add');
    if (!(await add.count())) {
      this.#ledger.turns(task, this.name, 'checklist');
      await this.#press(this.#detail.getByTestId('checklist-toggle'));
    }
    await add.focus({ timeout: PRESS });
    await this.#type(add, this.#ledger.word(), 'item', task);
    if (this.#chance(0.7)) await add.press('Enter', { timeout: PRESS });
  };

  async #anItem() {
    const items = this.#detail.getByTestId('checklist-item');
    const all = await items.evaluateAll((all) =>
      all.map(
        (e) => e.textContent + [...e.querySelectorAll('textarea')].map((f) => f.value).join(' '),
      ),
    );
    const words = this.#one(
      all.map(wordsIn).filter((w) => w.length),
      'a line',
    );
    const at = all.findIndex((t) => t.includes(words[0]!));
    return { words, item: items.nth(at) };
  }

  tickItem = async () => {
    const task = await this.#asTask();
    const { words, item } = await this.#anItem();
    this.#told(`tick the item ${words.join(' ')} (${task})`);
    await this.#press(item.getByRole('checkbox'));
  };

  /** Writes on in a line that's there, its text not selected or replaced */
  editItem = async () => {
    const task = await this.#asTask();
    const { words, item } = await this.#anItem();
    const field = item.locator('textarea').first();
    await field.focus({ timeout: PRESS });
    await field.press('Control+End', { timeout: PRESS });
    // (Another line may have come in above it meanwhile.)
    if (!(await field.inputValue({ timeout: PRESS })).includes(words[0]!)) throw new Missed('it');
    const word = this.#ledger.word();
    const by = this.#ledger.wroteOn.get(words[0]!) ?? new Set();
    this.#ledger.wroteOn.set(words[0]!, by.add(this.name));
    await this.#type(field, word, `on in the item ${words[0]!}`, task, ' ');
    this.#ledger.words.get(word)!.onto = words[0]!;
    await this.#pause();
    if (this.#chance(0.3)) await this.home();
  };

  removeItem = async () => {
    const task = await this.#asTask();
    const { item } = await this.#anItem();
    await item.hover({ timeout: PRESS });
    const gone = item.getByTestId('checklist-delete');
    // Which line it was is read as it's pressed: others come and go above it.
    const text = await gone.evaluate(
      (button) => {
        const li = button.closest('[data-testid=checklist-item]')!;
        const text = [...li.querySelectorAll('textarea')].map((f) => f.value).join(' ');
        (button as HTMLElement).click();
        return text;
      },
      undefined,
      { timeout: PRESS },
    );
    this.#removed = wordsIn(text);
    for (const w of this.#removed) this.#ledger.words.get(w)?.letGo.add(this.name);
    this.#told(`delete the item ${text} (${task})`);
    if (this.#chance(0.5)) await this.undo();
  };

  subtask = async () => {
    const task = await this.#asTask();
    const add = this.#detail.getByLabel('Add a subtask');
    if (!(await add.count())) {
      await this.#press(this.#detail.getByTestId('detail-more'));
      await this.#press(this.page.getByTestId('menu-subtask'));
    }
    await add.focus({ timeout: PRESS });
    await this.#type(add, this.#ledger.word(), 'subtask', task);
    await add.press('Enter', { timeout: PRESS });
  };

  comment = async () => {
    const task = await this.#task();
    const bar = this.#detail.getByTestId('comment-bar');
    const field = bar.getByRole('textbox', { name: 'Add a comment' });
    if (!(await field.count())) {
      const small = bar.getByTestId('comment-open');
      if (await small.count()) await this.#press(small);
      else {
        await this.#press(this.#detail.getByTestId('detail-more'));
        await this.#press(this.page.getByTestId('add-comment'));
      }
    }
    await field.focus({ timeout: PRESS });
    await field.press('Control+End', { timeout: PRESS });
    await this.#type(field, this.#ledger.word(), 'comment', task, ' ');
    // (Else it's begun and left: a draft.)
    if (this.#chance(0.75)) await field.press('Enter', { timeout: PRESS });
  };

  file = async () => {
    if (this.#offline) throw new Missed('a connection for a file');
    const task = await this.#task();
    const word = this.#ledger.word();
    await this.#detail
      .getByTestId('attach-input')
      .setInputFiles(
        { name: `${word}.txt`, mimeType: 'text/plain', buffer: Buffer.from(word) },
        { timeout: PRESS },
      );
    this.#told(`file ${word} (${task})`);
    // Written once it's up; a card closed before that may give up the upload.
    await expect(this.#detail.getByText(`${word}.txt`).first()).toBeVisible({ timeout: PRESS });
    await saved(this.page);
    this.#ledger.wrote(word, this.name, 'file', task);
  };

  move = async () => {
    const task = await this.#task();
    const { movers } = this.#ledger;
    if ((movers.get(task) ?? this.name) !== this.name) throw new Missed('its move is another one');
    movers.set(task, this.name);
    const here = await this.page.getByRole('heading', { level: 1 }).first().innerText();
    const to = this.#one(this.#lists.filter((l) => l !== here.trim()));
    await this.#press(this.#detail.getByTestId('detail-more'));
    await this.#press(this.page.getByTestId('more-move'));
    const target = this.page.getByTestId('move-target').filter({ hasText: to });
    const sections = this.page.getByTestId('move-list').filter({ hasText: to });
    const areas = this.page.getByTestId('move-area');
    await expect(target.or(sections).or(areas).first()).toBeVisible({ timeout: PRESS });
    for (let i = 0; i < (await areas.count()) && !(await target.or(sections).count()); i++) {
      await this.#press(areas.nth(i));
      await settled(this.page);
    }
    if (await sections.count()) await this.#press(sections.first());
    this.#told(`move to ${to} (${task})`);
    await this.#press(target.first());
    if (this.#chance(0.3)) await this.undo();
  };

  /** Whatever Undo is offered; a person presses it a moment later, not at once */
  undo = async () => {
    const button = this.page.getByTestId('undo').filter({ visible: true }).last();
    await expect(button).toBeVisible({ timeout: 1000 });
    await this.#pause();
    await button.click({ timeout: PRESS, trial: true });
    // (Taking a move back is a move.)
    const moves = [...this.#ledger.movers.values()].includes(this.name);
    // Which one it is, is read as it's pressed: a tick's own Undo comes a moment later, on top, and
    // a press meant for the one under it would take the tick back.
    const { what, pressed } = await button.evaluate(
      (undo, moves) => {
        const what = undo.closest<HTMLElement>('[data-testid=undo-dock]')!.innerText;
        const pressed = moves || !/^\s*Moved to/.test(what);
        if (pressed) (undo as HTMLElement).click();
        return { what, pressed };
      },
      moves,
      { timeout: PRESS },
    );
    if (!pressed) throw new Missed('its move is another one');
    this.#told(`undo (${what.replace(/\s+/g, ' ').trim()})`);
    // (Of the repeating task itself it says what's next. Which copy it was, the device knows.)
    if (/^\s*Done\b/.test(what) && !/Next/.test(what))
      for (const id of await this.#openAgain()) {
        this.#ledger.reopened.add(id);
        this.#closed.delete(id);
      }
    if (!/^\s*Checklist item deleted/.test(what)) return;
    for (const w of this.#removed) {
      this.#ledger.words.get(w)?.letGo.delete(this.name);
      this.#ledger.takenBack.add(w);
    }
    this.#removed = [];
  };

  tick = async () => {
    const task = await this.#asTask();
    // (Of the repeating one there are done copies too, with the same title: which one it is.)
    const daily = task === DAILY ? await this.#opened() : undefined;
    await this.#press(this.#detail.getByTestId('detail-more'));
    const button = this.page.getByTestId('menu-done');
    const reopens = /Not done/.test(await button.innerText({ timeout: PRESS }));
    this.#told(`${reopens ? 'not done again' : 'tick'} (${task}${daily ? ` ${daily.id}` : ''})`);
    if (task === DAILY && !daily) throw new Missed(`the ID of ${task}`);
    await this.#press(button);
    if (daily && reopens) this.#ledger.reopened.add(daily.id);
    else if (daily && !fieldsOf(daily).repeat) {
      for (const id of idsOf(daily.id, fieldsOf(daily))) this.#ledger.reopened.delete(id);
      this.#closed.add(daily.id);
    }
    // Open subtasks: it asks what to do with them.
    const ask = this.page.getByRole('alertdialog');
    await settled(this.page);
    if (await ask.count()) await this.#press(ask.getByRole('button').last());
    if (task !== DAILY && this.#chance(0.8)) await this.undo();
  };

  convert = async () => {
    const task = await this.#task();
    await this.#press(this.#detail.getByTestId('detail-more'));
    await this.#menu('detail-convert');
    this.#told(`task to note or back (${task})`);
  };

  duplicate = async () => {
    // (Its copies are in the way of telling a repeating task's done ones apart.)
    const task = await this.#task();
    if (task === DAILY || (this.#ledger.copies.get(task) ?? 0) >= 2) throw new Missed('a copy');
    await this.#press(this.#detail.getByTestId('detail-more'));
    this.#ledger.copies.set(task, (this.#ledger.copies.get(task) ?? 0) + 1);
    await this.#menu('duplicate');
    this.#told(`duplicate (${task})`);
  };

  remove = async () => {
    const task = await this.#task();
    await this.#press(this.#detail.getByTestId('detail-more'));
    this.#told(`delete (${task})`);
    await this.#press(this.page.getByTestId('detail-delete'));
    await this.undo();
  };

  /** An entry of ⋯, or of its submenu for the rarer ones */
  async #menu(id: string) {
    const entry = this.page.getByTestId(id);
    if (!(await entry.count())) await this.#press(this.page.getByTestId('more-expand'));
    await this.#press(entry.first());
  }

  network = async (on = this.#offline) => {
    if (on !== this.#offline) return;
    if (!on) {
      // (The app's copy for a reload is there a moment after the first start.)
      await this.page.waitForFunction(() => !!navigator.serviceWorker.controller, undefined, {
        timeout: 60_000,
      });
      // Not in the middle of a push: one that arrived and whose answer didn't can put a line in
      // twice, which is known (Zyx6h8Tk).
      await expect.poll(() => this.#pushing, { timeout: SHOWS }).toBe(0);
    }
    await this.#ctx.setOffline(!on);
    this.#offline = !on;
    this.#told(on ? 'the connection is back' : 'no connection');
  };

  reload = async () => {
    this.#told('reload');
    await saved(this.page);
    await expect.poll(() => this.#pushing, { timeout: SHOWS }).toBe(0);
    await this.page.evaluate(() => ((window as unknown as { __was: boolean }).__was = true));
    this.page.reload({ timeout: 60_000 }).catch(() => undefined);
    await this.page.waitForFunction(
      () => !('__was' in window) && !!document.querySelector('main'),
      undefined,
      { timeout: 60_000 },
    );
  };

  static readonly STEPS = [
    ['line', 22],
    ['checklist', 14],
    ['item', 12],
    ['tickItem', 5],
    ['editItem', 6],
    ['removeItem', 3],
    ['title', 7],
    ['subtask', 5],
    ['comment', 5],
    ['file', 2],
    ['move', 4],
    ['undo', 4],
    ['tick', 5],
    ['convert', 2],
    ['duplicate', 2],
    ['remove', 2],
    ['network', 6],
    ['reload', 2],
  ] as const;

  async do() {
    this.steps++;
    const total = RandomHand.STEPS.reduce((n, [, w]) => n + w, 0);
    for (let tries = 0; tries < 10; tries++) {
      let at = this.#random() * total;
      const [name] = RandomHand.STEPS.find(([, w]) => (at -= w) < 0)!;
      const did = this.#did;
      try {
        await this[name]();
      } catch (e) {
        const missed = e instanceof Missed || e instanceof pw.TimeoutError;
        // (`expect` throws no class of its own.)
        if (!missed && !(e instanceof Error && /Timeout|toBeVisible|toHaveText/.test(e.message)))
          throw e;
        // Nothing there for it: something else is done instead.
        if (e instanceof Missed && this.#did === did) continue;
        this.missed++;
        this.#told(`(${name}: missed: ${missedBy(e.message).slice(0, 200)})`);
        await this.home();
      }
      break;
    }
    if (this.#errors.length) throw new Broken(`${this.name}: ${this.#errors.join('\n')}`);
  }

  /** Everything closed, written and sent, and the others' in */
  async rest() {
    if (this.#offline) await this.network(true);
    await this.home();
    await saved(this.page);
  }
  async sync() {
    await saved(this.page);
    await syncNow(this.page);
    await saved(this.page);
  }

  /**
   * `RANDOM_TRACE`: what the device's stored tasks say, each time one says something else, with
   * the time of the change (`t`): where in a red run a word went.
   */
  async trace(lines: string[], until: () => boolean) {
    const was = new Map<string, string>();
    while (!until()) {
      const records = await localRecords(this.page).catch(() => []); // (Reloading.)
      const at = new Date().toISOString().slice(14, 23);
      const now = new Map(
        records.flatMap(({ id, seq, dirty, payload }) => {
          // Each entry of the activity history too: a title that lost is only there.
          if (payload?.type === 'log') {
            const { entries } = payload as unknown as { entries: unknown[] };
            return [[id, JSON.stringify({ seq, dirty, entries })] as const];
          }
          if (payload?.type !== 'item' && !was.has(id)) return [];
          const { fields, ts } = (payload ?? {}) as { fields?: Fields; ts?: Fields };
          const { title, body, checklistMode, checklist, deletedAt, formerIds } = fields ?? {};
          const said = { title, body, checklistMode, checklist, deletedAt, formerIds };
          const times = { t: payload?.t, title: ts?.title, body: ts?.body };
          return [[id, JSON.stringify({ seq, dirty, ...said, times })] as const];
        }),
      );
      for (const [id, text] of now)
        if (was.get(id) !== text) lines.push(`${at} ${this.name} ${id.slice(0, 4)} ${text}`);
      if (records.length)
        for (const id of was.keys())
          if (!now.has(id)) lines.push(`${at} ${this.name} ${id.slice(0, 4)} gone`);
      if (records.length) {
        was.clear();
        for (const [id, text] of now) was.set(id, text);
      }
      await new Promise((next) => setTimeout(next, 60));
    }
  }

  async held() {
    const { records, rescued, drafts } = await localWritten(this.page);
    return { by: this.name, records, rescued, drafts };
  }
}

type HeldBy = Awaited<ReturnType<RandomHand['held']>>;

interface LogEntry {
  f?: string;
  title?: string;
}

/** The task that repeats: ticked, it leaves a done copy a day */
export const DAILY = 'Water';

const canonical = (v: unknown): string =>
  JSON.stringify(v, (_, x: unknown) =>
    x && typeof x === 'object' && !Array.isArray(x)
      ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1)))
      : x,
  );

/** What all of them hold of the shared lists: the same on each, once synced */
const shared = (h: HeldBy, spaces: Set<string>) =>
  new Map(
    h.records.flatMap((r) =>
      spaces.has(r.spaceId) && r.payload && r.payload.type !== 'log'
        ? [[r.id, canonical(r.payload)] as const]
        : [],
    ),
  );

/** Everybody syncs until nothing changes any more: what one sends can make another answer */
export async function together(hands: RandomHand[], spaces: Set<string>) {
  await Promise.all(hands.map((h) => h.rest()));
  let before = '';
  for (let round = 0; round < 12; round++) {
    for (const h of hands) await h.sync();
    const all = await Promise.all(hands.map((h) => h.held()));
    const now = canonical(all.map((h) => [...shared(h, spaces)].sort()));
    if (now === before) return all;
    before = now;
  }
  throw new Broken('the devices still change something after 12 syncs each');
}

/** What must hold whatever everybody did and in whichever order; each line is something wrong */
export function wrong(all: HeldBy[], ledger: Ledger, spaces: Set<string>): string[] {
  const out: string[] = [];
  const [first, ...rest] = all.map((h) => ({ by: h.by, shared: shared(h, spaces) }));
  for (const other of rest)
    for (const id of new Set([...first!.shared.keys(), ...other.shared.keys()]))
      if (first!.shared.get(id) !== other.shared.get(id))
        out.push(
          `${first!.by} and ${other.by} differ on ${id}:\n    ${first!.shared.get(id)}\n    ${other.shared.get(id)}`,
        );

  /** Where each word is: by the place's name, once per time it's there */
  const places = new Map<string, Set<string>>();
  const put = (text: unknown, place: string) => {
    for (const w of wordsIn(typeof text === 'string' ? text : JSON.stringify(text ?? ''))) {
      if (!places.has(w)) places.set(w, new Set());
      places.get(w)!.add(place);
    }
  };
  const deleted = new Map<string, string>();
  for (const h of all) {
    put(h.rescued, `${h.by}'s kept edits`);
    put(h.drafts, `${h.by}'s drafts`);
    for (const r of h.records) {
      const f = (r.payload as unknown as { fields?: Fields } | null)?.fields ?? {};
      if (r.payload?.type !== 'item') {
        put(r.payload, r.payload?.type ?? 'gone');
        continue;
      }
      const { checklist, ...own } = f;
      put(own, `the task ${r.id}`);
      const lines = linesIn(checklist);
      put(
        lines.filter((l) => !l.deletedAt),
        `the checklist of ${r.id}`,
      );
      for (const l of lines)
        if (l.deletedAt) for (const w of wordsIn(l.text ?? '')) deleted.set(w, r.id);
    }
  }
  for (const [word, w] of ledger.words)
    if (!places.has(word) && !ledger.mayBeGone(word))
      out.push(
        `LOST: ${word}, the ${w.what} ${w.by} wrote at ${w.at} in ${w.task}` +
          (deleted.has(word) ? ` (only in a deleted line of ${deleted.get(word)})` : ''),
      );

  // (`wroteOn` is only this round's: what went by it stays gone.)
  for (const [word, w] of ledger.words)
    if (!places.has(word) && ledger.mayBeGone(word)) w.letGo.add('another line');

  // What the tasks something is missing from look like, on the first device.
  const missing = new Set(
    [...ledger.words].flatMap(([word, w]) =>
      places.has(word) || ledger.mayBeGone(word) ? [] : [w.task],
    ),
  );
  for (const { id, spaceId, payload } of missing.size ? all[0]!.records : []) {
    const f = (payload as unknown as { fields?: Fields } | null)?.fields ?? {};
    if (payload?.type === 'item' && missing.has(String(f.title ?? '').split(' ')[0]!))
      out.push(`  ${id} in ${spaceId}: ${JSON.stringify(f)}`);
  }
  // And what each device's history says of titles: a title that lost is only there.
  if (missing.size)
    for (const h of all)
      for (const { payload } of h.records) {
        if (payload?.type !== 'log') continue;
        const { by, entries } = payload as unknown as { by: string; entries: LogEntry[] };
        for (const e of entries)
          if (e.f === 'title' || e.title)
            out.push(`  ${h.by}'s history, by ${by}: ${JSON.stringify(e)}`);
      }

  // Nothing twice, on the first device: the others hold the same.
  const live = all[0]!.records.flatMap((r) => {
    const f = (r.payload as unknown as { fields?: Fields } | null)?.fields ?? {};
    return r.payload && !f.deletedAt ? [{ id: r.id, type: r.payload.type as string, f }] : [];
  });
  const items = live.filter((r) => r.type === 'item');
  const count = (texts: string[]) => {
    const n = new Map<string, number>();
    for (const w of texts.flatMap(wordsIn)) n.set(w, (n.get(w) ?? 0) + 1);
    return n;
  };
  for (const { id, f } of items) {
    const lines = linesIn(f.checklist)
      .filter((l) => !l.deletedAt)
      .map((l) => l.text ?? '');
    const notes = String(f.body ?? '').split('\n');
    const box = /^\s*[-*+]\s+\[[ xX]\]/;
    const plain = count([String(f.title ?? ''), ...notes.filter((l) => !box.test(l))]);
    const task = String(f.title ?? '').split(' ')[0]!;
    const turned = ledger.turned.get(task)?.size ?? 0;
    const madeText = [...(ledger.madeText.get(task) ?? [])];
    const boxes = [
      ...notes.filter((l) => box.test(l)).map((l) => l.replace(box, '')),
      ...lines,
    ].map((l) => wordsIn(l).join(' '));
    /** Whether a word is there only as one line's old and new words: each box says something else */
    const oldAndNew = (w: string, n: number) => {
      const having = boxes.filter((l) => l.split(' ').includes(w));
      const first = having[0]?.split(' ')[0] ?? '';
      if (having.some((l) => l.split(' ')[0] !== first) || new Set(having).size < n) return false;
      const wrote = [...(ledger.wroteOn.get(first) ?? [])];
      if (wrote.some((by) => madeText.some((other) => other !== by))) ledger.besideOld.add(w);
      return ledger.besideOld.has(w);
    };
    for (const [w, n] of count([String(f.title ?? ''), ...notes, ...lines])) {
      if (n > 1 && !plain.has(w) && oldAndNew(w, n)) continue;
      if (n > 1 && (turned > 1 || ledger.takenBack.has(w)) && !plain.has(w))
        ledger.boxesTwice.add(w);
      if (n > 1 && !(ledger.boxesTwice.has(w) && !plain.has(w)))
        out.push(
          `TWICE: ${w} is ${n} times in the task ${id} (${String(f.title)}):\n    ${JSON.stringify(f.body)}\n    ${JSON.stringify(f.checklist)}`,
        );
    }
  }
  // A line in a checklist that's off is there, but nobody sees it (kzi5E7I1).
  for (const { id, f } of items) {
    if (f.checklistMode) continue;
    for (const l of linesIn(f.checklist).filter((l) => !l.deletedAt))
      for (const w of wordsIn(l.text ?? ''))
        if (!ledger.mayBeGone(w))
          out.push(
            `HIDDEN: ${w}, in the checklist of ${id} (${String(f.title)}), which is text:\n    ${JSON.stringify(f.body)}\n    ${JSON.stringify(f.checklist)}`,
          );
  }
  // The tasks themselves: one, its copies made on purpose, and one done a day.
  const byKey = new Map<string, typeof items>();
  for (const i of items) {
    const key = String(i.f.title ?? '').split(' ')[0]!;
    byKey.set(key, [...(byKey.get(key) ?? []), i]);
  }
  const listed = (of: typeof items) =>
    of.map((i) => `${i.id} ${JSON.stringify({ ...i.f, checklist: undefined })}`).join('\n    ');
  for (const [key, of] of byKey) {
    const copies = ledger.copies.get(ledger.typed.get(key) ?? key) ?? 0;
    // Ticked, the repeating task goes on and leaves a done copy without its repeat.
    const done = (i: (typeof of)[number]) => key === DAILY && !i.f.repeat && !!i.f.completedAt;
    // One made "Not done" again is open beside it: that very one (moved since, it has a new ID),
    // and once.
    const notes = new Set(ledger.reopened);
    const reopened = (i: (typeof of)[number]) =>
      key === DAILY && !i.f.repeat && idsOf(i.id, i.f).filter((id) => notes.delete(id)).length > 0;
    const open = of.filter((i) => !done(i) && !reopened(i));
    if (open.length > 1 + copies)
      out.push(`TWICE: ${open.length} tasks ${key}, ${copies} copies made:\n    ${listed(open)}`);
    // (Moved by one while another ticked it where it was: two tasks were done, as `movers` says.)
    if (ledger.movers.has(key)) for (const i of of.filter(done)) ledger.doneTwice.add(i.id);
    const days = of
      .filter((i) => done(i) && !ledger.doneTwice.has(i.id))
      .map((i) => canonical(i.f.start));
    if (new Set(days).size < days.length)
      out.push(`TWICE: ${key} done twice for a day:\n    ${listed(of)}`);
  }
  const comments = count(
    live.filter((r) => r.type === 'comment').map((r) => String(r.f.body ?? r.f.text ?? '')),
  );
  for (const [w, n] of comments) {
    const task = ledger.typed.get(w) ?? '';
    if (n > 1 + (ledger.copies.get(task) ?? 0))
      out.push(`TWICE: the comment ${w} on ${task} is there ${n} times`);
  }
  return out;
}
