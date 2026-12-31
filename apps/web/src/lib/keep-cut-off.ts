import type { SyncEngine } from '@ensydo/kernel';

/**
 * Whether the last import from Google Keep was cut off (qBqE1nsP): the app was closed while the
 * notes came in or their pictures were being kept here. Settings › Import says so, as choosing the
 * same file again brings the rest. Noted in the account's data on this device, so it goes with it.
 */
const KEY = 'keepImportOpen';
/** Held while it runs: another tab's isn't cut off. */
const LOCK = 'ensydo:import-keep';

type Engine = Pick<SyncEngine, 'storage'>;

/** An import begins. What it gives is called when it ends: `whole` when nothing stopped it. */
export async function keepBegins(engine: Engine): Promise<(whole: boolean) => Promise<void>> {
  let release = () => {};
  const over = new Promise<void>((r) => (release = r));
  const held = navigator.locks?.request(LOCK, { mode: 'shared' }, () => over);
  const letGo = async () => {
    release();
    await held;
  };
  try {
    await engine.storage.setMeta(KEY, '1');
  } catch (err) {
    await letGo();
    throw err;
  }
  return async (whole) => {
    await letGo();
    // (Another tab's still runs: that one says how it ended.)
    if (whole && !(await runs())) await engine.storage.setMeta(KEY, '');
  };
}

export async function keepWasCutOff(engine: Engine): Promise<boolean> {
  return !!(await engine.storage.getMeta(KEY)) && !(await runs());
}

/** One runs, in this tab or another */
async function runs(): Promise<boolean> {
  const now = await navigator.locks?.query();
  return !!now?.held?.some((l) => l.name === LOCK);
}
