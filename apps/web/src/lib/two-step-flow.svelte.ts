import type { TwoStepSetup } from '@ensydo/kernel';
import { m } from './i18n';
import { ReauthRequiredError } from './api';
import { ReauthCancelled, withReauth } from './reauth.svelte';

/** What the flow asks of the server (lib/api.ts; the lab's is made up) */
export interface TwoStepApi {
  start(): Promise<TwoStepSetup>;
  confirm(code: string): Promise<{ codes: string[] } | 'wrong_code' | 'too_many_attempts'>;
  renew(): Promise<string[]>;
  /** Whether it's on */
  isOn(): Promise<boolean>;
}

/** `confirm`: "Confirm it's you", when the server asks for it; `type`: step 1 without a camera */
export type TwoStepView = 'confirm' | 'scan' | 'type' | 'code' | 'codes';

const STEP = { confirm: null, scan: 1, type: 1, code: 2, codes: 3 } as const;

/**
 * Setting up two-factor authentication, one thing per step (RIDkUjjh): scan or type the key, enter
 * the first code, save the backup codes; also new backup codes, which is only the last of them.
 * TwoStepDialog shows it. It opens once there is something to show: the key, or the question who
 * you are. Once there are codes only `finish` closes it: they can't be shown again.
 */
export class TwoStepFlow {
  open = $state(false);
  view = $state<TwoStepView>('scan');
  /** The way to this view: on, or back to an earlier one (where it slides in from) */
  forward = $state(true);
  setup = $state<TwoStepSetup | null>(null);
  codes = $state<string[]>([]);
  code = $state('');
  /** "I've saved my backup codes" */
  kept = $state(false);
  /** Done was pressed without it */
  untold = $state(false);
  /** New codes for an account that has it on: no steps before them */
  renewing = $state(false);
  busy = $state(false);
  /** In the dialog while it's open, else for the row that opened it */
  error = $state<string | null>(null);
  /** The question who you are, waiting for its answer */
  asking = $state(false);
  #answer: ((ok: boolean) => void) | null = null;
  /** The answer to a first code was lost: it may be on, with codes nobody saw */
  #unsure = false;

  readonly step = $derived(this.renewing ? null : STEP[this.view]);
  /** Not while the server turns it on (its answer has the codes), nor with codes to save */
  readonly closable = $derived((!this.busy || this.asking) && this.view !== 'codes');

  constructor(
    private readonly api: TwoStepApi,
    /** It's on now, may be, or has new codes */
    private readonly changed: () => void = () => {},
  ) {}

  /** Set up: a new key to scan */
  start() {
    this.#reset(false);
    return this.#run(async () => {
      this.setup = await this.api.start();
      this.#go('scan');
    });
  }

  /** New backup codes in place of the old ones */
  renew() {
    this.#reset(true);
    return this.#run(async () => {
      this.#show(await this.api.renew());
    });
  }

  /** To another view of the steps before the codes */
  go(view: 'scan' | 'type' | 'code', forward = true) {
    if (this.busy) return;
    this.error = null;
    this.code = '';
    this.#go(view, forward);
  }

  /** The first code from the app, which turns it on */
  async turnOn() {
    if (this.busy || this.code.length !== 6) return;
    let refused: string | null = null;
    const done = await this.#run(async () => {
      // The server refuses a second first code: new backup codes instead of the lost ones.
      if (this.#unsure && (await this.api.isOn())) return this.#show(await this.api.renew());
      this.#unsure = true;
      const answer = await this.api.confirm(this.code).catch((err: unknown) => {
        if (err instanceof ReauthRequiredError) this.#unsure = false;
        throw err;
      });
      this.#unsure = false;
      if (typeof answer !== 'string') return this.#show(answer.codes);
      refused = answer === 'wrong_code' ? m.two_step_wrong_code() : m.login_too_many();
    });
    if (done && !refused) return;
    // Back from the question who you are, when that came between.
    if (this.open && this.view === 'confirm') this.#go('code', false);
    if (refused) {
      this.error = refused;
      this.code = '';
    }
  }

  /** The answer to who you are */
  answer(ok: boolean) {
    const answer = this.#answer;
    this.#answer = null;
    this.asking = false;
    answer?.(ok);
  }

  /** Back, the button's and the phone's: a step back, or closed on the first. */
  back() {
    if (!this.closable) return;
    // Refused who you are after the code: `turnOn` goes back to it.
    if (this.asking && this.setup) this.answer(false);
    else if (this.view === 'type' || this.view === 'code') this.go('scan', false);
    else this.close();
  }

  /** The X, Escape */
  close() {
    if (!this.closable) return;
    this.open = false;
    this.error = null;
    this.answer(false);
    if (this.#unsure) this.changed();
  }

  /** Done: only once the codes are saved */
  finish() {
    if (this.kept) this.open = false;
    else this.untold = true;
  }

  /** The dialog has gone from the screen: the key and the codes don't stay in memory. */
  forget() {
    if (!this.open && !this.busy) this.#reset(false);
  }

  #go(view: TwoStepView, forward = true) {
    this.forward = forward;
    this.view = view;
    this.open = true;
  }

  #show(codes: string[]) {
    this.#unsure = false;
    this.setup = null;
    this.codes = codes;
    this.kept = this.untold = false;
    this.#go('codes');
    this.changed();
  }

  #reset(renewing: boolean) {
    this.renewing = renewing;
    this.#unsure = false;
    this.setup = null;
    this.codes = [];
    this.code = '';
  }

  #ask = () => {
    this.#go('confirm');
    this.asking = true;
    return new Promise<boolean>((resolve) => (this.#answer = resolve));
  };

  /** Runs a change that needs a fresh sign-in; false when it failed or was cancelled. */
  async #run(change: () => Promise<void>): Promise<boolean> {
    this.busy = true;
    this.error = null;
    try {
      await withReauth(change, this.#ask);
      return true;
    } catch (err) {
      this.error = err instanceof ReauthCancelled ? m.reauth_cancelled() : m.settings_offline();
      // Nothing to go back to: the row says why.
      if (this.view === 'confirm' && !this.setup) this.open = false;
      return false;
    } finally {
      this.busy = false;
    }
  }
}
