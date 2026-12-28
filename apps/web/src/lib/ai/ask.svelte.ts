/**
 * Ask's conversation (cNWkU9Bm; behind the `ask` developer flag until RDDu4kBq's last step): the
 * questions and answers of this sheet, the consent the first request to a place needs, and the
 * requests themselves. Lives while the sheet does; not synced and not kept (decided: Ask history
 * isn't synced; "What was sent" is the record, 30 days).
 */
import { app } from '../app.svelte';
import { keyring } from '../local-key';
import { getLocale, m } from '../i18n';
import { localDate } from '../dates';
import type { Workspace } from '../workspace/workspace.svelte';
import { askContext, byWords, sharedLists } from './ask-context';
import { askRequest, readAnswer, type AskAnswer, type AskList, type MadeTask } from './ask';
import { AiError, chat, type ChatRequest, type ModelSetup } from './client';
import { applyChanges, context, findTask, picked, undoChanges } from './ask-changes';
import { feedback } from '../feedback.svelte';
import {
  preview,
  stale,
  undoable,
  undoPreview,
  type Applied,
  type Field,
  type FieldChange,
  type Preview,
  type TaskChange,
} from './changes';
import { homePlace, hostOf, provider, type HomePlace, type Provider } from './providers';
import { aiConsent, consentKey, modelChoice, needsConsent } from './setting';
import { AiDb, AiStore } from './store';

/** Per account database object: a new login (even to the same account) opens it afresh */
let opened: { db: object; store: AiStore } | null = null;

/** The open account's AI store (store.ts), opened once per account database */
export async function aiStore(): Promise<AiStore | null> {
  const db = app.db;
  if (!db) return null;
  if (opened?.db === db) return opened.store;
  const sealer = keyring(db).now() ?? (await keyring(db).get());
  opened = { db, store: new AiStore(new AiDb(db.name), sealer) };
  return opened.store;
}

/** The model as set up in Settings › Assist, with its key; null when it isn't */
export async function modelSetup(): Promise<ModelSetup | null> {
  const choice = modelChoice.current;
  if (!choice?.model || !choice.base) return null;
  const p = provider(choice.provider);
  const key = (await (await aiStore())?.key(p.id, choice.base)) ?? null;
  if (p.key === 'required' && !key) return null;
  return { provider: p, base: choice.base, model: choice.model, key };
}

/**
 * Sends `request` once it's kept under "What was sent" (so it shows even when the answer never
 * comes). The only way a request with tasks goes out: what can't be kept (logged out meanwhile)
 * isn't sent.
 */
export async function sendKept(
  setup: ModelSetup,
  request: ChatRequest,
  signal: AbortSignal,
): Promise<unknown> {
  const store = await aiStore();
  if (!store) throw new AiError('unreachable', 'No open account to keep the request in.');
  await store.logSent({
    at: Date.now(),
    provider: setup.provider.id,
    base: setup.base,
    model: setup.model,
    request,
  });
  signal.throwIfAborted();
  return chat(setup, request, signal);
}

/** What the consent sheet asks before the first request to a place */
export interface ConsentAsk {
  provider: Provider;
  /** Its host, as shown */
  host: string;
  /** A home computer's server, and where (the lighter sheet); null: someone else's */
  home: HomePlace | null;
  /** Shared lists whose tasks go too, with their people */
  shared: AskList[];
  answer: (ok: boolean) => void;
}

export interface Exchange {
  question: string;
  answer: AskAnswer | null;
  error: AiError | null;
  /** Waiting for the answer */
  busy: boolean;
  /** Tasks made from this answer's suggestions (their IDs) */
  made: string[];
  /** Its suggested tasks ticked (by index): none in advance, the person picks each */
  picked: number[];
  /** The other people of its suggested tasks' lists, by list ID, as the rows say it */
  sharedWith: Record<string, string[]>;
  /** A list was shared since the rows said it wasn't: nothing was made, its tasks are unticked */
  nowShared: boolean;
  /** Making them */
  making: boolean;
  /** Its proposed changes as shown, read when the answer came (changes.ts) */
  preview: Preview | null;
  /** Fields ticked or unticked by hand (`<task> <field>`): the rest go by the preview's rules */
  picks: Record<string, boolean>;
  /** Writing them */
  applying: boolean;
  /** How many tasks were changed, once applied */
  applied: number | null;
}

/** A field's key in `picks` */
export const pickKey = (t: TaskChange, field: Field) => `${t.id} ${field}`;

/**
 * Whether a field is ticked: as ticked by hand, else as the rules say, unticked when it changed
 * since it was shown (a sync came in: applying would overwrite that change)
 */
export function ticked(
  picks: Record<string, boolean>,
  t: TaskChange,
  c: FieldChange,
  now: (id: string) => import('@ensydo/kernel').Task | undefined,
): boolean {
  return picks[pickKey(t, c.field)] ?? (c.on && !stale(c, now(t.id)));
}

export class AskSession {
  exchanges = $state<Exchange[]>([]);
  /** Showing the consent sheet: its question */
  consent = $state<ConsentAsk | null>(null);
  #abort: AbortController | null = null;

  constructor(private readonly ws: Workspace) {}

  /** Waiting for an answer or for the consent: no other question meanwhile */
  get busy() {
    return !!this.consent || this.exchanges.some((e) => e.busy);
  }

  /** Stops the request under way (the sheet closed) */
  stop() {
    this.#abort?.abort();
    this.#abort = null;
    this.consent?.answer(false);
  }

  /** Asks `question`; false when no model is set up (the sheet shows the setup instead) */
  async ask(question: string): Promise<boolean> {
    const q = question.trim();
    if (!q || this.busy) return true;
    const setup = await modelSetup();
    if (!setup) return false;
    const { request, refs, shared } = await this.#request(q);
    const ok = await this.#agreed(setup, shared);
    if (!ok) return true;
    this.exchanges.push({
      question: q,
      answer: null,
      error: null,
      busy: true,
      made: [],
      picked: [],
      sharedWith: {},
      nowShared: false,
      making: false,
      preview: null,
      picks: {},
      applying: false,
      applied: null,
    });
    const ex = this.exchanges[this.exchanges.length - 1]!;
    const abort = (this.#abort = new AbortController());
    try {
      const answer = readAnswer(await sendKept(setup, request, abort.signal), refs);
      if (!answer.text && !answer.tasks.length && !answer.make.length && !answer.change.length)
        throw new AiError('answer', 'The answer was empty.');
      if (answer.change.length) {
        const p = preview(answer.change, context(this.ws));
        ex.preview = p.tasks.length || p.more ? p : null;
      }
      ex.sharedWith = this.#sharedNow(answer.make);
      ex.answer = answer;
    } catch (e) {
      if (abort.signal.aborted) return true;
      ex.error = e instanceof AiError ? e : new AiError('server', String(e));
      ex.answer = null;
    } finally {
      ex.busy = false;
      if (this.#abort === abort) this.#abort = null;
    }
    return true;
  }

  /** The list a suggested task goes to: its own while it's there, else the Inbox */
  #listOf(t: MadeTask): string | undefined {
    const view = this.ws.data.view;
    // Not a list made for a routine (List.forRoutine): not one to the user
    const own = view.lists.find((l) => l.id === t.list && !l.forRoutine);
    return own?.id ?? view.inbox?.id;
  }

  /** The other people of the lists `tasks` go to, now (only lists shared with someone) */
  #sharedNow(tasks: MadeTask[]): Record<string, string[]> {
    const { sharedWith } = context(this.ws);
    return Object.fromEntries(
      tasks.flatMap((t) => {
        const list = this.#listOf(t);
        const people = list ? sharedWith(list) : [];
        return list && people.length ? [[list, people]] : [];
      }),
    );
  }

  /** The other people who'd see a suggested task, as its row says it */
  seenBy(ex: Exchange, t: MadeTask): string[] {
    return ex.sharedWith[this.#listOf(t) ?? ''] ?? [];
  }

  /**
   * Makes the ticked tasks an answer suggests, in their lists or the Inbox. When one of their
   * lists is shared by now and its row didn't say so, nothing is made: the rows say it then,
   * unticked, to be picked again (as the core's `Make` does).
   */
  async make(ex: Exchange): Promise<void> {
    if (ex.making || ex.made.length || !ex.answer) return;
    const all = ex.answer.make;
    const now = this.#sharedNow(all);
    const unsaid = (i: number) => {
      const list = this.#listOf(all[i]!);
      return !!list && list in now && !(list in ex.sharedWith);
    };
    ex.nowShared = ex.picked.some(unsaid);
    if (ex.nowShared) {
      ex.picked = ex.picked.filter((i) => !unsaid(i));
      ex.sharedWith = now;
      return;
    }
    ex.making = true;
    for (const [i, t] of all.entries()) {
      if (!ex.picked.includes(i)) continue;
      const listId = this.#listOf(t);
      if (!listId) continue;
      const id = await this.ws.act.addTask({
        title: t.title,
        listId,
        start: t.date ? { date: t.date, time: null } : null,
        reminders: [],
        repeat: null,
        tags: [],
        priority: 0,
        ...(t.note ? { body: t.note } : {}),
      });
      if (id) ex.made.push(id);
    }
    ex.making = false;
  }

  /**
   * Applies the ticked changes of an answer; they're the last Ask change then (what was written
   * before a failure too). Returns what was applied, for the toast's Undo.
   */
  async apply(ex: Exchange): Promise<Applied | null> {
    if (!ex.preview || ex.applying || ex.applied !== null) return null;
    ex.applying = true;
    const started = Date.now();
    // The ticks as applied, frozen: the fields hold the new values after, which read as changed.
    ex.picks = this.#frozen(ex.preview, ex.picks);
    const picks = ex.picks;
    try {
      const applied = await applyChanges(
        this.ws,
        picked(this.ws, ex.preview.tasks, (t, field) => picks[pickKey(t, field)]!),
      );
      ex.applied = applied?.tasks.length ?? 0;
      if (applied) this.last = applied;
      return applied;
    } catch (e) {
      // Some may be written: those can be undone
      await this.loadLast();
      ex.applied = this.last && this.last.at >= started ? this.last.tasks.length : 0;
      feedback.warn({ key: 'ask-apply', message: m.ask_changes_failed({ message: String(e) }) });
      return null;
    } finally {
      ex.applying = false;
    }
  }

  /** Every field's tick as it is now (by hand, else by the rules), by its key */
  #frozen(p: Preview, picks: Record<string, boolean>): Record<string, boolean> {
    const now = (id: string) => findTask(this.ws, id);
    return Object.fromEntries(
      p.tasks.flatMap((t) => t.fields.map((c) => [pickKey(t, c.field), ticked(picks, t, c, now)])),
    );
  }

  /** The last Ask change, while it can be undone (24 h): "Undo last Ask change" */
  last = $state<Applied | null>(null);
  /** Showing what undoing it would do: read when asked, so what changed since shows unticked */
  undoing = $state<{ preview: Preview; picks: Record<string, boolean>; busy: boolean } | null>(
    null,
  );

  async loadLast(): Promise<void> {
    const last = (await (await aiStore())?.lastChange()) ?? null;
    this.last = undoable(last) ? last : null;
  }

  /** Shows what undoing the last Ask change would do */
  async startUndo(): Promise<void> {
    await this.loadLast();
    if (!this.last) return;
    this.undoing = { preview: undoPreview(this.last, context(this.ws)), picks: {}, busy: false };
  }

  /** Undoes the ticked fields of the last Ask change; it's gone then (undone once) */
  async undo(): Promise<number> {
    const u = this.undoing;
    const last = this.last;
    if (!u || !last || u.busy) return 0;
    u.busy = true;
    u.picks = this.#frozen(u.preview, u.picks);
    const picks = u.picks;
    const writes = picked(this.ws, u.preview.tasks, (t, field) => picks[pickKey(t, field)]!);
    try {
      await undoChanges(this.ws, last, writes);
      return writes.length;
    } catch (e) {
      feedback.warn({ key: 'ask-apply', message: m.ask_changes_failed({ message: String(e) }) });
      return 0;
    } finally {
      // Undone once, also in part
      this.last = null;
      this.undoing = null;
    }
  }

  async #request(question: string) {
    const view = this.ws.data.view;
    const all = view.lists.flatMap((l) => [...l.open, ...l.done]);
    const words = byWords(all, question);
    const byMeaning = await this.#byMeaning(question);
    const me = app.me?.id ?? null;
    const sharedWith = (listId: string) =>
      app
        .membersOf(listId)
        .filter((u) => u.id !== me && !u.agentOf)
        .map((u) => app.nameOf(u.id, u.email) || u.email || '')
        .filter(Boolean);
    const today = localDate();
    // A list made for a routine isn't one to the user (List.forRoutine): Ask never names it
    const lists = view.lists.filter((l) => !l.forRoutine);
    const context = askContext(lists, [...words, ...byMeaning], today, sharedWith);
    const locale = getLocale();
    const { request, refs } = askRequest({
      question,
      history: this.exchanges.flatMap((e) =>
        e.answer ? [{ question: e.question, answer: e.answer.text }] : [],
      ),
      tasks: context.tasks,
      lists: context.lists,
      today,
      // eslint-disable-next-line svelte/prefer-svelte-reactivity -- not read reactively
      weekday: new Date(`${today}T12:00:00`).toLocaleDateString('en', { weekday: 'long' }),
      language: locale === 'de' ? 'German' : 'English',
    });
    return { request, refs, shared: sharedLists(context.lists) };
  }

  /** Tasks related by meaning, when search by meaning is on and ready (else none) */
  async #byMeaning(question: string): Promise<string[]> {
    const { meaningOn } = await import('../meaning/setting');
    if (!meaningOn.current) return [];
    const { meaning } = await import('../meaning/meaning.svelte');
    return (await meaning.search(question, 30).catch(() => [])).map((h) => h.id);
  }

  /** Whether this device may send to `setup`'s place (agree), the consent shown in the sheet */
  async #agreed(setup: ModelSetup, shared: AskList[]): Promise<boolean> {
    const ok = await agree(setup, shared, (c) => (this.consent = c));
    this.consent = null;
    return ok;
  }
}

/**
 * Whether this device may send to `setup`'s place: asked once per provider and address (`show`
 * shows the question, until it's answered), and again when shared lists it didn't name would go
 * too
 */
export async function agree(
  setup: ModelSetup,
  shared: AskList[],
  show: (c: ConsentAsk) => void,
): Promise<boolean> {
  const key = consentKey(setup.provider.id, setup.base);
  const ids = shared.map((l) => l.id);
  if (!needsConsent(aiConsent.current[key], ids)) return true;
  const ok = await new Promise<boolean>((resolve) =>
    show({
      provider: setup.provider,
      host: hostOf(setup.base),
      home: setup.provider.cloud ? null : homePlace(setup.base),
      shared,
      answer: resolve,
    }),
  );
  if (ok)
    aiConsent.current = {
      ...aiConsent.current,
      // eslint-disable-next-line svelte/prefer-svelte-reactivity -- not read reactively
      [key]: { at: new Date().toISOString(), shared: ids },
    };
  return ok;
}
