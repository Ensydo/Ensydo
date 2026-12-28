import {
  createItem,
  createList,
  findReminder,
  NUDGE_ITEM,
  isEventReminder,
  META_EVENT_REMINDERS,
  readEventReminders,
  orderAtEnd,
  orderBetween,
  storedOldReminderKey,
  storedReminderKey,
  type LocalRecord,
  type SyncEngine,
} from '@ensydo/kernel';
import { clearShare, peekShare, sharedSummary, sharedTask } from '../share';
import { inboxIdOf, hotListFromStorage } from '../tasks';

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
   * creation. Prefer calling it after a sync, so a new device doesn't create a second Inbox.
   */
  inboxId(): Promise<string> {
    this.inboxPromise ??= (async () => {
      const engine = this.engine()!;
      // The lists' records: every record was read here when the workspace had none (boJce3yp).
      const existing = inboxIdOf(await engine.storage.listRecords(), await engine.spaces());
      if (existing) return existing;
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
   * `early`: only into an Inbox this device has already, else it waits (a first sync cut short may
   * not have brought the Inbox yet, and a new one would be a second).
   */
  async saveShared(early = false) {
    const engine = this.engine();
    const here = async (e: SyncEngine) =>
      inboxIdOf(await e.storage.listRecords(), await e.spaces()) !== null;
    if (early && (!engine || !(await here(engine)))) return;
    await this.saveSharedText();
  }

  async newInboxTask(engine: SyncEngine, values: { title: string; body: string }) {
    const listId = await this.inboxId();
    const inList = await hotListFromStorage(engine.storage, listId);
    const taskId = await createItem(engine, listId, {
      ...values,
      order: inList ? orderAtEnd(inList) : orderBetween(null, null),
    });
    return { listId, taskId };
  }

  private async saveSharedText() {
    const engine = this.engine();
    const shared = peekShare();
    if (!shared || !engine) return;
    clearShare();
    // Open, with the caret at its title's end: shared, it's often to be put in other words.
    this.focus = {
      ...(await this.newInboxTask(engine, sharedTask(shared))),
      title: true,
      ...(shared.fromLink ? { fromLink: sharedSummary(shared) } : {}),
    };
    this.changed();
  }
}
