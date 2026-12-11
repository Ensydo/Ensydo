/**
 * How often T (a new task) was pressed on this device: the "Add a task" rows show T beside them
 * until it's been used 8 times (LSjxVR80, the user's number).
 */
const KEY = 'ensydo:add-key-uses';
const LEARNED = 8;

function read(): number {
  try {
    return Number(localStorage.getItem(KEY)) || 0;
  } catch {
    return 0;
  }
}

class AddKey {
  #uses = $state(typeof localStorage === 'undefined' ? 0 : read());

  /** Whether the adds still show the key */
  get hint(): boolean {
    return this.#uses < LEARNED;
  }

  /** T was pressed */
  used() {
    if (!this.hint) return;
    this.#uses++;
    try {
      localStorage.setItem(KEY, String(this.#uses));
    } catch {
      // No storage: it counts for this visit only.
    }
  }
}
export const addKey = new AddKey();
