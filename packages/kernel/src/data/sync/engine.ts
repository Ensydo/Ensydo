import { MAX_PAYLOAD_BYTES } from '../protocol';

export class RecordTooLargeError extends Error {
  constructor(readonly bytes: number) {
    super(
      `Too large to save (${Math.ceil(bytes / 1024)} KB, the limit is ${MAX_PAYLOAD_BYTES / 1024} KB)`,
    );
    this.name = 'RecordTooLargeError';
  }
}

/** Syncing needs the master key, which a locked engine doesn't have yet (see unlock). */
export class LockedError extends Error {
  constructor() {
    super('Locked');
    this.name = 'LockedError';
  }
}

/**
 * The local data is from a newer version of the app (a newer payload schema): this one can't read
 * it and leaves it as it is. Update the app.
 */
export class NewerDataError extends Error {
  constructor(readonly schema: number) {
    super(
      `The data on this device is from a newer version of the app (schema ${schema}): update the app to open it.`,
    );
    this.name = 'NewerDataError';
  }
}
/** A change in a list this user may only look at (a viewer, TZUZD20X): nothing was written. */
export class LookOnlyError extends Error {
  constructor() {
    super('This list can only be looked at');
    this.name = 'LookOnlyError';
  }
}
/** Records kept from a purge (Rescued, a JSON array; the web app's Drafts read it as it changes) */
export const META_RESCUED = 'rescued';
/** What to tell about lists the user may only look at now (LookOnly[] as JSON) */
export const META_LOOK_ONLY = 'lookOnly';
/**
 * The fingerprint of the reminder schedule last uploaded (the web app's uploadReminders): cleared
 * by `restart`, as the restored server has the dump's schedule again.
 */
export const META_REMINDERS_UPLOADED = 'remindersUploaded';
