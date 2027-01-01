<script lang="ts">
  import { clearSignupRef } from '#lib/signup-ref.js';
  import { Separator } from '#lib/components/ui/separator/index.js';
  import { resolve } from '$app/paths';
  import { androidApp, appLink, type AndroidApp } from '#lib/android-app.js';
  import { appJoinIntent, sameServer } from '#lib/join-link.js';
  import { tick, untrack } from 'svelte';
  import type { AuthMethods, InvitationPreview, LoginKeys, LoginParams } from '@ensydo/kernel';
  import { getLocale, m } from '#lib/i18n.js';
  import { feedback } from '#lib/feedback.svelte.js';
  import { screenEntry } from '#lib/back.svelte.js';
  import { Input } from '#lib/components/ui/input/index.js';
  import {
    forgotPassword,
    getAuthMethods,
    knownAuthMethods,
    passwordLogin,
    previewInvitation,
    twoStepLogin,
    requestSignupCode,
    type PasswordError,
  } from '#lib/api.js';
  import { app } from '#lib/app.svelte.js';
  import { signupStartsTrial, syncFlow, trialOnSignup } from '#lib/sync-flow.svelte.js';
  import { billing } from '#lib/billing.svelte.js';
  import PrivacyDialog from './PrivacyDialog.svelte';
  import PasswordInput from './PasswordInput.svelte';
  import ResetPassword from './ResetPassword.svelte';
  import AuthFrame, { comingFrom } from './auth/AuthFrame.svelte';
  import AuthButton from './auth/AuthButton.svelte';
  import AuthField from './auth/AuthField.svelte';
  import CodeInput from './auth/CodeInput.svelte';
  import AuthSwitch from './auth/AuthSwitch.svelte';
  import EncryptedNote from './auth/EncryptedNote.svelte';
  import ErrorLine from './auth/ErrorLine.svelte';
  import KeyWarning from './auth/KeyWarning.svelte';
  import MoreWays, { type Way } from './auth/MoreWays.svelte';
  import Note from './auth/Note.svelte';
  import QuietLink from './auth/QuietLink.svelte';
  import StateIcon from './auth/StateIcon.svelte';
  import { FIELD } from './auth/look.js';
  import FingerprintPattern from '@lucide/svelte/icons/fingerprint-pattern';
  import Globe from '@lucide/svelte/icons/globe';
  import Link2Off from '@lucide/svelte/icons/link-2-off';
  import Mail from '@lucide/svelte/icons/mail';
  import Server from '@lucide/svelte/icons/server';
  import Smartphone from '@lucide/svelte/icons/smartphone';
  import {
    cancelPasskeyRequest,
    passkeyAutofill,
    passkeyImmediate,
    type PasskeyMode,
    passkeysAvailable,
    PasskeyCancelled,
    PasskeyFailed,
    signInWithPasskey,
  } from '#lib/passkeys.js';
  import {
    DEFAULT_SERVER,
    isBundled,
    isExtension,
    serverUrl,
    setServerUrl,
  } from '#lib/native/platform.js';
  import { saveToken } from '#lib/native/vault.js';
  import { offerToSave } from '#lib/password-manager.js';

  /** How long Start syncing's form waits for what the server offers, at most */
  const HOLD_MOVE_MS = 1000;

  // The app asks which server to use; the web app is served by it.
  let server = $state(serverUrl() || DEFAULT_SERVER);
  /**
   * Only self-hosters pick another server: while it's the default, the field waits behind a
   * quiet link at the bottom.
   */
  let showServer = $state(
    !DEFAULT_SERVER || (!!serverUrl() && !sameServer(serverUrl(), DEFAULT_SERVER)),
  );
  let serverInput = $state<HTMLInputElement | null>(null);
  /**
   * Typing the server's address: at once where there's none yet, else after Change (on the
   * server's line) or Another server (More ways).
   */
  let editingServer = $state(!(serverUrl() || DEFAULT_SERVER));

  function revealServer() {
    showServer = true;
    editingServer = true;
    void tick().then(() => serverInput?.focus());
  }
  let busy = $state(false);
  let privacyOpen = $state(false);
  // A reset link from an email opens straight into setting the new password, an invitation link
  // into creating the account (in the app too: lib/join-link.ts).
  // Start syncing begins with a new account: that's what most people moving their tasks need.
  let mode = $state<'login' | 'signup' | 'forgot' | 'reset' | 'join'>(
    app.resetLink ? 'reset' : app.joinToken ? 'join' : app.moving ? 'signup' : 'login',
  );
  // The app opened with an invitation while this screen was up (app.openedJoin): its server, too.
  $effect(() => {
    if (!isBundled || !app.joinToken) return;
    untrack(() => {
      if (mode === 'join' || mode === 'reset') return;
      server = serverUrl() || server;
      showServer = !!DEFAULT_SERVER && !sameServer(server, DEFAULT_SERVER);
      invitation = undefined;
      email = '';
      mode = 'join';
    });
  });
  // Back after a logout: the last account's email, so only the password is left to type.
  let email = $state(app.resetLink?.email ?? (app.joinToken ? '' : (app.lastEmail ?? '')));
  /** "Forgot password?" on a server without mail: says the admin resets it instead. */
  let askAdmin = $state(false);
  /** The invitation: who sent it (undefined while asking, null when the link no longer works) */
  let invitation = $state<InvitationPreview | null | undefined>(undefined);
  /**
   * Where this server's Android app comes from (Play or its APK page): the invitation says where
   * to get it after signing up.
   */
  let android = $state<AndroidApp>(null);
  const androidOffered = $derived(android !== null);
  /** In an Android browser, the invitation goes to the app to sign up there (lib/join-link.ts). */
  const onAndroid = !isBundled && /Android/i.test(navigator.userAgent);
  $effect(() => {
    if (mode === 'join') void androidApp().then((kind) => (android = kind));
  });
  /** "Continue in the browser" was chosen over "Get the app" (Play's join page, vRcXnnYn) */
  let inBrowser = $state(false);
  /** The Android browser's join page, until it's known whether the app is on Play */
  let androidAsked = $state(false);
  /** Play's join page (JoinPlayChoice), loaded only where it shows; null offline: the form then */
  let PlayChoice = $state<typeof import('./JoinPlayChoice.svelte').default | null>(null);
  const choosing = $derived(
    mode === 'join' && onAndroid && !!app.joinToken && !inBrowser && invitation !== null,
  );
  $effect(() => {
    if (!choosing) return;
    void androidApp()
      .then(async (kind) => {
        if (kind === 'play') PlayChoice = (await import('./JoinPlayChoice.svelte')).default;
      })
      .catch(() => {})
      .finally(() => (androidAsked = true));
  });
  /**
   * On Android with the app on Google Play, the invitation first asks how to go on: "Get the app"
   * (Play carries the invitation into the app it installs, lib/play-invite.ts) or the form here.
   */
  const playChoice = $derived(choosing && android === 'play' && PlayChoice !== null);
  /** A moment with no form while that's asked, so it doesn't flash before the two buttons */
  const holdForm = $derived(choosing && !androidAsked);
  $effect(() => {
    const token = app.joinToken;
    if (mode !== 'join' || !token) return;
    let stale = false;
    void previewInvitation(token)
      .then((got) => {
        if (stale) return;
        invitation = got;
        if (got && !email) email = got.email;
      })
      // Offline: the form stays, and the server decides when it's sent.
      .catch(() => {});
    return () => {
      stale = true;
    };
  });
  /** The reset link was sent to this address. */
  let sentTo = $state<string | null>(null);
  /**
   * Seconds until the link can be sent again (it may be in spam, or mistyped): a minute after
   * sending.
   */
  let resendIn = $state(0);
  $effect(() => {
    if (!sentTo) return;
    const until = Date.now() + 60_000;
    resendIn = 60;
    const timer = setInterval(() => {
      resendIn = Math.max(0, Math.ceil((until - Date.now()) / 1000));
      if (!resendIn) clearInterval(timer);
    }, 1000);
    return () => clearInterval(timer);
  });
  const resendClock = $derived(
    `${Math.floor(resendIn / 60)}:${String(resendIn % 60).padStart(2, '0')}`,
  );
  let password = $state('');

  /**
   * What the server offers; unknown while loading (or when it can't be reached). Known at once
   * when the screen before (the start screen, Start syncing) asked, so this screen is whole in its
   * first frame.
   */
  const askedAt = origin();
  const known = askedAt === null ? undefined : knownAuthMethods(askedAt);
  let methods = $state<AuthMethods | null>(known?.methods ?? null);
  /** Still asking the server: until it answers, `offers` is only the fallback. */
  let methodsLoading = $state(!known);
  /** If the server can't tell, offer the login and let the server say no. */
  const fallback: AuthMethods = { password: true, signup: false };
  const offers = $derived(methods ?? fallback);
  /**
   * Start syncing's move, opened again (a reload) while the server hasn't said yet whether it takes
   * new accounts: Log in and Create your account differ in height, and one turning into the other
   * moved "Keep using this device only" away under the pointer (KVPLU2of). So no form for a moment;
   * most answers come within it.
   */
  let holdMove = $state(app.moving && askedAt !== null && !known);
  /**
   * No answer in that moment, or the question failed: the sign-up form, and it stays whatever the
   * answer turns out to be (someone may be typing in it, or have their code). Log in is its other
   * tab, and a server that takes no new accounts says so when it's sent. (From the start when the
   * screen before asked and that failed.)
   */
  let keepSignup = $state(app.moving && known?.methods === null);
  $effect(() => {
    const timer = setTimeout(() => {
      if (holdMove) keepSignup = true;
      holdMove = false;
    }, HOLD_MOVE_MS);
    return () => clearTimeout(timer);
  });
  const takesSignup = $derived(offers.signup || keepSignup);

  const hostOf = (at: string | null) => (at ? new URL(at).hostname : null);
  /** The server the invitation is for, as the join line names it. */
  const joinHost = $derived(isBundled ? (hostOf(origin()) ?? '') : location.host);

  /** The server's origin from what's typed in the app, or null if it isn't an address. */
  function origin(): string | null {
    if (!isBundled) return '';
    try {
      return new URL(/^https?:\/\//.test(server) ? server : `https://${server}`).origin;
    } catch {
      return null;
    }
  }

  // The trial's line on the sign-up form needs what the server offers.
  $effect(() => {
    void billing.load();
  });
  // Ask the server which logins it offers (again when another server is typed in the app).
  $effect(() => {
    const at = origin();
    if (at === null) return;
    let stale = false;
    // (Already known: nothing changes on the screen while it's asked again.)
    if (!knownAuthMethods(at)) methodsLoading = true;
    const ask = () =>
      void getAuthMethods(at)
        .then((got) => {
          if (stale) return;
          methods = got;
          // Another server typed in the app: what it says counts.
          if (at !== askedAt) keepSignup = false;
        })
        .catch(() => {
          // (Asked again a while after the screen before did: what that one heard still holds.)
          if (stale) return;
          // (A move whose question failed is as one without an answer: sign-up stays possible.)
          if (holdMove && at === askedAt) keepSignup = true;
          methods = at === askedAt ? (known?.methods ?? null) : null;
        })
        .finally(() => {
          if (!stale) methodsLoading = holdMove = false;
        });
    // (The web asks at once: the start screen's answer is kept, so Log in is whole in its first
    // frame. The app waits a moment, a server address being typed.)
    const timer = isBundled ? setTimeout(ask, 400) : (ask(), 0);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  });
  // A server that takes no new accounts: Start syncing logs in instead.
  $effect(() => {
    if (!methodsLoading && !takesSignup && mode === 'signup') untrack(() => (mode = 'login'));
  });
  /** Signing up, if the server allows it (or with an invitation). */
  const signingUp = $derived(
    (mode === 'signup' && takesSignup) || (mode === 'join' && invitation !== null),
  );
  /** Joining with an address other than the one the invitation came to (the setup link has none) */
  const ownAddress = $derived(
    mode === 'join' &&
      !!invitation?.email &&
      email.trim().toLowerCase() !== invitation.email.trim().toLowerCase(),
  );
  /** The server asked for a code the join form didn't know it needed (the invitation unread, offline) */
  let askedCode = $state(false);
  /**
   * Open sign-up proves the address with a code before the account exists (nLGOWYoo): email and
   * password on one screen, then the code mailed to it, which creates the account (tszcu81w: one
   * screen fewer than email, code, password). Joining with an invitation uses the address it came
   * to, which needs none; another address typed there is proven like on open sign-up (yGBG4IC6).
   */
  const coded = $derived(signingUp && (mode !== 'join' || ownAddress || askedCode));
  /** The sync flow's step 2 (T0GEFYhj): the account, between Start syncing and the key */
  const flowStep = app.moving ? { step: 2, of: 3 } : null;
  /** The sync flow's step 2: back to its step 1, over local mode again. */
  function backToFlowStart() {
    syncFlow.start = true;
    void app.cancelMove();
  }
  let signupStep = $state<'email' | 'code'>('email');
  let signupCode = $state('');
  /** This server mails codes (else the account is made right after the email and password) */
  let codeNeeded = $state(true);
  /** Back to the email and password, both kept */
  function restartSignup() {
    signupStep = 'email';
    signupCode = '';
    app.message = null;
  }
  /** Asks for the code; false when that didn't work (app.message says why) */
  async function sendSignupCode(): Promise<boolean> {
    const sent = await requestSignupCode(
      email,
      mode === 'join' ? (app.joinToken ?? undefined) : undefined,
    );
    if (sent === 'sent' || sent === 'no_mail') {
      codeNeeded = sent === 'sent';
      signupCode = '';
      if (codeNeeded) signupStep = 'code';
      return true;
    }
    app.message = messages[sent]();
    return false;
  }
  async function submitSignupCode(e: SubmitEvent) {
    e.preventDefault();
    if (busy) return;
    busy = true;
    app.message = null;
    try {
      await signUp();
    } finally {
      busy = false;
    }
  }

  const messages: Record<PasswordError, () => string> = {
    invalid_credentials: m.login_invalid,
    email_taken: m.login_email_taken,
    too_many_attempts: m.login_too_many,
    signup_disabled: m.login_signup_disabled,
    password_login_disabled: m.login_password_disabled,
    invalid_token: m.login_reset_invalid,
    keys_changed: m.reset_keys_changed,
    invalid_invite: m.login_invalid_invite,
    blocked: m.login_blocked,
    code_required: m.email_code_expired,
    wrong_code: m.email_code_wrong,
    expired_code: m.email_code_expired,
    unreachable: m.login_unreachable,
    failed: m.login_failed,
  };

  async function submitPassword(e: SubmitEvent) {
    e.preventDefault();
    const at = origin();
    if (at === null) {
      app.message = m.login_bad_server();
      return;
    }
    busy = true;
    app.message = null;
    try {
      if (isBundled) setServerUrl(at);
      if (coded && signupStep === 'email') {
        // The code next, or (a server without mail) the account right away.
        if (!(await sendSignupCode()) || codeNeeded) return;
      }
      await signUp();
    } finally {
      busy = false;
    }
  }

  /** Logs in or creates the account with what's typed (and the code, when one was mailed) */
  async function signUp() {
    const invite = mode === 'join' ? (app.joinToken ?? undefined) : undefined;
    const result = await passwordLogin(
      signingUp ? 'signup' : 'login',
      email,
      password,
      invite,
      coded && codeNeeded ? signupCode : undefined,
    );
    if (typeof result === 'string') {
      if (result === 'code_required' && mode === 'join' && !askedCode) {
        askedCode = true;
        await sendSignupCode();
        return;
      }
      if (result === 'invalid_invite') invitation = null;
      else app.message = messages[result]();
      // A wrong or expired code: typed again. What only the first screen can fix goes back to
      // it; anything else (offline, too many tries) stays, the code still good.
      if (coded && /code/.test(result)) {
        signupStep = 'code';
        signupCode = '';
      } else if (
        coded &&
        ['email_taken', 'signup_disabled', 'password_login_disabled'].includes(result)
      )
        signupStep = 'email';
      return;
    }
    if (invite) app.keepJoinToken(null);
    // Told with the sign-up, or not needed after a login: a later sign-up here starts without it.
    clearSignupRef();
    if (result.twoStep) {
      // Two-step sign-in (nLGOWYoo): the code next; the keys wait for it.
      twoStep = {
        challenge: result.twoStep,
        keys: result.keys,
        moveWith: { password, params: result.params },
      };
      code = '';
      backupCode = false;
      password = '';
      return;
    }
    if (result.token) await saveToken(result.token);
    // The form said so: the trial starts once the account is in (not when moving: the flow does).
    if (signingUp && !app.moving && signupStartsTrial()) trialOnSignup();
    // Chromium's own password manager, asked directly: the form goes before it saw a page load.
    if (signingUp) void offerToSave(email, password);
    // A login (not a sign-up: those keys are new) on weaker parameters moves the account once
    // the app is unlocked, with this password.
    app.loggedIn(result.keys, signingUp ? undefined : { password, params: result.params });
    password = '';
    await app.boot();
  }

  /** The password was right and two-step sign-in is on: the code's step (nLGOWYoo) */
  let twoStep = $state<{
    challenge: string;
    keys: LoginKeys;
    /** What loggedIn moves weaker parameters on with, after the code */
    moveWith: { password: string; params: LoginParams };
  } | null>(null);
  let code = $state('');
  /** Typing one of the backup codes instead of the app's */
  let backupCode = $state(false);
  async function submitCode(e: SubmitEvent) {
    e.preventDefault();
    if (!twoStep || busy) return;
    busy = true;
    app.message = null;
    try {
      const result = await twoStepLogin(twoStep.challenge, code);
      if (typeof result === 'string') {
        if (result === 'expired') {
          twoStep = null;
          app.message = m.two_step_login_expired();
        } else
          app.message =
            result === 'wrong_code'
              ? backupCode
                ? m.two_step_login_wrong_backup()
                : m.two_step_login_wrong()
              : messages[result]();
        if (result === 'wrong_code' && !backupCode) code = '';
        return;
      }
      if (result.token) await saveToken(result.token);
      const { keys, moveWith } = twoStep;
      twoStep = null;
      app.loggedIn(keys, moveWith);
      await app.boot();
      if (result.backupLeft !== undefined)
        feedback.note(m.two_step_backup_left({ count: result.backupLeft }));
    } finally {
      busy = false;
    }
  }

  /**
   * "Forgot password?": the reset link where the server mails one, else who can reset it. Tapped
   * before the server said which (a slow first load), it waits for the answer: the fallback knows
   * no reset and said "ask the admin" on a server that mails links.
   */
  let forgotAsked = $state(false);
  function forgot() {
    if (methodsLoading) forgotAsked = true;
    else if (offers.reset) switchTo('forgot');
    else askAdmin = true;
  }
  $effect(() => {
    if (!forgotAsked || methodsLoading) return;
    untrack(() => {
      forgotAsked = false;
      forgot();
    });
  });

  /** Log in | Create account; in the sync flow Create account first */
  const tabs = $derived(
    (app.moving ? (['signup', 'login'] as const) : (['login', 'signup'] as const)).map((value) => ({
      value,
      label: value === 'signup' ? m.action_signup() : m.action_login(),
      testid: `tab-${value}`,
    })),
  );
  /** Tab switches: each draws the form anew (not the server's answer coming in, which isn't one) */
  let switched = $state(0);
  function switchTab(next: 'login' | 'signup') {
    const was = signingUp ? 'signup' : 'login';
    if (next === was) return;
    const order = tabs.map((t) => t.value as string);
    comingFrom(order.indexOf(next) < order.indexOf(was) ? 'start' : 'end');
    // The tab pressed is drawn anew with the screen: the keyboard stays on it.
    const onTab = document.activeElement?.getAttribute('role') === 'tab';
    mode = next;
    restartSignup();
    switched++;
    if (onTab)
      void tick().then(() =>
        document.querySelector<HTMLElement>(`[data-testid="tab-${next}"]`)?.focus(),
      );
  }

  function switchTo(next: typeof mode) {
    mode = next;
    restartSignup();
    sentTo = null;
    askAdmin = false;
    app.message = null;
  }

  // The sync flow's step 2 (YFhqmyzw): the browser's Back (Android's) does what the screen's
  // Back does, from the form back to step 1, once step 1 has left its own entry (it stays over
  // this screen until then). Not while an answer is awaited.
  screenEntry(
    () =>
      !flowStep || isExtension || syncFlow.start
        ? null
        : twoStep
          ? 'two-step'
          : coded && signupStep === 'code'
            ? 'code'
            : mode === 'forgot'
              ? 'forgot'
              : 'form',
    (on) => {
      if (busy) return false;
      if (on === 'two-step') {
        twoStep = null;
        app.message = null;
      } else if (on === 'code') restartSignup();
      else if (on === 'forgot') switchTo('login');
      else backToFlowStart();
    },
  );

  async function submitForgot(e: SubmitEvent) {
    e.preventDefault();
    const at = origin();
    if (at === null) {
      app.message = m.login_bad_server();
      return;
    }
    busy = true;
    app.message = null;
    try {
      if (isBundled) setServerUrl(at);
      const failed = await forgotPassword(email, getLocale() === 'de' ? 'de' : 'en');
      if (failed) app.message = messages[failed]();
      else sentTo = email;
    } finally {
      busy = false;
    }
  }

  /** Passkeys sign in here (the web app on an instance served over https). */
  const passkeyOn = $derived(
    !!methods?.passkeyRpId &&
      methods.passkeyRpId === (isBundled ? hostOf(origin()) : location.hostname) &&
      passkeysAvailable(),
  );

  /**
   * Signs in with a passkey (PasskeyMode). When the screen opens, `immediate` shows the passkey
   * sheet if this device has a passkey (nothing otherwise); then `autofill` offers the account's
   * passkeys when the email field is focused (conditional mediation, like GitHub) and waits for a
   * pick. The link asks in a dialog (`modal`), which cancels the waiting autofill request.
   */
  async function passkeyLogin(how: PasskeyMode) {
    const autofill = how !== 'modal';
    if (!autofill) {
      busy = true;
      app.message = null;
    }
    // The browser's autofill waits for a pick, so it's offered again; the app's sheet isn't.
    let again = how !== 'autofill' && !isBundled;
    try {
      if (isBundled) {
        const at = origin();
        if (at) setServerUrl(at);
      }
      const result = await signInWithPasskey(how);
      busy = true;
      if (result.token) await saveToken(result.token);
      app.passkeyLoggedIn(result);
      await app.boot();
    } catch (err) {
      // Cancelled: the dialog replaced the autofill, the screen went away, or (immediate) no
      // passkey here or the sheet was closed, or a request without a tap failed before a pick
      // (signInWithPasskey keeps those silent); the finally block falls back to the autofill.
      if (err instanceof PasskeyCancelled) return;
      again = !isBundled;
      const code = err instanceof PasskeyFailed ? err.code : 'failed';
      if (code === 'failed') console.warn('passkey sign-in:', err);
      app.message =
        code === 'unknown_passkey'
          ? m.passkeys_unknown()
          : code === 'none'
            ? m.passkeys_none_here()
            : code === 'too_many_attempts'
              ? m.login_too_many()
              : code === 'unreachable'
                ? m.login_unreachable()
                : m.login_failed();
    } finally {
      busy = false;
      // Offer the autofill again after the dialog or a failed pick.
      // Not on the forgot-password form: its email field would offer passkeys (a bug found in review).
      if (again && app.screen === 'login' && mode === 'login')
        setTimeout(() => void startAutofill());
    }
  }

  let autofillRunning = false;
  async function startAutofill() {
    if (autofillRunning || busy || !passkeyOn || !(await passkeyAutofill())) return;
    autofillRunning = true;
    try {
      await passkeyLogin(isBundled ? 'immediate' : 'autofill');
    } finally {
      autofillRunning = false;
    }
  }

  /** On opening: the passkey sheet if this device has a passkey, else the autofill. */
  async function startPasskeys() {
    if (!isBundled && passkeyOn && !busy && (await passkeyImmediate()))
      await passkeyLogin('immediate');
    else await startAutofill();
  }

  $effect(() => {
    if (!passkeyOn || mode !== 'login') return;
    // Once per opening: not again whenever `busy` (read inside) changes.
    untrack(() => void startPasskeys());
    return () => cancelPasskeyRequest();
  });

  /** Behind More ways: what's left after email and password, rarest last */
  const ways = $derived.by((): Way[] => {
    const list: Way[] = [];
    // Not before the server answered: More ways appearing once passkeys come in would jump
    // under the pointer. (Creating an account has none that depend on the answer.)
    if (methodsLoading && !signingUp) return list;
    if (!signingUp && mode === 'login' && passkeyOn)
      list.push({
        icon: FingerprintPattern,
        label: m.login_way_passkey_label(),
        alone: m.login_passkey(),
        desc: m.login_way_passkey(),
        onclick: () => void passkeyLogin('modal'),
        testid: 'passkey-login',
      });
    if (isBundled && !isExtension && mode === 'login')
      list.push({
        icon: Globe,
        label: m.login_way_browser_label(),
        alone: m.login_browser(),
        desc: m.login_way_browser(),
        onclick: () => void browserLogin(),
        testid: 'browser-login',
      });
    if (isBundled && !showServer && mode !== 'join')
      list.push({
        icon: Server,
        label: m.login_way_server(),
        alone: m.login_way_server(),
        desc: m.login_way_server_desc(),
        onclick: revealServer,
        testid: 'other-server',
      });
    return list;
  });

  /** Signs in with the browser's session (native/login.ts startHandoff). */
  async function browserLogin() {
    const at = origin();
    if (at === null) {
      app.message = m.login_bad_server();
      return;
    }
    busy = true;
    app.message = null;
    try {
      const { startHandoff } = await import('#lib/native/login.js');
      await startHandoff(at);
    } finally {
      busy = false;
    }
  }
</script>

{#snippet emailField()}
  <AuthField label={m.login_email()} for="email">
    <Input
      id="email"
      type="email"
      class={FIELD}
      data-testid={mode === 'join' ? 'join-email' : undefined}
      bind:value={email}
      autocapitalize="none"
      autocomplete={passkeyOn && mode === 'login' ? 'username webauthn' : 'username'}
      disabled={busy}
      required
    />
  </AuthField>
{/snippet}

{#snippet passwordField()}
  <AuthField
    label={m.login_password()}
    for="password"
    error={mode !== 'join' ? app.message : null}
    hint={signingUp ? m.login_password_hint() : askAdmin ? m.login_forgot_admin() : null}
    hintTestid={askAdmin ? 'login-ask-admin' : undefined}
  >
    {#snippet aside()}
      {#if !signingUp && !askAdmin}
        <!-- Always there: with mail the reset link, without it who can reset it. -->
        <QuietLink onclick={forgot} testid="login-forgot">{m.login_forgot()}</QuietLink>
      {/if}
    {/snippet}
    <PasswordInput
      id="password"
      class={FIELD}
      bind:value={password}
      autocomplete={signingUp ? 'new-password' : 'current-password'}
      minlength={signingUp ? 8 : undefined}
      aria-invalid={mode !== 'join' && app.message ? true : undefined}
      disabled={busy}
      required
    />
  </AuthField>
{/snippet}

{#snippet serverLine()}
  {#if isBundled && showServer}
    {#if editingServer}
      <AuthField label={m.login_server()} for="server">
        <Input
          id="server"
          class={FIELD}
          bind:ref={serverInput}
          bind:value={server}
          placeholder="https://ensydo.example.com"
          inputmode="url"
          autocapitalize="none"
          autocomplete="url"
          required
        />
      </AuthField>
    {:else}
      <div
        class="bg-muted rounded-control flex items-center gap-2 py-1 ps-3 pe-1 text-sm"
        data-testid="login-server"
      >
        <Server class="text-muted-foreground size-4 shrink-0" />
        <span class="min-w-0 flex-1 truncate">{hostOf(origin()) ?? server}</span>
        <QuietLink class="px-2" onclick={revealServer} testid="login-server-change"
          >{m.login_server_change()}</QuietLink
        >
      </div>
    {/if}
  {/if}
{/snippet}

{#snippet notes()}
  {#if app.loggedOut && mode === 'login'}
    <Note testid="logged-out">{m.login_logged_out()}</Note>
  {/if}
  {#if app.changeLost && mode === 'login'}
    <Note testid="change-lost">{m.change_not_saved()}</Note>
  {/if}
  {#if app.accountDeleted}
    <Note testid="account-deleted">{m.delete_account_done()}</Note>
  {/if}
{/snippet}

{#if twoStep}
  <AuthFrame
    title={m.two_step_login_title()}
    sub={backupCode ? m.two_step_login_backup_sub() : m.two_step_login_sub()}
    back={() => {
      twoStep = null;
      app.message = null;
    }}
    backTestid="two-step-back"
    onsubmit={submitCode}
  >
    {#snippet icon()}<StateIcon icon={Smartphone} />{/snippet}
    <AuthField
      label={backupCode ? m.two_step_login_backup_label() : m.two_step_login_label()}
      for="two-step-code"
      error={app.message}
    >
      {#if backupCode}
        <Input
          id="two-step-code"
          variant="code"
          class={FIELD}
          inputmode="text"
          autocomplete="off"
          autocapitalize="none"
          maxlength={12}
          placeholder="abcde-23456"
          bind:value={code}
          disabled={busy}
          required
          data-testid="two-step-code"
        />
      {:else}
        <CodeInput
          id="two-step-code"
          bind:value={code}
          disabled={busy}
          autofocus
          testid="two-step-code"
        />
      {/if}
    </AuthField>
    {#snippet actions()}
      <AuthButton type="submit" disabled={busy || (backupCode ? !code.trim() : code.length !== 6)}
        >{m.action_login()}</AuthButton
      >
    {/snippet}
    {#snippet footer()}
      <QuietLink
        disabled={busy}
        onclick={() => {
          backupCode = !backupCode;
          code = '';
          app.message = null;
        }}
        testid="two-step-switch"
        >{backupCode ? m.two_step_login_use_app() : m.two_step_login_use_backup()}</QuietLink
      >
    {/snippet}
  </AuthFrame>
{:else if coded && signupStep === 'code'}
  <AuthFrame
    progress={flowStep}
    title={m.signup_code_title()}
    sub={m.signup_code_sub({ email })}
    back={restartSignup}
    backTestid="signup-code-back"
    onsubmit={submitSignupCode}
  >
    {#snippet icon()}<StateIcon icon={Mail} />{/snippet}
    <AuthField label={m.email_code_label()} for="signup-code" error={app.message}>
      <CodeInput
        id="signup-code"
        autofocus
        bind:value={signupCode}
        disabled={busy}
        testid="signup-code"
      />
    </AuthField>
    {#snippet actions()}
      <AuthButton type="submit" disabled={busy || signupCode.length !== 6}
        >{m.action_signup()}</AuthButton
      >
    {/snippet}
    {#snippet footer()}
      <span class="text-xs">
        {m.signup_code_none()}
        <QuietLink
          class="text-xs"
          disabled={busy}
          onclick={async () => {
            busy = true;
            app.message = null;
            if (await sendSignupCode()) feedback.note(m.email_code_resent({ email }));
            busy = false;
          }}
          testid="signup-code-again">{m.email_code_again()}</QuietLink
        >
      </span>
    {/snippet}
  </AuthFrame>
{:else if mode === 'reset' && app.resetLink}
  <ResetPassword
    link={app.resetLink}
    {passkeyOn}
    {messages}
    onInvalid={(message) => {
      app.resetLink = null;
      switchTo('forgot');
      app.message = message;
    }}
  />
{:else if mode === 'forgot' && sentTo}
  <AuthFrame title={m.login_sent_title()} sub={m.login_forgot_sent({ email: sentTo })}>
    {#snippet icon()}<StateIcon icon={Mail} />{/snippet}
    <ErrorLine message={app.message} />
    {#snippet actions()}
      <AuthButton variant="outline" onclick={() => switchTo('login')}
        >{m.login_back_to_login()}</AuthButton
      >
    {/snippet}
    {#snippet footer()}
      <span class="text-xs" data-testid="forgot-resend">
        {#if resendIn}
          {m.login_forgot_wait({ time: resendClock })}
        {:else}
          {m.login_forgot_none()}
          <QuietLink class="text-xs" disabled={busy} onclick={() => (sentTo = null)}
            >{m.login_forgot_again()}</QuietLink
          >
        {/if}
      </span>
    {/snippet}
  </AuthFrame>
{:else if mode === 'forgot'}
  <AuthFrame
    title={m.login_forgot_title()}
    sub={m.login_forgot_text()}
    back={() => switchTo('login')}
    backTestid="forgot-back"
    onsubmit={submitForgot}
  >
    <KeyWarning title={m.login_forgot_warning_title()} testid="forgot-warning">
      <p>{m.login_forgot_warning()}</p>
    </KeyWarning>
    <AuthField label={m.login_email()} for="email" error={app.message}>
      <Input
        id="email"
        type="email"
        class={FIELD}
        bind:value={email}
        autocapitalize="none"
        autocomplete="username"
        disabled={busy}
        required
      />
    </AuthField>
    {#snippet actions()}
      <AuthButton type="submit" disabled={busy}>{m.login_forgot_send()}</AuthButton>
    {/snippet}
  </AuthFrame>
{:else if mode === 'join' && invitation === null}
  <AuthFrame title={m.join_expired_title()} sub={m.join_invalid()}>
    {#snippet icon()}<StateIcon icon={Link2Off} tone="muted" />{/snippet}
    {#snippet actions()}
      <AuthButton
        onclick={() => {
          app.keepJoinToken(null);
          void app.getStarted();
        }}
        data-testid="join-invalid-start">{m.join_expired_start()}</AuthButton
      >
      <AuthButton
        variant="outline"
        onclick={() => {
          app.keepJoinToken(null);
          switchTo('login');
        }}
        data-testid="join-invalid-login">{m.action_login()}</AuthButton
      >
    {/snippet}
  </AuthFrame>
{:else if playChoice && PlayChoice && app.joinToken}
  <PlayChoice
    title={invitation?.from ? m.join_title({ from: invitation.from }) : m.join_title_anon()}
    sub={m.join_sub({ host: joinHost })}
    token={app.joinToken}
    onbrowser={() => (inBrowser = true)}
    onlogin={() => switchTo('login')}
  />
{:else if holdForm}
  <AuthFrame
    title={invitation?.from ? m.join_title({ from: invitation.from }) : m.join_title_anon()}
    sub={m.join_sub({ host: joinHost })}
  />
{:else if mode === 'join'}
  <AuthFrame
    title={invitation?.from ? m.join_title({ from: invitation.from }) : m.join_title_anon()}
    sub={m.join_sub({ host: joinHost })}
    back={app.moving ? () => void app.cancelMove() : null}
    backTestid="without-account"
    onsubmit={submitPassword}
  >
    <ErrorLine message={app.message} />
    {#if android === 'apk' && onAndroid && app.joinToken}
      <!-- Signing up in the app: one account, signed in once (else here, then again there). -->
      <div class="bg-muted rounded-control flex flex-col gap-2 p-3 text-sm">
        <p class="text-muted-foreground" data-testid="join-in-app-text">{m.join_in_app_text()}</p>
        <AuthButton href={appJoinIntent(location.origin, app.joinToken)} data-testid="join-in-app">
          <Smartphone />{m.join_in_app()}
        </AuthButton>
      </div>
    {/if}
    <!-- Filled in with the address the invitation came to; any other works too (yGBG4IC6). -->
    {@render emailField()}
    {@render passwordField()}
    {#if androidOffered && !isBundled && !onAndroid && !/iPhone|iPad|iPod/.test(navigator.userAgent)}
      <p class="text-muted-foreground text-sm" data-testid="join-android">
        {m.join_android()}
        <!-- eslint-disable svelte/no-navigation-without-resolve -- Play's listing or a route -->
        <a
          class="text-foreground underline underline-offset-2"
          href={android === 'play' ? appLink('play') : resolve('/android')}
          target="_blank"
          rel="noopener">{m.join_android_link()}</a
        >.
        <!-- eslint-enable svelte/no-navigation-without-resolve -->
      </p>
    {/if}
    {#snippet actions()}
      <AuthButton type="submit" disabled={busy}
        >{coded ? m.signup_continue() : m.action_signup()}</AuthButton
      >
      <MoreWays label={m.signup_more_ways()} {ways} disabled={busy} />
      <EncryptedNote onprivacy={() => (privacyOpen = true)} />
    {/snippet}
    {#snippet footer()}
      <QuietLink onclick={() => switchTo('login')} testid="join-have-account"
        >{m.join_have_account()}</QuietLink
      >
      <!-- Opened in local mode (app.joinLocal): its tasks stay on this device instead. -->
      {#if app.moving}
        <QuietLink disabled={busy} onclick={() => void app.cancelMove()} testid="move-cancel"
          >{m.move_back()}</QuietLink
        >
      {/if}
    {/snippet}
  </AuthFrame>
{:else if holdMove && mode === 'signup'}
  <p class="sr-only">{m.loading()}</p>
{:else}
  <!-- Log in | Create account: the other one comes in as the next screen would (rAfrtr8h), the card
    changing height to it -->
  {#key switched}
    <AuthFrame
      progress={flowStep}
      title={signingUp ? m.login_title_signup() : m.login_title()}
      back={isExtension ? null : app.moving ? backToFlowStart : () => app.toStart()}
      backTestid="without-account"
      onsubmit={submitPassword}
    >
      {@render notes()}
      {@render serverLine()}
      {#if takesSignup}
        <!-- An open server: both on one screen. Start syncing creates an account first. -->
        <AuthSwitch
          bind:value={() => (signingUp ? 'signup' : 'login'), switchTab}
          disabled={busy}
          options={tabs}
        />
      {/if}
      {#if isExtension && mode === 'login'}
        <!-- The extension: very likely signed in on the web in this same browser, so first. -->
        <div class="flex flex-col gap-1.5">
          <AuthButton
            disabled={busy}
            onclick={() => void browserLogin()}
            data-testid="browser-login"
          >
            <Globe />{m.login_browser()}
          </AuthButton>
          <p class="text-muted-foreground text-center text-xs">
            {isExtension ? m.login_browser_hint_extension() : m.login_browser_hint()}
          </p>
        </div>
        <div class="text-muted-foreground flex items-center gap-3 text-xs">
          <Separator decorative class="flex-1" />{m.login_or()}<Separator
            decorative
            class="flex-1"
          />
        </div>
      {/if}
      {@render emailField()}
      {@render passwordField()}
      {#snippet actions()}
        <AuthButton type="submit" disabled={busy} data-testid="login-submit">
          {coded && signupStep === 'email'
            ? m.signup_continue()
            : signingUp
              ? m.action_signup()
              : m.action_login()}
        </AuthButton>
        {#if signingUp}
          <MoreWays label={m.signup_more_ways()} {ways} disabled={busy} />
          {#if !app.moving && signupStartsTrial()}<p
              class="text-muted-foreground text-center text-xs text-balance"
              data-testid="signup-trial-note"
            >
              {m.signup_trial_note({ days: billing.offer?.trialDays ?? 0 })}
            </p>{/if}
          <EncryptedNote onprivacy={() => (privacyOpen = true)} />
        {:else}
          <MoreWays label={m.login_more_ways()} {ways} disabled={busy} />
        {/if}
      {/snippet}
      {#snippet footer()}
        {#if app.moving}
          <QuietLink disabled={busy} onclick={() => void app.cancelMove()} testid="move-cancel"
            >{m.move_back()}</QuietLink
          >
        {:else if !signingUp}
          {#if offers.inviteOnly && !offers.signup}
            <span class="text-xs" data-testid="login-invite-only">{m.login_invite_only()}</span>
          {/if}
          <QuietLink onclick={() => (privacyOpen = true)} testid="login-privacy"
            >{m.privacy()}</QuietLink
          >
        {/if}
      {/snippet}
    </AuthFrame>
  {/key}
{/if}

<PrivacyDialog bind:open={privacyOpen} server={origin() ?? ''} />
