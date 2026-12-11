<script lang="ts">
  import { onMount } from 'svelte';
  import { app } from '#lib/app.svelte.js';
  import DeviceList from '#lib/components/app/DeviceList.svelte';
  import LoginScreen from '#lib/components/app/LoginScreen.svelte';
  import Notices from '#lib/components/app/Notices.svelte';
  import PasskeyList from '#lib/components/app/PasskeyList.svelte';
  import SignInGroup from '#lib/components/app/settings/SignInGroup.svelte';
  import { SettingsGroup, SettingsPart } from '#lib/components/app/settings/index.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import { resetEmailConfirm, showEmailConfirm } from '#lib/email-confirm.js';
  import { feedback } from '#lib/feedback.svelte.js';
  import { m } from '#lib/i18n.js';
  import { ui } from '#lib/ui.svelte.js';

  /**
   * The account lab (nLGOWYoo): the new account screens, for review before anything goes
   * to main. The real components (Settings' email, two-step and devices groups, the login
   * screen's code step, the confirm banner) on a pretend server: `fetch` to /api answers here,
   * nothing is sent anywhere. Demo password: `demo-password`; any 6 digits but 000000 is a right
   * code; backup codes as the setup showed them.
   */
  const PASSWORD = 'demo-password';
  type Screen = 'settings' | 'signup' | 'login' | 'reset';
  let screen = $state<Screen>('settings');
  let confirmed = $state(true);
  let ready = $state(false);
  let dark = $state(false);
  let signedIn = $state(false);
  /** The lab's bar folded into a small button */
  let folded = $state(false);
  /** Remounts a screen from the start */
  let round = $state(0);

  // The pretend server's state.
  const server = {
    email: 'christoph@example.com',
    verified: true,
    twoStep: { on: false, since: null as string | null, backupCodes: 0 },
    codes: [] as string[],
    sessions: [] as {
      id: string;
      createdAt: string;
      lastSeenAt: string;
      userAgent: string;
      current: boolean;
    }[],
  };
  const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
  function freshSessions() {
    server.sessions = [
      {
        id: 'a',
        createdAt: ago(60 * 24 * 30),
        lastSeenAt: ago(0),
        userAgent: 'Chrome on Windows',
        current: true,
      },
      {
        id: 'b',
        createdAt: ago(60 * 24 * 12),
        lastSeenAt: ago(5),
        userAgent: 'Ensydo app on Android',
        current: false,
      },
      {
        id: 'c',
        createdAt: ago(60 * 24 * 3),
        lastSeenAt: ago(60 * 26),
        userAgent: 'Firefox on Linux',
        current: false,
      },
      {
        id: 'd',
        createdAt: ago(60 * 24 * 40),
        lastSeenAt: ago(60 * 24 * 9),
        userAgent: 'Safari on iPhone',
        current: false,
      },
    ];
  }
  freshSessions();

  const json = (body: unknown, status = 200) =>
    new Response(body === null ? null : JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  const wait = (ms = 350) => new Promise((r) => setTimeout(r, ms));
  const code = () =>
    Array.from(
      crypto.getRandomValues(new Uint8Array(10)),
      (b) => 'abcdefghjkmnpqrstuvwxyz23456789'[b % 31],
    )
      .join('')
      .replace(/^(.{5})/, '$1-');
  const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  /** Codes, from an authenticator or an email: any 6 digits but 000000 */
  const rightCode = (typed: unknown) => /^\d{6}$/.test(String(typed ?? '')) && typed !== '000000';

  async function answer(path: string, method: string, body: Record<string, unknown>) {
    await wait();
    const route = `${method} ${path}`;
    switch (route) {
      case 'GET /api/two-step':
        return json(server.twoStep);
      case 'POST /api/two-step/setup': {
        const secret = Array.from(
          crypto.getRandomValues(new Uint8Array(32)),
          (b) => B32[b % 32],
        ).join('');
        const uri = `otpauth://totp/${encodeURIComponent(`Ensydo:${server.email}`)}?secret=${secret}&issuer=Ensydo&algorithm=SHA1&digits=6&period=30`;
        return json({ secret, uri });
      }
      case 'POST /api/two-step/confirm': {
        const typed = String(body.code ?? '').replace(/\s/g, '');
        if (!/^\d{6}$/.test(typed) || typed === '000000') return json({ error: 'wrong_code' }, 400);
        server.codes = Array.from({ length: 10 }, code);
        server.twoStep = { on: true, since: new Date().toISOString(), backupCodes: 10 };
        return json({ codes: server.codes });
      }
      case 'POST /api/two-step/backup-codes':
        server.codes = Array.from({ length: 10 }, code);
        server.twoStep.backupCodes = 10;
        return json({ codes: server.codes });
      case 'DELETE /api/two-step':
        server.twoStep = { on: false, since: null, backupCodes: 0 };
        return json(null, 204);
      case 'GET /api/sessions':
        return json(server.sessions);
      case 'DELETE /api/sessions': {
        const ended = server.sessions.filter((s) => !s.current).length;
        server.sessions = server.sessions.filter((s) => s.current);
        return json({ ended });
      }
      case 'POST /api/auth/email/code': {
        const to = String(body.email ?? server.email)
          .trim()
          .toLowerCase();
        if (body.purpose === 'change' && to === server.email)
          return json({ error: 'same_email' }, 400);
        if (to === 'taken@example.com') return json({ error: 'email_taken' }, 409);
        return json(null, 204);
      }
      // A reset link of an account with two-step sign-in on (decision 1 A); no data to open.
      case 'POST /api/auth/password/reset/check':
        return json({ keys: null, twoStep: true });
      case 'POST /api/auth/password/reset': {
        const typed = String(body.code ?? '').trim();
        const backup = server.codes.indexOf(typed.toLowerCase());
        if (backup < 0 && !rightCode(typed)) return json({ error: 'wrong_code' }, 400);
        if (backup >= 0) server.codes.splice(backup, 1);
        return json({});
      }
      case 'POST /api/auth/signup/code':
        return json(null, 204);
      case 'POST /api/auth/signup/code/check':
        return rightCode(body.code) ? json(null, 204) : json({ error: 'wrong_code' }, 400);
      case 'POST /api/auth/email/confirm':
        if (!rightCode(body.code)) return json({ error: 'wrong_code' }, 400);
        server.verified = true;
        confirmed = true;
        return json(null, 204);
      case 'POST /api/auth/email/change': {
        if (!rightCode(body.code)) return json({ error: 'wrong_code' }, 400);
        server.email = String(body.email).trim().toLowerCase();
        server.verified = true;
        return json(null, 204);
      }
      case 'GET /api/passkeys':
        return json([
          {
            id: 'pk1',
            aaguid: 'ea9b8d66-4d01-1d21-3ce4-b6b48cb575d4',
            backedUp: true,
            transports: ['internal', 'hybrid'],
            createdAt: ago(60 * 24 * 20),
            lastUsedAt: ago(60 * 24 * 2),
            key: { prf: true },
          },
        ]);
      case 'GET /api/auth/methods':
        return json({ password: true, signup: true, reset: true });
      case 'GET /api/instance':
        return json({
          operator: {},
          telemetry: 'none',
          email: true,
          shareInvites: null,
          files: false,
          fcm: false,
          billing: null,
          donate: null,
        });
      case 'POST /api/auth/two-step': {
        const typed = String(body.code ?? '').trim();
        const backup = server.codes.indexOf(typed.toLowerCase());
        if (backup >= 0) {
          server.codes.splice(backup, 1);
          server.twoStep.backupCodes = server.codes.length;
          return json({ backupLeft: server.codes.length });
        }
        if (/^\d{3} ?\d{3}$/.test(typed) && typed.replace(' ', '') !== '000000') return json({});
        return json({ error: 'wrong_code' }, 400);
      }
    }
    return json({ error: 'not_in_lab' }, 404);
  }

  function me() {
    return {
      id: 'lab',
      email: server.email,
      emailVerified: server.verified,
      hasPassword: true,
    };
  }

  onMount(() => {
    document.getElementById('boot-shell')?.remove();
    dark = document.documentElement.classList.contains('dark');
    const real = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input), location.href);
      if (url.origin !== location.origin || !url.pathname.startsWith('/api/'))
        return real(input, init);
      const method = (
        init?.method ?? (input instanceof Request ? input.method : 'GET')
      ).toUpperCase();
      const raw = init?.body ?? (input instanceof Request ? await input.clone().text() : null);
      let body: Record<string, unknown> = {};
      try {
        body = typeof raw === 'string' && raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
      } catch {
        /* not JSON */
      }
      return answer(url.pathname, method, body);
    };
    const lab = app as unknown as Record<string, unknown> & { me: unknown };
    lab.me = me();
    // The real ones derive keys and boot the app; here they check the demo password.
    lab.changeEmail = async (email: string, password: string, code?: string) => {
      await wait(700);
      if (password !== PASSWORD) return 'invalid_credentials';
      const res = await window.fetch('/api/auth/email/change', {
        method: 'POST',
        body: JSON.stringify({ email, code }),
      });
      return res.ok ? null : ((await res.json()) as { error: string }).error;
    };
    lab.checkPassword = async (password: string) => {
      await wait(500);
      return password === PASSWORD ? null : 'invalid_credentials';
    };
    lab.refreshMe = async () => {
      lab.me = me();
      return lab.me;
    };
    lab.loggedIn = () => {};
    lab.boot = async () => {
      signedIn = true;
    };
    ready = true;
  });

  // The login asks for the password first: the pretend server says the code comes next.
  $effect(() => {
    if (!ready) return;
    const real = window.fetch;
    const wrapped: typeof fetch = async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input), location.href);
      if (url.pathname === '/api/auth/password/login') {
        await wait(200);
        // passwordLogin sends the authKey, not the password: the lab only checks that one was typed.
        return json({ twoStep: 'lab' });
      }
      if (url.pathname === '/api/auth/password/signup') {
        await wait(200);
        const body = JSON.parse(String(init?.body ?? '{}')) as { code?: string };
        return rightCode(body.code) ? json({}) : json({ error: 'wrong_code' }, 400);
      }
      return real(input, init);
    };
    window.fetch = wrapped;
    return () => {
      window.fetch = real;
    };
  });

  function show(next: Screen) {
    screen = next;
    signedIn = false;
    feedback.dismiss();
    window.scrollTo(0, 0);
    folded = next === 'login' || next === 'reset';
    const lab = app as unknown as { resetLink: { token: string; email: string } | null };
    lab.resetLink = next === 'reset' ? { token: 'lab', email: server.email } : null;
    feedback.clear('email-confirm');
    resetEmailConfirm();
    if (next === 'signup') {
      server.verified = false;
      confirmed = false;
      (app as unknown as { me: unknown }).me = me();
      showEmailConfirm(me());
    }
    round++;
  }

  function setConfirmed(on: boolean) {
    confirmed = on;
    server.verified = on;
    (app as unknown as { me: unknown }).me = me();
    round++;
  }

  // The banner's Wrong address? opens Settings with the form open: here, the Settings screen.
  $effect(() => {
    if (!ui.settings) return;
    ui.settings = false;
    ui.settingsSection = null;
    screen = 'settings';
    round++;
  });

  function theme(next: boolean) {
    dark = next;
    document.documentElement.classList.toggle('dark', next);
  }
</script>

<svelte:head><title>Account lab</title></svelte:head>

<!-- Settings scrolls above the lab's bar; the sign-in screens fill the screen, as in the app. -->
<div
  class={['bg-background min-h-dvh', screen === 'settings' && 'pb-[24rem]']}
  data-testid="account-lab"
>
  {#if ready}
    {#key round}
      {#if screen === 'settings'}
        <div class="mx-auto flex max-w-2xl flex-col gap-6 px-0 py-6 sm:px-6">
          <h1 class="px-4 text-xl font-semibold">{m.settings_privacy_security()}</h1>
          <SettingsPart
            title={m.settings_security()}
            desc={m.settings_account_desc({ email: app.me?.email ?? '' })}
            testid="security-part"
          >
            <SignInGroup bind:emailEditing={ui.emailChange} />
            <SettingsGroup title={m.settings_passkeys()} desc={m.settings_passkeys_desc_password()}>
              <PasskeyList />
            </SettingsGroup>
            <section class="flex flex-col" aria-labelledby="privacy-devices">
              <h4
                id="privacy-devices"
                class="text-muted-foreground px-4 pb-1.5 text-xs font-medium tracking-wide uppercase"
              >
                {m.apps_signed_in()}
              </h4>
              <DeviceList />
            </section>
          </SettingsPart>
        </div>
      {:else if screen === 'signup'}
        <div class="mx-auto flex max-w-2xl flex-col gap-3 pt-4">
          <Notices />
          <p class="text-muted-foreground px-4 text-sm">
            Right after signing up with a typo'd address: the Inbox's banner (as in the app). Its
            "Wrong address? Fix it" opens Settings › Privacy & security with the form open.
          </p>
        </div>
      {:else if signedIn}
        <div class="flex min-h-dvh flex-col items-center justify-center gap-3 p-6 text-center">
          <p class="text-lg font-medium">Signed in: the app starts.</p>
          <p class="text-muted-foreground text-sm">(Lab: nothing was really signed in.)</p>
          <Notices />
          <Button variant="outline" onclick={() => show('login')}>Again</Button>
        </div>
      {:else}
        <LoginScreen />
      {/if}
    {/key}
  {/if}
</div>

<!-- The app's notes (Saved, Done: …): the app shows them at the bottom (UndoDock, which needs a
     workspace the lab hasn't got), here as the same text above the lab's bar. -->
{#if feedback.shown}
  <div
    class="bg-popover text-popover-foreground ring-outline fixed inset-x-2 bottom-64 z-50 mx-auto max-w-md rounded-xl px-4 py-3 text-sm shadow-lg ring-1"
    role="status"
    data-testid="lab-note"
  >
    {feedback.shown.message}
  </div>
{/if}

{#if folded}
  <!-- Folded: the sign-in screens' buttons sit where the bar would be -->
  <button
    type="button"
    class="bg-muted text-foreground fixed end-2 bottom-2 z-50 rounded-full px-3 py-1.5 text-xs font-medium shadow"
    onclick={() => (folded = false)}
    data-testid="account-lab-unfold">Lab ▴</button
  >
{:else}
  <aside
    class="bg-muted text-muted-foreground fixed inset-x-2 bottom-2 z-50 mx-auto flex max-w-md flex-col gap-2 rounded-xl p-3 text-xs"
    data-testid="account-lab-bar"
  >
    <p>
      <button
        type="button"
        class="text-foreground float-end ms-2 underline underline-offset-2"
        onclick={() => (folded = true)}
        data-testid="account-lab-fold">Hide</button
      >
      <strong class="text-foreground">Account lab</strong> (nothing is sent). Password
      <code class="text-foreground select-all">{PASSWORD}</code>; codes (authenticator or email):
      any 6 digits but 000000.
    </p>
    <div class="flex flex-wrap gap-1.5">
      {#each [['settings', 'Settings'], ['login', 'Sign in / up'], ['reset', 'Reset link'], ['signup', 'Old unconfirmed account']] as [id, label] (id)}
        <Button
          size="sm"
          variant={screen === id ? 'default' : 'outline'}
          onclick={() => show(id as Screen)}>{label}</Button
        >
      {/each}
    </div>
    <div class="flex flex-wrap items-center gap-1.5">
      {#if screen === 'settings'}
        <Button
          size="sm"
          variant={confirmed ? 'default' : 'outline'}
          onclick={() => setConfirmed(true)}>Email confirmed</Button
        >
        <Button
          size="sm"
          variant={confirmed ? 'outline' : 'default'}
          onclick={() => setConfirmed(false)}>Not confirmed</Button
        >
        <Button
          size="sm"
          variant="ghost"
          onclick={() => {
            freshSessions();
            round++;
          }}>Devices back</Button
        >
      {/if}
      <Button size="sm" variant={dark ? 'outline' : 'default'} onclick={() => theme(false)}
        >Light</Button
      >
      <Button size="sm" variant={dark ? 'default' : 'outline'} onclick={() => theme(true)}
        >Dark</Button
      >
    </div>
  </aside>
{/if}
