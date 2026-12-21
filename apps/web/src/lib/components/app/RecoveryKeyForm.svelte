<script lang="ts">
  import { copyText } from '#lib/copy.svelte.js';
  import { tick, type Snippet } from 'svelte';
  import { m } from '#lib/i18n.js';
  import { app } from '#lib/app.svelte.js';
  import { download as saveFile } from '#lib/attachments.js';
  import { offerToSave } from '#lib/password-manager.js';
  import Check from '@lucide/svelte/icons/check';
  import Copy from '@lucide/svelte/icons/copy';
  import Download from '@lucide/svelte/icons/download';
  import FileText from '@lucide/svelte/icons/file-text';
  import KeyRound from '@lucide/svelte/icons/key-round';
  import { sameRecoveryKey } from '@ensydo/kernel';
  import { Button } from '#lib/components/ui/button/index.js';
  import AuthButton from './auth/AuthButton.svelte';
  import ErrorLine from './auth/ErrorLine.svelte';
  import RecoveryKeyInput from './auth/RecoveryKeyInput.svelte';

  /**
   * A new recovery key to note down, in two steps: first the key with ways to keep it (copy, a
   * file, the password manager), then, with the key out of sight, typed or pasted in again before
   * `onconfirm` (first-time setup; turning on backups in local mode). Without the key on screen,
   * the second step shows it was really saved somewhere. The buttons sit at the end, which on a
   * phone's sign-up screen is the bottom (AuthFrame `fill`).
   */
  let {
    recoveryKey,
    account,
    submit: submitLabel,
    onconfirm,
    step = $bindable('save'),
    children,
  }: {
    recoveryKey: string;
    /** Whose key it is, for the file and the password manager */
    account: string;
    /** The confirm button's label */
    submit: string;
    onconfirm: () => Promise<unknown>;
    /** Which step is showing: the key to save, or typing it in again */
    step?: 'save' | 'confirm';
    /** More below the step's main button */
    children?: Snippet<[{ busy: boolean; step: 'save' | 'confirm' }]>;
  } = $props();

  let typed = $state('');
  let copied = $state(false);
  let busy = $state(false);
  let error = $state<string | null>(null);
  const matches = $derived(sameRecoveryKey(typed, recoveryKey));
  /** The key's groups of four, shown in a grid: never broken inside a group */
  const groups = $derived(recoveryKey.split('-'));
  /** Saving failed (the server didn't answer): the button tries again */
  let failed = $state(false);
  let pmForm = $state<HTMLElement>();
  /**
   * The save step as a login form for password managers: only from the tap on "Save to password
   * manager" until it was submitted (see saveToPasswordManager).
   */
  let pm = $state<'idle' | 'form' | 'sent'>('idle');
  /** How long a new form stays on the page before its submit (Proton Pass: a throttled scan) */
  const PM_DETECT_MS = 1000;
  let offered = $state(false);
  let confirmInput = $state<HTMLInputElement | null>(null);

  function next() {
    step = 'confirm';
    error = null;
  }

  function back() {
    step = 'save';
    pm = 'idle';
    typed = '';
    error = null;
    failed = false;
  }

  $effect(() => {
    if (step === 'confirm') confirmInput?.focus();
  });

  async function copy() {
    try {
      await copyText(recoveryKey);
      copied = true;
      setTimeout(() => (copied = false), 2000);
    } catch {
      error = m.rk_copy_failed();
    }
  }

  /** What the file says, line by line: the same in the text file and the PDF */
  function fileText() {
    return {
      title: m.rk_file_title(),
      details: [
        m.rk_file_account({ account }),
        m.rk_file_created({ date: new Date().toISOString().slice(0, 10) }),
      ],
      intro: app.local || !app.me ? m.rk_file_only_way() : m.rk_file_only_way_password(),
      keep: m.rk_file_keep(),
    };
  }

  function download() {
    const f = fileText();
    const text = [f.title, '', recoveryKey, '', ...f.details, '', f.intro, f.keep, ''].join('\n');
    // As attachments are: the Android app's WebView ignores `<a download>` of a blob.
    void saveFile(new Blob([text], { type: 'text/plain' }), 'ensydo-recovery-key.txt');
  }

  /** The same as a PDF to print, made here (recovery-pdf.ts): the key never leaves the device */
  async function downloadPdf() {
    try {
      const { recoveryPdf } = await import('#lib/recovery-pdf.js');
      await saveFile(recoveryPdf({ ...fileText(), recoveryKey }), 'ensydo-recovery-key.pdf');
      error = null;
    } catch (err) {
      console.warn('saving the recovery key as a PDF:', err);
      error = m.rk_pdf_failed();
    }
  }

  /**
   * Password managers save what a submitted login form held. The save step becomes such a form (the
   * key as the password of a hidden username) on the tap and this submits it: Bitwarden and Brave's
   * own manager listen for the submit, Proton Pass offers to save once the submitted form leaves the
   * page, so the step swaps it for a plain element a moment later. Where the browser has the
   * Credential Management API (Chromium), ask it to store the key directly too. None of them
   * reports whether the user saved it.
   *
   * Not a form before the tap (leKjd4TB): Proton Pass offers a submitted sign-up (the password, or
   * the passphrase) only once no login form is left on the page, and this screen comes right
   * after it. With the key's form already there, it took the sign-up for a failed login and never
   * offered to save the password. The form waits `PM_DETECT_MS` before its submit: the managers
   * find new forms on the page a moment after they appear.
   */
  async function saveToPasswordManager() {
    offered = true;
    void offerToSave(m.rk_pm_username({ account }), recoveryKey);
    if (pm !== 'form') {
      pm = 'form';
      await tick();
      await new Promise((resolve) => setTimeout(resolve, PM_DETECT_MS));
    }
    if (pm === 'form' && pmForm instanceof HTMLFormElement) {
      pmForm.requestSubmit();
      setTimeout(() => (pm = 'sent'), 600);
    }
  }

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    if (!matches) {
      error = m.rk_not_same();
      return;
    }
    busy = true;
    error = null;
    failed = false;
    try {
      await onconfirm();
    } catch (err) {
      console.warn('saving the recovery key:', err);
      error = m.rk_save_failed();
      failed = true;
    } finally {
      busy = false;
    }
  }
</script>

{#if step === 'save'}
  <!--
    A login form to password managers from the tap on its button until it's submitted (not
    before: see saveToPasswordManager): a hidden username and the key as the
    password, in a field laid invisibly over the key (Proton Pass only takes visible fields that
    aren't read-only or aria-hidden; pointer-events-none leaves the key selectable).
  -->
  <svelte:element
    this={pm === 'form' ? 'form' : 'div'}
    bind:this={pmForm}
    class="flex flex-1 flex-col gap-5"
    data-testid="rk-save"
    onsubmit={(e: SubmitEvent) => e.preventDefault()}
  >
    {#if pm === 'form'}
      <input
        type="text"
        name="username"
        autocomplete="username"
        class="hidden"
        value={m.rk_pm_username({ account })}
      />
    {/if}
    <div class="bg-muted relative rounded-surface p-4">
      <code
        class="grid grid-cols-4 gap-x-2 gap-y-1.5 text-center font-mono text-base tracking-wider tabular-nums select-all"
        data-testid="recovery-key"
        >{#each groups as g, i (i)}<span
            >{g}{#if i < groups.length - 1}<span class="sr-only select-all">-</span>{/if}</span
          >{/each}</code
      >
      {#if pm === 'form'}
        <input
          type="password"
          name="password"
          autocomplete="current-password"
          class="pointer-events-none absolute inset-0 size-full opacity-0"
          tabindex="-1"
          aria-label={m.rk_title()}
          value={recoveryKey}
        />
      {/if}
    </div>
    <div class="grid grid-cols-2 gap-2 sm:grid-cols-4">
      {#each [{ icon: copied ? Check : Copy, label: copied ? m.action_copied() : m.action_copy(), run: copy, testid: 'rk-copy' }, { icon: Download, label: m.action_download(), run: download, testid: 'rk-download' }, { icon: FileText, label: m.rk_save_pdf(), run: downloadPdf, testid: 'rk-pdf' }, { icon: KeyRound, label: m.rk_save_pm(), run: saveToPasswordManager, testid: 'rk-pm' }] as b (b.testid)}
        <Button
          type="button"
          variant="outline"
          class="h-auto min-h-16 rounded-control flex-col gap-1.5 px-1 py-2.5 text-xs whitespace-normal"
          onclick={b.run}
          data-testid={b.testid}
        >
          <b.icon class="size-5" />{b.label}
        </Button>
      {/each}
    </div>
    {#if offered}
      <p class="text-muted-foreground text-sm" role="status">{m.rk_save_pm_hint()}</p>
    {/if}
    <ErrorLine message={error} />
    <div class="flex flex-col gap-2.5 max-sm:mt-auto max-sm:pt-8">
      <AuthButton onclick={next} data-testid="rk-next">{m.rk_saved_next()}</AuthButton>
      {@render children?.({ busy, step })}
    </div>
  </svelte:element>
{:else}
  <!-- For password managers: the key typed in again, for a username of its own. -->
  <form class="flex flex-1 flex-col gap-5" onsubmit={submit} data-testid="rk-confirm">
    <input
      type="text"
      name="username"
      autocomplete="username"
      class="hidden"
      tabindex="-1"
      aria-hidden="true"
      readonly
      value={m.rk_pm_username({ account })}
    />
    <RecoveryKeyInput
      id="confirm-key"
      name="password"
      label={m.rk_confirm()}
      bind:value={typed}
      bind:ref={confirmInput}
      error={failed ? null : error}
      count={!failed}
      disabled={busy}
      required
    />
    {#if failed}<ErrorLine message={error} testid="rk-save-failed" />{/if}
    <div class="flex flex-col gap-2.5 max-sm:mt-auto max-sm:pt-8">
      <AuthButton type="submit" disabled={busy || !matches}>
        {busy ? m.status_saving() : failed ? m.action_try_again() : submitLabel}
      </AuthButton>
      {#if !failed}
        <AuthButton variant="ghost" disabled={busy} onclick={back} data-testid="rk-show-again"
          >{m.rk_show_again()}</AuthButton
        >
      {/if}
      {@render children?.({ busy, step })}
    </div>
  </form>
{/if}
