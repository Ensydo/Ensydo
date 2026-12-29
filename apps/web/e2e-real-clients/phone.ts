import { join } from 'node:path';
import { CoreProcess } from './core-process';
import {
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

export interface Backup {
  key: string;
  manifest: Buffer;
  records: Buffer;
}

/**
 * A phone: the native apps' core and store, driven with the events the native Android app sends
 * (AppViewModel.kt), and syncing when it does: soon after a change, and as the server says there's
 * something new.
 */
export class Phone implements Device {
  readonly #core: CoreProcess;
  readonly #wrong: string[] = [];
  #syncing: Promise<string | null> | undefined;
  #soon: NodeJS.Timeout | undefined;
  #closed = false;
  #events: AbortController | undefined;
  #transfers = 0;
  /** This run of the app asked for an Inbox (AppViewModel.kt `accountInbox`) */
  #asked = false;
  /** Syncs by itself */
  awake = true;
  readonly can: ReadonlySet<Kind> = new Set<Kind>([
    ...([
      'add',
      'quickAdd',
      'mark',
      'handOver',
      'title',
      'line',
      'check',
      'checkTick',
      'date',
      'priority',
      'done',
    ] as const),
    ...(['reopen', 'trash', 'restore', 'purge', 'move', 'toSection', 'comment'] as const),
    ...(['editComment', 'dropComment', 'attach', 'list', 'nameList', 'trashList'] as const),
    ...(['restoreList', 'area', 'toArea', 'section', 'routine', 'checkin', 'share'] as const),
    ...(['role', 'remove', 'leave', 'accept'] as const),
  ]);

  constructor(
    readonly name: string,
    readonly person: Person,
    readonly line: Line,
    readonly off: number,
    dir: string,
    readonly log: (what: string) => void,
  ) {
    this.#core = new CoreProcess(join(dir, name), line.url, () => Date.now() + off);
    this.#core.onNote = (n) => {
      if (n.effect === 'sync' && n.op === 'pushSoon' && this.awake) this.#syncSoon(600);
      const error = (n.outcome as Record<string, unknown> | undefined)?.outcome;
      if (n.op === 'done' && (error === 'failed' || (n.effect === 'sync' && n.error)))
        this.log(`${n.effect} failed: ${JSON.stringify(n).slice(0, 400)}`);
    };
  }

  /** The first device of an account makes it */
  async signUp() {
    await this.#enter('signUp');
  }
  async start(meanwhile?: () => Promise<void>) {
    await this.#enter('signIn', meanwhile);
  }

  async #enter(how: 'signUp' | 'signIn', meanwhile?: () => Promise<void>) {
    this.#core.start();
    const { email, password } = this.person;
    const done = await this.#core.call<{ result: { userId: string; token: string } }>(
      'account',
      how,
      { email, password },
    );
    const r = done?.result;
    if (!r?.token) throw new Error(`${this.name}: ${how} failed: ${JSON.stringify(done)}`);
    this.person.user = r.userId;
    this.#core.token = r.token;
    await this.#open();
    const [error] = await Promise.all([this.sync(), meanwhile?.()]);
    if (error && meanwhile) this.log(`its first sync failed: ${error}`);
    else if (error) throw new Error(`${this.name}: its first sync failed: ${error}`);
    this.#core.event('lists', 'ensureInbox');
    await this.#core.quiet();
    void this.#listen();
  }

  async #open() {
    this.#asked = false;
    this.#screens();
    await this.#core.call('sync', 'open', { userId: this.person.user });
    this.#core.event('screens', 'show', { key: { screen: 'browse' } });
  }
  #screens() {
    this.#core.event('screens', 'start', {
      zone: 'Europe/Berlin',
      me: this.person.user,
      inboxName: 'Inbox',
      language: { language: 'en', dayFirst: false },
      email: this.person.email,
    });
  }

  /** The app's event stream: something new on the server, a sync */
  async #listen() {
    while (!this.#closed) {
      const stop = (this.#events = new AbortController());
      try {
        const res = await fetch(`${this.line.url}/api/sync/events`, {
          headers: { authorization: `Bearer ${this.#core.token}` },
          signal: stop.signal,
        });
        for await (const _ of res.body ?? []) if (this.awake) this.#syncSoon(200);
      } catch {
        // (cut: again in a moment)
      }
      await sleep(1000);
      if (this.awake && !this.#closed) this.#syncSoon(100);
    }
  }

  #syncSoon(ms: number) {
    this.#soon ??= setTimeout(() => {
      this.#soon = undefined;
      if (this.#closed) return;
      this.sync().catch(() => undefined);
    }, ms);
  }

  sync() {
    this.#syncing ??= this.#sync().finally(() => (this.#syncing = undefined));
    return this.#syncing;
  }
  startSync() {
    this.sync().catch(() => undefined);
  }
  async #sync(): Promise<string | null> {
    const done = await this.#core.call('sync', 'sync');
    if (!done) return this.#closed ? 'closed' : 'the sync never ended';
    if (done.error) return String(done.error);
    await this.#ensureInbox();
    return null;
  }

  /** An account without an Inbox gets one once a sync went through */
  async #ensureInbox() {
    // (No answer where the app was just started again: the next sync asks.)
    if (this.#asked || this.#closed) return;
    if (await this.inbox().catch((e) => (e instanceof Missed ? 'not known' : Promise.reject(e))))
      return;
    this.#asked = true;
    this.log('has no Inbox after a sync: it asks for one');
    this.#core.event('lists', 'ensureInbox');
    await this.#core.still();
  }

  async inbox() {
    const s = await this.#core.screen<{ inbox: { id: string } | null }>({ screen: 'browse' });
    if (!s) throw new Missed('Browse');
    return s.inbox?.id ?? null;
  }

  /** Quick add, wherever the app is; the title it couldn't add is told */
  async quickAdd(title: string) {
    const c = this.#core;
    // (The app waits for its Inbox: `inboxHere`.)
    for (let i = 0; i < 40 && !(await this.inbox()); i++) await sleep(250);
    const from = c.notes.length;
    c.event('add', 'add', {
      input: { text: title, ignored: [], now: c.now(), note: false },
      from: { from: 'today' },
      notebooks: [],
      filter: null,
      draft: null,
    });
    await c.still();
    const no = c.notes.slice(from).find((n) => JSON.stringify(n).includes('"add"') && n.error);
    if (no) throw new Missed(`not added, and said so: ${String(no.error)}`);
  }

  async view(): Promise<View> {
    const [records, spaces, rescued, purges] = [
      (await this.#core.records()) as unknown as Rec[],
      await this.#core.meta('spaces'),
      await this.#core.meta('rescued'),
      await this.#core.meta('purges'),
    ];
    return {
      records,
      spaces: JSON.parse(spaces ?? '[]') as Space[],
      rescued: rescued ?? '',
      purges: JSON.parse(purges ?? '[]') as View['purges'],
    };
  }

  async act(a: Act) {
    const c = this.#core;
    const write = (r: Rec, fields: object) =>
      c.event('sync', 'write', { record: { spaceId: r.spaceId, id: r.id, keyId: '' }, fields });
    switch (a.do) {
      case 'add': {
        if (a.parent) c.event('add', 'subtask', { parent: a.parent, text: a.title });
        else
          c.event('add', 'add', {
            input: {
              text: a.title + (a.repeat ? ' every day' : ''),
              ignored: [],
              now: c.now(),
              note: false,
            },
            from: { from: 'list', id: a.list },
            notebooks: [],
            filter: null,
            draft: null,
          });
        break;
      }
      case 'quickAdd':
        if (a.cold) {
          await this.#inTurn(async () => {
            await c.kill();
            c.start();
            await c.call('account', 'unlock', { userId: this.person.user });
            this.#asked = false;
            this.#screens();
            c.event('sync', 'open', { userId: this.person.user });
            c.event('screens', 'show', { key: { screen: 'browse' } });
          });
          if (this.awake) this.#syncSoon(5);
        }
        return this.quickAdd(a.title);
      case 'mark':
        write(a.list, { inbox: true, order: a.order });
        break;
      case 'handOver':
        c.event('sharing', 'makeOwner', { list: a.list, user: a.user });
        break;
      case 'title':
        write(a.item, { title: a.title });
        break;
      case 'line': {
        // Typed for a moment, over the text the card had when it was opened.
        const was = String(field(a.item, 'body') ?? '');
        await sleep(a.line.length * 10);
        if (!(await this.view()).records.some((r) => r.id === a.item.id))
          throw new Missed('the task');
        c.event('sync', 'writeText', {
          record: { spaceId: a.item.spaceId, id: a.item.id, keyId: '' },
          field: 'body',
          text: was ? `${was}\n\n${a.line}` : a.line,
          was,
        });
        break;
      }
      case 'check':
        // (Its card has a place for a new line once the task is a checklist.)
        if (!field(a.item, 'checklistMode'))
          c.event('checklist', 'mode', { id: a.item.id, on: true });
        c.event('checklist', 'add', { id: a.item.id, text: a.text });
        break;
      case 'checkTick':
        c.event('checklist', 'tick', { id: a.item.id, line: a.line, done: a.done });
        break;
      case 'date':
        c.event('batch', 'date', { ids: [a.item.id], start: { date: a.date, time: null } });
        break;
      case 'priority':
        c.event('batch', 'priority', { ids: [a.item.id], priority: a.priority });
        break;
      case 'done':
        c.event('batch', 'complete', { ids: [a.item.id] });
        break;
      case 'reopen':
      case 'trash':
      case 'restore':
        c.event('batch', a.do, { ids: [a.item.id] });
        break;
      case 'purge':
        c.event('history', 'purgeItems', { ids: [a.item.id] });
        break;
      case 'move':
      case 'toSection':
        c.event('batch', 'move', {
          ids: [a.item.id],
          listId: a.do === 'move' ? a.list : a.item.spaceId,
          section: a.do === 'move' ? null : a.section.id,
          notebook: false,
        });
        break;
      case 'comment':
        c.event('comments', 'add', { taskId: a.item.id, body: a.body });
        break;
      case 'editComment':
        c.event('comments', 'edit', { id: a.comment.id, body: a.body });
        break;
      case 'dropComment':
        c.event('comments', 'delete', { id: a.comment.id });
        break;
      case 'attach': {
        c.file(a.name, a.bytes);
        c.event('files', 'attach', {
          item: a.item.id,
          transfer: `t${++this.#transfers}`,
          source: a.name,
          size: a.bytes.length,
          name: a.name,
          kind: 'text/plain',
        });
        break;
      }
      case 'list':
        c.event('lists', 'create', { name: a.name });
        break;
      case 'nameList':
        c.event('lists', 'edit', { id: a.list, name: a.name });
        break;
      case 'trashList':
        c.event('lists', 'trash', { id: a.list });
        break;
      case 'restoreList':
        c.event('lists', 'restore', { id: a.list });
        break;
      case 'area':
        c.event('lists', 'createArea', { name: a.name, personalName: 'Personal' });
        break;
      case 'toArea':
        c.event('lists', 'moveToArea', { id: a.list, area: a.area });
        break;
      case 'section':
        c.event('lists', 'addSection', { list: a.list, name: a.name });
        break;
      case 'routine':
        c.event('routine', 'save', {
          draft: {
            id: null,
            name: a.name,
            description: '',
            icon: null,
            color: null,
            kind: 'build',
            often: { type: 'times', per: 'day', count: 1 },
            amount: { target: 9, unit: 'pages', step: 1 },
            who: null,
            reminders: [],
            category: null,
            custom: false,
            shape: null,
            list: a.list,
            mode: 'together',
          },
        });
        break;
      case 'checkin':
        c.event('routine', 'checkin', {
          id: a.routine.id,
          date: a.date,
          tap: { tap: 'by', by: 1 },
        });
        break;
      case 'share':
        c.event('sharing', 'invite', { list: a.list, email: a.email, role: a.role });
        break;
      case 'role':
        c.event('sharing', 'setRole', { list: a.list, user: a.user, role: a.role });
        break;
      case 'remove':
        c.event('sharing', 'remove', { list: a.list, user: a.user });
        break;
      case 'leave':
        c.event('sharing', 'leave', { list: a.list });
        break;
      case 'accept':
        await this.#accept();
    }
    await c.still();
  }

  async #accept() {
    const c = this.#core;
    const done = await c.call<{
      outcome?: { invitations?: { shareId: string; spaceId: string }[] };
      result?: { invitations?: { shareId: string; spaceId: string }[] };
    }>('sharing', 'receiveShares', { ask: null }, 20_000);
    const invitations = (done?.outcome ?? done?.result)?.invitations;
    if (!invitations?.length) throw new Missed('an invitation');
    c.event('sharing', 'accept', { shareId: invitations[0]!.shareId, verified: false });
  }

  async file(item: string, id: string, name: string) {
    const transfer = `t${++this.#transfers}`;
    const c = this.#core;
    const from = c.notes.length;
    c.event('files', 'open', { item, id, transfer });
    if (!(await c.quiet())) return null;
    const failed = c.notes.slice(from).find((n) => JSON.stringify(n).includes('"failed"'));
    if (failed) {
      this.log(`opening ${name}: ${JSON.stringify(failed)}`);
      return null;
    }
    return c.readFile(`${transfer}.plain`);
  }

  restart() {
    return this.#inTurn(async () => {
      await this.#core.kill();
      this.#core.start();
      await this.#core.call('account', 'unlock', { userId: this.person.user });
      await this.#open();
    });
  }

  #turn: Promise<unknown> = Promise.resolve();
  /** One start of the app after the other: it opens the store it unlocked itself */
  #inTurn(start: () => Promise<void>): Promise<void> {
    const mine = this.#turn.then(start);
    this.#turn = mine.catch(() => undefined);
    return mine;
  }

  problems() {
    if (this.#core.crashed) this.#wrong.push(`${this.name}: ended: ${this.#core.crashed}`);
    return this.#wrong.splice(0);
  }

  /** A backup of the account as it is, with the recovery key made for it */
  async backup(): Promise<Backup> {
    const ask = async (event: string, fields: object) => {
      const done = await this.#core.call('account', event, fields as Record<string, unknown>);
      const result = (done?.result ?? done?.outcome) as Record<string, unknown> | undefined;
      if (!result || done?.error || result.outcome === 'failed')
        throw new Missed(`${event}: ${JSON.stringify(done)}`);
      return result;
    };
    const { recoveryKey: key } = await ask('newRecoveryKey', {
      email: this.person.email,
      current: this.person.password,
    });
    await ask('saveRecoveryKey', { typed: key });
    await ask('writeBackup', { manifest: 'm.json', records: 'r.msgpack' });
    return {
      key: key as string,
      manifest: await this.#core.readFile('m.json'),
      records: await this.#core.readFile('r.msgpack'),
    };
  }

  /** Restores it into this account; `cut`: the app is killed after so many ms, and restore not over */
  async restoreBackup(b: Backup, cut?: number) {
    const c = this.#core;
    c.file('m.json', b.manifest);
    c.file('r.msgpack', b.records);
    const done = c.call('account', 'restoreBackup', {
      manifest: 'm.json',
      records: 'r.msgpack',
      recoveryKey: b.key,
      sync: true,
    });
    if (cut === undefined) {
      const over = await done;
      const result = over?.result as
        { outcome?: string; spaces?: Record<string, string> } | undefined;
      const anew = Object.entries(result?.spaces ?? {}).filter(([was, now]) => was !== now);
      return {
        told: JSON.stringify(over),
        ok: result?.outcome === 'restored',
        anew: anew.map(([, now]) => now),
      };
    }
    await Promise.race([done, sleep(cut)]);
    await this.restart();
    return { told: `cut after ${cut} ms`, ok: false, anew: [] };
  }

  /** Its Inbox into the trash, as another app may do it: the apps of today don't offer it */
  async trashInbox(list: string) {
    const c = this.#core;
    c.event('sync', 'write', {
      record: { spaceId: list, id: list, keyId: '' },
      fields: { deletedAt: new Date(c.now()).toISOString() },
    });
    await c.still();
  }
  async restoreList(list: string) {
    this.#core.event('lists', 'restore', { id: list });
    await this.#core.still();
  }

  /** Back to before it signed in */
  async leave() {
    await this.#core.kill();
  }

  async close() {
    this.#closed = true;
    clearTimeout(this.#soon);
    this.#events?.abort();
    await this.#core.kill();
  }

  get notes() {
    return this.#core.notes;
  }
}
