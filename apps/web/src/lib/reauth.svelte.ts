import { checkRecentAuth, ReauthRequiredError } from './api';

/**
 * Adding a sign-in method (a passkey, an API key, an agent), replacing the key blob and an
 * admin's changes to accounts need a sign-in within the last 10 minutes (docs/decisions.md, "Re-authentication"). When the server says so (ReauthRequiredError), ReauthDialog
 * asks for the password or a passkey, and the change runs again.
 */
class Reauth {
  /** The dialog is open: it calls `done` with whether the user proved who they are. */
  asking = $state(false);
  private waiting: ((ok: boolean) => void)[] = [];

  /** Opens the dialog; true once the session counts as freshly signed in. */
  ask(): Promise<boolean> {
    this.asking = true;
    return new Promise((resolve) => this.waiting.push(resolve));
  }

  done(ok: boolean) {
    this.asking = false;
    for (const resolve of this.waiting.splice(0)) resolve(ok);
  }
}

export const reauth = new Reauth();

/** The user closed the dialog instead of signing in again. */
export class ReauthCancelled extends Error {
  override name = 'ReauthCancelled';
}

/**
 * Runs `run`; asked to sign in again first, asks the user and runs it once more. `ask`: a dialog
 * that's open already asks in its own place (ReauthForm in it) instead of ReauthDialog over it.
 */
export async function withReauth<T>(
  run: () => Promise<T>,
  ask: () => Promise<boolean> = () => reauth.ask(),
): Promise<T> {
  try {
    return await run();
  } catch (err) {
    if (!(err instanceof ReauthRequiredError)) throw err;
  }
  if (!(await ask())) throw new ReauthCancelled();
  return run();
}

/**
 * Asks before a change starts, when the session needs it: for changes that show or ask something
 * first (a new recovery key, a key's name), so that the re-check comes before anything is shown
 * or typed. False: the user closed the dialog. Other errors (offline) let the change start, which
 * then asks or fails itself.
 */
export async function confirmedFirst(): Promise<boolean> {
  try {
    await withReauth(checkRecentAuth);
  } catch (err) {
    if (err instanceof ReauthCancelled) return false;
  }
  return true;
}
