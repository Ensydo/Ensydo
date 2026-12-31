import {
  createItem,
  createList,
  findReminder,
  NUDGE_ITEM,
  isEventReminder,
  newId,
  META_EVENT_REMINDERS,
  readEventReminders,
  RecordTooLargeError,
  orderAtEnd,
  orderBetween,
  storedOldReminderKey,
  storedReminderKey,
  type LocalRecord,
  type SyncEngine,
} from '@ensydo/kernel';
import { addedBefore } from '../added-before';
import {
  changeKept,
  clearShare,
  keptShares,
  peekShare,
  restash,
  sharedSummary,
  sharedTask,
  type StashedShare,
} from '../share';
import { hotListFromStorage, inboxFor } from '../tasks';

/** A task to show */
export interface Focus {
  listId: string;
  taskId: string;
  /** The caret goes to its title's end */
  title?: boolean;
  /** A link to the app just made it (`Shared.fromLink`): what it saved, said with Undo */
  fromLink?: string;
}

/**
 * What outside the app asks it to do once it is unlocked: show a task (a reminder or push
 * notification was tapped), a view, save content shared from another app.
 * Requests that arrive before the data is ready wait.
 */
export class Launch {
  /** A task to show, e.g. one just created from shared content (`title`: its title to edit). */
  focus = $state<Focus | null>(null);
  /** A task to show once it's in local storage (the notification may open the app first). */
  pendingFocus: string | null = null;
  /** A reminder email's link: its token and fire time, shown as its task once that's here. */
  pendingReminder: { token: string; at: number } | null = null;
  /** A view to show (a reminder email's link: Today for the overdue nudge) */
  view = $state<string | null>(null);
  private inboxPromise: Promise<string> | null = null;

  constructor(
    private readonly engine: () => SyncEngine | null,
    private readonly changed: () => void,
    /** The local records, in memory where the workspace has them */
    private readonly records: () => Promise<LocalRecord[]>,
    /** Whether there is no account (local mode) */
    private readonly local: () => boolean,
  ) {}

  /** Shows a task by ID (from a notification), once it's in local storage. */
  async focusTask(id: string) {
    const record = await this.engine()?.storage.get(id);
    if (record?.payload?.type === 'item') {
      this.focus = { listId: record.spaceId, taskId: id };
      this.pendingFocus = null;
    } else if (record?.payload?.type === 'habit') {
      // Its reminder was tapped: its details, where the user is (listId 'habits' marks it).
      this.focus = { listId: 'habits', taskId: id };
      this.pendingFocus = null;
    } else {
      this.pendingFocus = id;
    }
  }

  /** Runs what was waiting for the app to be unlocked and in sync. */
  async runPending(records?: LocalRecord[]) {
    if (this.pendingReminder) await this.findPendingReminder(records ?? (await this.records()));
    if (this.pendingFocus) await this.focusTask(this.pendingFocus);
  }

  /** The task a reminder email's token names, among the local tasks. */
  private async findPendingReminder(records: LocalRecord[]) {
    const engine = this.engine();
    const r = this.pendingReminder;
    if (!engine || !r) return;
    const [key, oldKey] = engine.locked
      ? [await storedReminderKey(engine.storage), await storedOldReminderKey(engine.storage)]
      : [await engine.reminderKey(), await engine.oldReminderKey()];
    const events = readEventReminders(await engine.storage.getMeta(META_EVENT_REMINDERS));
    const found = await findReminder(records, key, r.token, r.at, oldKey, events);
    if (!found) return;
    this.pendingReminder = null;
    // The overdue nudge's email: Today, where the overdue ones are on top; an event's: the calendar.
    if (found.itemId === NUDGE_ITEM) this.view = 'today';
    else if (isEventReminder(found.itemId)) this.view = 'calendar';
    else this.pendingFocus = found.itemId;
  }

  /**
   * The Inbox's list ID; creates the Inbox if there is none. Concurrent calls share one
   * creation. Fails while the account's may still be on its way (`inboxFor`); `empty`: the
   * server has just answered that the account has nothing yet.
   */
  inboxId(empty = false): Promise<string> {
    this.inboxPromise ??= (async () => {
      const engine = this.engine()!;
      // The lists' records: every record was read here when the workspace had none (boJce3yp).
      const inbox = await inboxFor(engine, this.local(), await engine.storage.listRecords());
      if (inbox.id) return inbox.id;
      if (inbox.wait && !empty) throw new Error('no first sync yet');
      const id = await createList(engine, {
        name: 'Inbox',
        order: orderBetween(null, null),
        inbox: true,
      });
      this.changed();
      return id;
    })().finally(() => (this.inboxPromise = null));
    return this.inboxPromise;
  }

  /**
   * Saves content shared from another app (Web Share Target) as an Inbox task.
   * While the account's Inbox may still be on its way (`early`: while there is none here) it's
   * kept on this device, also when the app closes, and saved after a sync. One call at a time.
   */
  saveShared(early = false): Promise<void> {
    const run = this.saving.then(() => this.saveSharedText(early));
    this.saving = run.catch(() => undefined);
    return run;
  }
  private saving: Promise<void> = Promise.resolve();
  /** Those no task can hold: tried once per start */
  private readonly tooLarge = new Set<string | undefined>();

  /** A new task at the Inbox's end; `id`: one that may be there already (not made twice). */
  async newInboxTask(engine: SyncEngine, values: { title: string; body: string }, id?: string) {
    const before = id ? await addedBefore(engine, id) : undefined;
    const made = before ? await engine.storage.get(before) : undefined;
    if (made) return { listId: made.spaceId, taskId: made.id };
    const listId = await this.inboxId();
    const inList = await hotListFromStorage(engine.storage, listId);
    const order = inList ? orderAtEnd(inList) : orderBetween(null, null);
    return { listId, taskId: await createItem(engine, listId, { ...values, order }, id) };
  }

  /** Saves one as a task and shows it (one kept is there already where the app closed after it). */
  private async saveOne(engine: SyncEngine, shared: StashedShare) {
    // Open, with the caret at its title's end: shared, it's often to be put in other words.
    this.focus = {
      ...(await this.newInboxTask(engine, sharedTask(shared), shared.id)),
      title: true,
      ...(shared.fromLink ? { fromLink: sharedSummary(shared) } : {}),
    };
    this.changed();
  }

  private async saveSharedText(early: boolean) {
    const engine = this.engine();
    if (!engine) return;
    const now = peekShare();
    if (!now && !keptShares().length) return;
    if (now && !now.id) restash(Object.assign(now, { id: await newId() }));
    const inbox = await inboxFor(engine, this.local(), await engine.storage.listRecords());
    if (inbox.wait || (early && !inbox.id)) {
      if (!now) return;
      if (await changeKept((kept) => [...kept, now])) clearShare();
      return;
    }
    // The other tabs keep and save them too: one tab at a time.
    // One that can't be saved (too large) stays kept and holds up none of the others.
    const failed: unknown[] = [];
    await changeKept(async (kept) => {
      const left: StashedShare[] = [];
      for (const shared of kept) {
        if (this.tooLarge.has(shared.id)) left.push(shared);
        else
          await this.saveOne(engine, shared).catch((err: unknown) => {
            if (err instanceof RecordTooLargeError) this.tooLarge.add(shared.id);
            failed.push(err);
            left.push(shared);
          });
      }
      return left;
    });
    if (now && !this.tooLarge.has(now.id)) {
      await this.saveOne(engine, now).catch((err: unknown) => {
        if (err instanceof RecordTooLargeError) this.tooLarge.add(now.id);
        throw err;
      });
      clearShare();
    }
    if (failed.length) throw failed[0];
  }
}
