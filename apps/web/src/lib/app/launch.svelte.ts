import {
  addAttachment,
  createItem,
  createList,
  findReminder,
  HttpError,
  NUDGE_ITEM,
  isEventReminder,
  META_EVENT_REMINDERS,
  readEventReminders,
  markReminderSeen,
  orderAtEnd,
  orderBetween,
  storedOldReminderKey,
  storedReminderKey,
  type LocalRecord,
  type SyncEngine,
} from '@ensydo/kernel';
import type { OpenRequest } from '../native/bridge';
import type { QuickDraft } from '../new-task';
import { feedback } from '../feedback.svelte';
import { fileErrorMessage } from '../attachments';
import {
  clearShare,
  peekShare,
  sharedFileSource,
  sharedFilesTask,
  sharedSummary,
  sharedTask,
  type SharedFiles,
} from '../share';
import { inboxIdOf, hotListFromStorage } from '../tasks';
import { startUpload } from '../uploads.svelte';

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
 * notification was tapped), a view or a new task's draft (the Android app's widget and quick
 * add), save content shared from another app.
 * Requests that arrive before the data is ready wait.
 */
export class Launch {
  /** A task to show, e.g. one just created from shared content (`title`: its title to edit). */
  focus = $state<Focus | null>(null);
  /** A task to show once it's in local storage (the notification may open the app first). */
  pendingFocus: string | null = null;
  /** A reminder email's link: its token and fire time, shown as its task once that's here. */
  pendingReminder: { token: string; at: number } | null = null;
  /** A view to show (the widget's header, the overdue nudge tapped: Today) */
  view = $state<string | null>(null);
  /** A section of Settings to open (the quick-add notification's question: notifications) */
  settings = $state<string | null>(null);
  /** A new task to write at the top of the Inbox, in place */
  addToInbox = $state(false);
  /** A new task to go on writing in the quick-add sheet */
  draft = $state<QuickDraft | null>(null);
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
   * What the Android app's native parts asked to show (a reminder or a widget row tapped, the
   * widget's header, a launcher shortcut, quick add's "Open in the app").
   */
  openNative(req: OpenRequest) {
    if ('task' in req) {
      void this.focusTask(req.task);
      // Its reminder (if that's what was tapped) is seen, up to when it was due, not up to this
      // device's clock (8O5Exzuz): other devices drop theirs.
      const engine = this.engine();
      if (engine && req.reminderAt)
        void markReminderSeen(engine, req.task, req.reminderAt).then(
          () => this.changed(),
          () => {},
        );
    } else if ('view' in req) this.view = req.view;
    else if ('settings' in req) this.settings = req.settings;
    else if ('add' in req) this.addToInbox = true;
    else
      this.draft = {
        title: req.draft,
        start: req.start
          ? { date: req.start.slice(0, 10), time: req.start.slice(11, 16) || null }
          : null,
        listId: req.list ?? null,
        priority: req.priority ?? 0,
      };
  }

  /**
   * The Inbox's list ID; creates the Inbox if there is none. Concurrent calls share one
   * creation. Prefer calling it after a sync, so a new device doesn't create a second Inbox.
   */
  inboxId(): Promise<string> {
    this.inboxPromise ??= (async () => {
      const engine = this.engine()!;
      // The lists' records: every record was read here when the workspace had none (boJce3yp).
      const existing = inboxIdOf(await engine.storage.listRecords());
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
   * Saves content shared from another app (Web Share Target, Android share sheet) as an Inbox task.
   * `early`: only into an Inbox this device has already, else it waits (a first sync cut short may
   * not have brought the Inbox yet, and a new one would be a second).
   */
  async saveShared(early = false) {
    const engine = this.engine();
    if (early && (!engine || !inboxIdOf(await engine.storage.listRecords()))) return;
    await this.saveSharedText();
    await this.saveSharedFiles();
  }

  private async newInboxTask(engine: SyncEngine, values: { title: string; body: string }) {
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

  /** One at a time: a share event during a start would attach the same files twice. */
  private savingFiles: Promise<void> | null = null;
  /** A share that came while files were being saved: the list again, once they are */
  private savingAgain: Promise<void> | null = null;

  /**
   * Files shared into the Android app: an Inbox task with them attached. Uploading needs a
   * connection; what isn't attached yet stays with the app and is attached on a later start, to
   * the same task. `shares`: the app's list as it came with its event (else asked for).
   */
  saveSharedFiles(shares?: SharedFiles[]): Promise<void> {
    if (this.savingFiles) {
      // Its list is the app's again then: what was attached meanwhile is gone from it.
      if (shares)
        this.savingAgain ??= this.savingFiles
          .catch(() => {})
          .then(() => {
            this.savingAgain = null;
            return this.saveSharedFiles();
          });
      return this.savingAgain ?? this.savingFiles;
    }
    this.savingFiles = this.attachSharedFiles(shares).finally(() => (this.savingFiles = null));
    return this.savingFiles;
  }

  private async attachSharedFiles(given?: SharedFiles[]) {
    const engine = this.engine();
    const source = sharedFileSource();
    if (!engine || !source) return;
    for (const share of given ?? (await source.pending())) {
      const task = share.taskId ? await engine.storage.get(share.taskId) : undefined;
      let target =
        task?.payload?.type === 'item' ? { listId: task.spaceId, taskId: task.id } : null;
      // Told to the app meanwhile (its calls wait their turn behind the others, seconds as the
      // app comes back: hb4sVXgG), before a file of it is done with.
      let told: Promise<void> = Promise.resolve();
      if (!target) {
        target = await this.newInboxTask(engine, sharedFilesTask(share));
        const taskId = target.taskId;
        told = source.setTask(share.id, taskId);
        this.changed();
      }
      // Open at once, the caret in its title (the files' names, to be written): the files show
      // up in it as they upload, a picture at once from its own bytes. Waiting for the upload
      // kept the old view in sight for seconds.
      this.focus = { ...target, title: true };
      const picked = Date.now();
      const coming = share.files.map((file) => startUpload(target.taskId, file.name));
      try {
        for (const [i, file] of share.files.entries()) {
          const upload = coming[i]!;
          try {
            const data = await source.read(file.path);
            // On screen before its encryption holds the page up (it held the picture back seconds
            // on the emulator, behind the start's own work).
            if (file.type.startsWith('image/'))
              await upload.show(new Blob([data as Uint8Array<ArrayBuffer>], { type: file.type }));
            // The task it goes into is known to the app before it's uploaded: a start after this
            // attaches the rest to it, not to a second task with this file again.
            await told;
            const id = await addAttachment(engine, target.taskId, {
              name: file.name,
              type: file.type,
              data,
              addedAt: new Date(picked + i).toISOString(),
              onProgress: upload.progress,
            });
            upload.done(id);
            this.changed();
          } catch (err) {
            feedback.warn({ key: 'shared-file', message: fileErrorMessage(err) });
            // Offline (or the server is away): kept for the next start. Refused: given up.
            if (!(err instanceof HttpError)) return;
          } finally {
            upload.done();
          }
          await source.done(share.id, file.path);
        }
      } finally {
        for (const c of coming) c.done();
      }
    }
  }
}
