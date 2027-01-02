import { join } from 'node:path';
import type { Browser, BrowserContext, Locator, Page } from '@playwright/test';
import { isSealedRow, linkCode, localCrypto } from '@ensydo/kernel';
import {
  checklist,
  field,
  Missed,
  type Act,
  type Device,
  type Kind,
  type Person,
  type Rec,
  type Space,
  type View,
} from './device';
import type { Line } from './proxy';
import { sleep } from './random';

/** How long a press may wait for its button: past it, somebody else was quicker */
const PRESS = 5000;
/** What lies over the page */
const OPEN =
  '[role=dialog]:visible, [role=alertdialog]:visible, [role=menu]:visible, [role=listbox]:visible, [data-testid=new-task-card]:visible, [data-testid=task-detail]:visible';
/** Marks of work under way (lib/saving.ts, lib/root-style.ts) */
const BUSY = ['saving', 'backing', 'linking', 'stepping', 'writing', 'pushing'];

/** A tab of the web app, worked with mouse and keys */
export class Web implements Device {
  #ctx: BrowserContext | undefined;
  #page: Page | undefined;
  #shots = 0;
  readonly #wrong: string[] = [];
  readonly can: ReadonlySet<Kind> = new Set<Kind>([
    ...([
      'add',
      'quickAdd',
      'title',
      'line',
      'check',
      'checkTick',
      'priority',
      'done',
      'reopen',
    ] as const),
    ...(['trash', 'move', 'comment', 'attach', 'list', 'area', 'share'] as const),
    ...(['remove', 'leave', 'accept'] as const),
  ]);

  constructor(
    readonly name: string,
    readonly person: Person,
    readonly line: Line,
    readonly off: number,
    readonly dir: string,
    readonly log: (what: string) => void,
    readonly browser: Browser,
  ) {}

  get #p() {
    return this.#page!;
  }

  async start() {
    this.#ctx = await this.browser.newContext({
      viewport: { width: 1280, height: 900 },
      reducedMotion: 'reduce',
      serviceWorkers: 'allow',
      timezoneId: 'Europe/Berlin',
    });
    this.#ctx.setDefaultTimeout(PRESS);
    await this.#ctx.addInitScript((off) => {
      const Real = Date;
      const now = () => Real.now() + off;
      globalThis.Date = class extends Real {
        constructor(...args: [] | ConstructorParameters<DateConstructor>) {
          if (args.length) super(...(args as ConstructorParameters<DateConstructor>));
          else super(now());
        }
        static override now = now;
      } as DateConstructor;
    }, this.off);
    await this.#open();
    const p = this.#p;
    await p.getByTestId('start-login').click({ timeout: 30_000 });
    await p.locator('#email').fill(this.person.email);
    await p.locator('#password').fill(this.person.password);
    await p.getByTestId('login-submit').click();
    await p.getByTestId('sidebar-new').first().waitFor({ timeout: 60_000 });
    const error = await this.sync();
    if (error) throw new Error(`${this.name}: its first sync failed: ${error}`);
  }

  async #open() {
    const page = (this.#page = await this.#ctx!.newPage());
    page.on('pageerror', (e) => this.#wrong.push(`${this.name}: ${e.stack ?? e.message}`));
    page.on('crash', () => this.#wrong.push(`${this.name}: the tab crashed`));
    page.on('console', (m) => {
      if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text()))
        this.log(`console: ${m.text().slice(0, 300)}`);
    });
    // The guide (GuideBubble.svelte) points at things of a new account, and its bubble can lie over
    // what's clicked next: put away with its own button wherever it shows (e2e/guide.spec.ts tests
    // the guide itself).
    const away = page.getByTestId('guide-quiet');
    // (On its way out by itself it takes no more taps: it's gone at the next look.)
    const tap = () => away.click({ timeout: 1000 }).catch(() => undefined);
    await page.addLocatorHandler(away, tap, { noWaitAfter: true });
    await page.goto(this.line.url, { timeout: 30_000 });
  }

  // --- its own copy

  /**
   * The page may load itself anew: a part of the app it hadn't loaded yet didn't come while the
   * server was away (lib/update.ts). It has to come back signed in, with what it had.
   */
  async view(): Promise<View> {
    for (let tries = 1; ; tries++)
      try {
        return await this.#stored();
      } catch (e) {
        if (tries === 3 || !/context was destroyed|because of a navigation/.test(String(e)))
          throw e;
        this.log('the page loads itself anew');
        await this.#p.getByTestId('sidebar-new').first().waitFor({ timeout: 60_000 });
      }
  }

  async inbox() {
    const row = this.#p.locator('[data-testid=list][data-inbox]').first();
    // (Routines, where an accepted "can view" invitation leads, has its own sidebar without the lists.)
    if (!(await row.count()) && new URL(this.#p.url()).pathname.startsWith('/routines')) {
      await this.#go('/');
      await row.waitFor({ timeout: 5000 }).catch(() => {});
    }
    if (await row.count()) return row.getAttribute('data-list-id');
    // Shown to whoever reads the run: where the tab stands, and whether a reload brings it back
    const p = this.#p;
    const shot = `no-inbox-${this.name}-${++this.#shots}.png`;
    await p.screenshot({ path: join(this.dir, shot) }).catch(() => {});
    const lists = await p
      .locator('[data-testid=list]')
      .evaluateAll((all) => all.map((l) => l.getAttribute('data-list-id')));
    this.log(`no Inbox shown (${shot}) at ${new URL(p.url()).pathname}, lists ${lists.join(' ')}`);
    return null;
  }

  async #stored(): Promise<View> {
    const raw = await this.#p.evaluate(async () => {
      const name = (await indexedDB.databases()).find((d) =>
        /^ensydo-(?!.*-(meaning|ai)$)/.test(d.name ?? ''),
      )!.name!;
      const db = await new Promise<IDBDatabase>((ok, fail) => {
        const r = indexedDB.open(name);
        r.onsuccess = () => ok(r.result);
        r.onerror = () => fail(new Error(String(r.error)));
      });
      const tx = db.transaction(['records', 'meta'], 'readonly');
      const all = tx.objectStore('records').getAll();
      const metas = tx.objectStore('meta').getAll();
      await new Promise((ok) => (tx.oncomplete = ok));
      db.close();
      const text = (v: unknown) =>
        v instanceof Uint8Array
          ? { u8: btoa(Array.from(v, (b) => String.fromCharCode(b)).join('')) }
          : v;
      return {
        rows: (all.result as Record<string, unknown>[]).map((r) =>
          Object.fromEntries(Object.entries(r).map(([k, v]) => [k, text(v)])),
        ),
        meta: Object.fromEntries(
          (metas.result as { key: string; value: string }[]).map((m) => [m.key, m.value]),
        ),
      };
    });
    const c = await localCrypto();
    const key = c.key(raw.meta.localKey!);
    const records = raw.rows.map((r) => {
      const row = Object.fromEntries(
        Object.entries(r).map(([k, v]) => [
          k,
          v && typeof v === 'object' && 'u8' in v
            ? new Uint8Array(Buffer.from((v as { u8: string }).u8, 'base64'))
            : v,
        ]),
      );
      return (isSealedRow(row) ? c.openRecord(key, row) : row) as unknown as Rec;
    });
    const meta = (name: string) => {
      const value = raw.meta[name];
      return value !== undefined && c.isSealedString(value)
        ? c.openString(key, 'meta', name, value)
        : value;
    };
    return {
      records,
      spaces: JSON.parse(meta('spaces') ?? '[]') as Space[],
      rescued: meta('rescued') ?? '',
      purges: JSON.parse(meta('purges') ?? '[]') as View['purges'],
    };
  }

  // --- what a person does

  async act(a: Act) {
    try {
      await this.#do(a);
      await this.#saved();
    } catch (e) {
      // (A tab closed meanwhile is one the test closed.)
      if (
        e instanceof Error &&
        /closed|has been destroyed|Timeout \d+ms|detached|strict mode/.test(e.message)
      ) {
        const shot = `missed-${this.name}-${++this.#shots}.png`;
        await this.#p.screenshot({ path: join(this.dir, shot) }).catch(() => undefined);
        throw new Missed(`${shot}: ${e.message}`.split('\n').slice(0, 5).join(' | '));
      }
      throw e;
    }
  }

  async #do(a: Act) {
    if (a.do === 'quickAdd' && a.cold) await this.restart();
    const p = this.#p;
    await this.#home();
    switch (a.do) {
      case 'add':
        if (a.parent) {
          const detail = await this.#task(a.parent);
          await this.#more(detail, 'menu-subtask');
          await detail.getByLabel('Add a subtask').fill(a.title);
          await detail.getByLabel('Add a subtask').press('Enter');
          return;
        }
        await this.#go(`/l/${linkCode(a.list)}`);
        await p.keyboard.press('t');
        await p
          .getByTestId('new-task-card')
          .getByLabel('Title')
          .fill(a.title + (a.repeat ? ' every day' : ''));
        await p.getByTestId('new-task-card').getByLabel('Title').press('Enter');
        return;
      case 'quickAdd': {
        await this.#go('/today');
        // (On the page before it, the card would close with it.)
        await p.getByRole('main').getByRole('heading', { level: 1, name: 'Today' }).waitFor();
        await p.keyboard.press('t');
        const title = p.getByTestId('new-task-card').getByLabel('Title');
        await title.fill(a.title);
        await title.press('Enter');
        return;
      }
      case 'title': {
        const title = (await this.#task(a.item.id)).getByLabel('Title', { exact: true });
        await title.fill(a.title);
        await title.press('Escape');
        return;
      }
      case 'line': {
        const detail = await this.#task(a.item.id);
        await detail.getByRole('textbox', { name: 'Description', exact: true }).click();
        await p.keyboard.press('Control+End');
        await p.keyboard.press('Enter');
        await p.keyboard.type(a.line);
        await p.keyboard.press('Escape');
        return;
      }
      case 'check': {
        const detail = await this.#task(a.item.id);
        const add = detail.getByTestId('checklist-add');
        if (!(await add.count())) await detail.getByTestId('checklist-toggle').click();
        await add.fill(a.text);
        await add.press('Enter');
        return;
      }
      case 'checkTick': {
        const detail = await this.#task(a.item.id);
        const text = checklist(a.item)[a.line]?.fields.text?.split(' ')[0] ?? '';
        const lines = detail.getByTestId('checklist-item');
        await lines.first().waitFor();
        const at = await lines.evaluateAll(
          (all, text) =>
            all.findIndex(
              (e) =>
                e.textContent.includes(text) ||
                [...e.querySelectorAll('input,textarea')].some((f) =>
                  (f as HTMLInputElement).value.includes(text),
                ),
            ),
          text,
        );
        if (at < 0) throw new Missed('the line');
        await lines.nth(at).getByRole('checkbox').click();
        return;
      }
      case 'priority': {
        await (await this.#task(a.item.id)).getByTestId('detail-more').click();
        const name = ['Low', 'Medium', 'High'][a.priority - 1]!;
        await p.getByTestId('menu-priorities').getByRole('menuitemradio', { name }).first().click();
        return;
      }
      case 'done':
      case 'reopen': {
        const box = (await this.#task(a.item.id)).getByRole('checkbox').first();
        if ((await box.getAttribute('aria-checked')) === String(a.do === 'done'))
          throw new Missed('already so');
        await box.click();
        // (With open subtasks it asks first.)
        const ask = p.getByRole('alertdialog').getByRole('button').last();
        if (await ask.count()) await ask.click();
        return;
      }
      case 'trash':
        await this.#more(await this.#task(a.item.id), 'detail-delete');
        return;
      case 'move': {
        const to = (await this.view()).records.find(
          (r) => r.payload?.type === 'list' && r.spaceId === a.list,
        );
        if (!to) throw new Missed('the list');
        await this.#more(await this.#task(a.item.id), 'more-move');
        const name = (await this.inbox()) === a.list ? 'Inbox' : String(field(to, 'name'));
        const target = p.getByTestId('move-target').filter({ hasText: name });
        const sections = p.getByTestId('move-list').filter({ hasText: name });
        const areas = p.getByTestId('move-area');
        await target.or(sections).or(areas).first().waitFor();
        for (let i = 0; i < (await areas.count()); i++) {
          if (await target.or(sections).count()) break;
          await areas.nth(i).click();
          await sleep(200);
        }
        if (await sections.count()) await sections.first().click();
        await target.first().click();
        return;
      }
      case 'comment': {
        await this.#more(await this.#task(a.item.id), 'add-comment');
        const bar = p.getByTestId('comment-bar').filter({ visible: true });
        await bar.getByLabel('Add a comment').fill(a.body);
        await bar.getByRole('button', { name: 'Send comment' }).click();
        return;
      }
      case 'attach':
        await (
          await this.#task(a.item.id)
        )
          .getByTestId('attach-input')
          .setInputFiles({ name: a.name, mimeType: 'text/plain', buffer: a.bytes });
        return;
      case 'list': {
        await p.getByTestId('sidebar-new').first().click();
        await p.getByRole('menuitem', { name: /^(New list|List)$/ }).click();
        const name = p.getByTestId('list-editor').getByLabel('Name', { exact: true });
        await name.fill(a.name);
        await name.press('Enter');
        return;
      }
      case 'area': {
        await p.getByTestId('sidebar-new').first().click();
        await p.getByTestId('new-area').click();
        const dialog = p.getByRole('dialog').filter({ visible: true });
        await dialog.getByLabel('Name').fill(a.name);
        await dialog.getByRole('button', { name: 'Create area' }).click();
        return;
      }
      case 'share': {
        const dialog = await this.#sharing(a.list);
        await dialog.getByLabel('Email of the person to share with').fill(a.email);
        await dialog.getByRole('button', { name: 'Add', exact: true }).click();
        await dialog.getByTestId('invited').or(dialog.getByText('already')).first().waitFor();
        return;
      }
      case 'remove': {
        const dialog = await this.#sharing(a.list);
        await dialog.getByTestId('member-role').first().click();
        await p.getByRole('menuitem', { name: /^Remove/ }).click();
        await p.getByTestId('remove-member-confirm').click();
        return;
      }
      case 'leave':
        await this.#go(`/l/${linkCode(a.list)}`);
        await this.#menu('Leave list…');
        await p.getByTestId('leave-list-confirm').click();
        return;
      case 'accept': {
        const accept = p.getByTestId('invitation').getByRole('button', { name: 'Accept' });
        if (!(await accept.count())) throw new Missed('an invitation');
        await accept.first().click();
        await sleep(300);
        return;
      }
      default:
        throw new Error(`the web tab can't ${a.do}`);
    }
  }

  /** A link followed, as from another task */
  async #go(path: string) {
    const landed = this.#p.evaluate(async (path) => {
      const a = document.createElement('a');
      a.href = path;
      document.body.append(a);
      // Until it's there: SvelteKit takes the focus out of the field written in as it lands (the
      // app's own ways to a view don't), and what's typed after that would go nowhere.
      const landed = new Promise<void>((done) => {
        const over = (e?: Event) => {
          if (e && e.target !== document.body) return;
          removeEventListener('focusin', over);
          done();
        };
        addEventListener('focusin', over);
        setTimeout(over, 3000);
      });
      a.click();
      a.remove();
      await landed;
    }, path);
    await landed.catch(async (e: unknown) => {
      // The page loaded itself anew on the way (as in `view`): it opens there.
      if (!/context was destroyed|because of a navigation/.test(String(e))) throw e;
      this.log('the page loads itself anew on its way');
      await this.#p.getByTestId('sidebar-new').first().waitFor({ timeout: 60_000 });
    });
    if (path.startsWith('/l/'))
      await this.#p.getByRole('main').getByRole('heading', { level: 1 }).first().waitFor();
  }
  async #task(id: string) {
    await this.#go(`/t/${linkCode(id)}`);
    const detail = this.#p.getByTestId('task-detail').filter({ visible: true });
    await detail.getByLabel('Title', { exact: true }).waitFor();
    return detail;
  }
  async #more(detail: Locator, item: string) {
    await detail.getByTestId('detail-more').click();
    await this.#p.getByTestId(item).click();
  }
  async #menu(item: string) {
    const main = this.#p.getByRole('main');
    await main.getByRole('button', { name: 'List menu' }).click();
    await this.#p.getByRole('menuitem', { name: item }).click();
  }
  async #sharing(list: string) {
    await this.#go(`/l/${linkCode(list)}`);
    await this.#menu('Share…');
    const dialog = this.#p.getByTestId('share-dialog');
    await dialog.waitFor();
    return dialog;
  }

  async #home() {
    for (let i = 0; i < 8; i++) {
      if (!(await this.#p.locator(OPEN).count())) return;
      await this.#p.keyboard.press('Escape');
      await sleep(100);
    }
  }
  /** Until what was typed is in its own copy */
  async #saved() {
    await this.#p.waitForFunction(
      (busy) => busy.every((b) => !document.documentElement.hasAttribute(`data-${b}`)),
      BUSY,
      { timeout: 20_000 },
    );
  }

  async sync() {
    const p = this.#p;
    try {
      await this.#saved();
      await this.#home();
      await p.getByRole('button', { name: 'Account' }).first().click();
      // (Off while it syncs by itself, which takes a while on a busy machine.)
      await p.getByTestId('sync-now').click({ timeout: 60_000 });
      await sleep(100);
      const state = () =>
        p.locator('[data-testid=sync-status]:visible').first().getAttribute('data-state');
      await p.keyboard.press('Escape');
      for (let i = 0; i < 300; i++) {
        if ((await state()) === 'synced') return null;
        await sleep(100);
      }
      return `its account says ${await state()}`;
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    }
  }

  /** The tab is closed as it is, and the app opened again */
  async restart() {
    await this.#p.close({ runBeforeUnload: false });
    await this.#open();
    await this.#p.getByTestId('sidebar-new').first().waitFor({ timeout: 30_000 });
  }

  problems = () => this.#wrong.splice(0);
  async close() {
    await this.#ctx?.close();
  }
}
