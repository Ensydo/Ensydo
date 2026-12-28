<script lang="ts">
  import Camera from '@lucide/svelte/icons/camera';
  import Check from '@lucide/svelte/icons/check';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import CloudOff from '@lucide/svelte/icons/cloud-off';
  import ImagePlus from '@lucide/svelte/icons/image-plus';
  import LoaderCircle from '@lucide/svelte/icons/loader-circle';
  import Mail from '@lucide/svelte/icons/mail';
  import ShieldCheck from '@lucide/svelte/icons/shield-check';
  import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
  import X from '@lucide/svelte/icons/x';
  import { isFeedbackEmail } from '@ensydo/kernel/protocol';
  import { onMount, tick } from 'svelte';
  import { app } from '#lib/app.svelte.js';
  import { captureView } from '#lib/capture-view.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import { FileButton } from '#lib/components/ui/file-button/index.js';
  import { TextButton } from '#lib/components/ui/text-button/index.js';
  import { FilePick } from '#lib/components/ui/file-pick/index.js';
  import { Input } from '#lib/components/ui/input/index.js';
  import { Label } from '#lib/components/ui/label/index.js';
  import { Switch } from '#lib/components/ui/switch/index.js';
  import { Textarea } from '#lib/components/ui/textarea/index.js';
  import { feedbackScreenshot, redacted, type Box } from '#lib/feedback-screenshot.js';
  import { m } from '#lib/i18n.js';
  import {
    deviceInfo,
    feedbackMode,
    maskEmail,
    sendFeedback,
    type Screenshot,
  } from '#lib/send-feedback.svelte.js';
  import { afterClose } from '#lib/back.svelte.js';
  import { ui } from '#lib/ui.svelte.js';
  import { cn } from '#lib/utils.js';
  import ScreenshotRedact from './ScreenshotRedact.svelte';

  /**
   * Send feedback's sheet (yXgpLgmS): one text field, an optional
   * screenshot (picked, or taken of the view under the sheet, someone's own words greyed out unless
   * they show them, with parts blacked out), device info (on; what it holds one tap away), where
   * it goes, how we reply, Send.
   * The same on a phone's BottomSheet and the desktop's dialog (FeedbackSheet). An error a banner's
   * Tell us brought along is attached, not pasted into the text. Sent: a thank-you that closes
   * the sheet by itself.
   */
  let {
    phone,
    error: attached,
    editing = $bindable(false),
    onclose,
  }: {
    phone: boolean;
    /** The error Tell us brought along */
    error?: string;
    /** The screenshot is open to black parts out (the sheet makes room for it) */
    editing?: boolean;
    onclose: () => void;
  } = $props();

  let text = $state('');
  /** What was sent before: its threads are in Settings › Feedback, one tap from here */
  function previous() {
    onclose();
    void afterClose(() => {
      ui.settingsSection = 'yourfeedback';
      ui.settings = true;
    });
  }
  // svelte-ignore state_referenced_locally
  let error = $state(attached);
  /**
   * A screenshot before it's sent: the picture it starts from (`source`, never sent as it is), the
   * boxes blacked out on it, and for one taken here both its copies, with the words of lists and
   * tasks greyed out and (once asked for) shown.
   */
  interface Draft {
    source: Blob;
    boxes: Box[];
    /** (Two drawings of the same copy of the page: the boxes fit both.) */
    taken?: { showText: boolean; greyed: Blob; shown: Blob };
  }
  /** What's sent (`type`, `data`, shown from `url`), and the draft it was made from */
  let shot = $state<(Screenshot & Draft & { url: string }) | null>(null);
  let shotFailed = $state(false);
  /** A screenshot open to black parts out: a new one (no `shot` yet) or the attached one */
  let redact = $state<Draft | null>(null);
  let taking = $state(false);
  /** Done was tapped: the blacked-out copy is being made (the editor stays until it's attached) */
  let making = $state(false);
  /** Closed while a screenshot was being taken or made: nothing more is attached */
  let gone = false;
  let takeFailed = $state(false);
  let form = $state<HTMLFormElement | null>(null);
  let info = $state(true);
  let details = $state(false);
  let email = $state('');
  let sent = $state<'sent' | 'waiting' | null>(null);
  /** The server refused it for good: the form stays, with the text, and says so */
  let refused = $state(false);
  let busy = $state(false);
  let online = $state(navigator.onLine);
  let input = $state<HTMLInputElement | null>(null);

  const local = $derived(app.local);
  const mode = feedbackMode();
  const shown = deviceInfo();
  const accountEmail = $derived(sendFeedback.account ? (app.me?.email ?? null) : null);
  /** Only someone we can't reach by their account gets the field */
  const askEmail = $derived(!accountEmail);
  // The server's own check: an address it would refuse never waits in the outbox
  const emailOk = $derived(!email.trim() || isFeedbackEmail(email));

  onMount(() => {
    const on = () => (online = navigator.onLine);
    addEventListener('online', on);
    addEventListener('offline', on);
    return () => {
      removeEventListener('online', on);
      removeEventListener('offline', on);
      gone = true;
      if (shot) URL.revokeObjectURL(shot.url);
    };
  });

  $effect(() => {
    editing = !!redact;
  });

  /** Back from blacking out: focus where it was opened from (the button it came from is gone) */
  async function closeRedact() {
    redact = null;
    await tick();
    form
      ?.querySelector<HTMLElement>(
        '[data-testid="feedback-screenshot-edit"], [data-testid="feedback-take-screenshot"]',
      )
      ?.focus();
  }

  function attach(s: Awaited<ReturnType<typeof feedbackScreenshot>>, draft: Draft) {
    // Closed meanwhile: nothing shows it, but a Send that waited for it still takes it along.
    if (gone) URL.revokeObjectURL(s.url);
    if (shot) URL.revokeObjectURL(shot.url);
    shot = { type: s.type, data: s.data, url: s.url, ...draft };
  }

  /** The picked picture is being read (a big one is made smaller first): Send waits for it */
  let reading: Promise<void> | undefined;

  function picked(files: File[]) {
    const file = files.find((f) => f.type.startsWith('image/')) ?? files[0];
    if (!file) return;
    shotFailed = takeFailed = false;
    // Black parts out later starts from what fits, not the picked file (it may be huge).
    const read = feedbackScreenshot(file)
      .then(
        (s) => attach(s, { source: s.blob, boxes: [] }),
        () => void (shotFailed = true),
      )
      // (Done: a failure said before Send doesn't hold it up.)
      .finally(() => {
        if (reading === read) reading = undefined;
      });
    reading = read;
  }

  /** A picture of the view under the sheet, the sheet and its shade left out */
  function capture() {
    const sheet = form!.closest('[role="dialog"]');
    const shade = sheet?.previousElementSibling;
    const skip = [sheet, shade?.matches('[data-slot="dialog-overlay"], .bg-scrim') && shade];
    return captureView(skip.filter((e): e is Element => !!e));
  }

  /** Takes one, the words of lists and tasks greyed out, and opens it to black out */
  async function take() {
    if (taking || !form) return;
    taking = true;
    shotFailed = takeFailed = false;
    // The spinner on screen first: copying the page holds the main thread (it spins on the
    // compositor meanwhile).
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    try {
      const { greyed, shown } = await capture();
      if (!gone) redact = { source: greyed, boxes: [], taken: { showText: false, greyed, shown } };
    } catch (e) {
      console.warn('feedback: screenshot failed', e);
      takeFailed = true;
    } finally {
      taking = false;
    }
  }

  /** Show my text: the copy with the words, or back to the greyed one */
  function showText(on: boolean) {
    if (!redact?.taken) return;
    redact.taken.showText = on;
    redact.source = on ? redact.taken.shown : redact.taken.greyed;
  }

  /** Done: the blacked-out copy replaces what's attached before the form (and Send) is back */
  async function redacting(boxes: Box[]) {
    if (!redact || making) return;
    making = true;
    try {
      const draft = { ...redact, boxes };
      attach(await feedbackScreenshot(await redacted(draft.source, boxes)), draft);
    } catch {
      shotFailed = true;
    } finally {
      making = false;
    }
    if (!gone) await closeRedact();
  }

  async function send(e: SubmitEvent) {
    e.preventDefault();
    if (!text.trim() || busy || !emailOk) return;
    busy = true;
    refused = false;
    let result: Awaited<ReturnType<typeof sendFeedback.send>>;
    try {
      if (reading) {
        await reading;
        // It couldn't be read: the form says so, and Send again goes without it.
        if (shotFailed && !gone) return;
      }
      result = await sendFeedback.send({
        text: text.trim(),
        ...(error ? { error } : {}),
        ...(shot ? { screenshot: { type: shot.type, data: shot.data } } : {}),
        withDevice: info,
        ...(askEmail && email.trim() ? { email: email.trim() } : {}),
      });
    } finally {
      busy = false;
    }
    if (result === 'failed') {
      refused = true;
      return;
    }
    sent = result;
    // (Closed by hand meanwhile: it may be open again for something else.)
    setTimeout(() => {
      if (!gone) onclose();
    }, 1800);
  }

  const iconLine =
    'text-muted-foreground flex items-start gap-2.5 [&_svg]:mt-0.5 [&_svg]:size-4 [&_svg]:shrink-0';
</script>

<FilePick
  bind:ref={input}
  accept="image/png,image/jpeg,image/webp,image/*"
  data-testid="feedback-screenshot-input"
  onchange={(e) => {
    const files = [...(e.currentTarget.files ?? [])];
    e.currentTarget.value = '';
    picked(files);
  }}
/>
{#if sent}
  <div
    class={cn('flex flex-col items-center gap-3 px-6 text-center', phone ? 'py-10' : 'py-8')}
    role="status"
    data-testid="feedback-sent"
  >
    <span class="island-disc text-success size-12"><Check class="size-6" /></span>
    <p class="text-base font-medium">
      {sent === 'waiting' ? m.feedback_saved() : m.feedback_thanks()}
    </p>
    <p class="text-muted-foreground text-sm">
      {sent === 'waiting' ? m.feedback_saved_where() : m.feedback_thanks_where()}
    </p>
  </div>
{:else if redact}
  <ScreenshotRedact
    source={redact.source}
    boxes={redact.boxes}
    {phone}
    busy={making}
    showText={redact.taken?.showText}
    onshowtext={showText}
    ondone={redacting}
    oncancel={closeRedact}
  />
{/if}
<!-- Kept (hidden) while a screenshot is open: what's typed stays, and so does where it was. -->
{#if !sent}
  <form
    bind:this={form}
    hidden={!!redact}
    class={cn(
      'flex min-h-0 flex-col gap-4 overflow-y-auto',
      // (Room for the fields' rings at its edges, and at the sides for the switch's touch area,
      // which reaches 12 px past it: with less, the form scrolled sideways.)
      phone ? 'px-4 pt-1 pb-4' : '-mx-3 -my-1 px-3 py-1',
    )}
    onsubmit={send}
    data-sheet-scroll
    data-testid="feedback-form"
  >
    {#if phone}<h2 class="text-base font-medium">{m.feedback_send()}</h2>{/if}
    <Textarea
      bind:value={text}
      rows={4}
      tall
      class="resize-none"
      placeholder={m.feedback_placeholder()}
      aria-label={m.feedback_placeholder()}
      maxlength={8000}
      data-testid="feedback-text"
    />

    {#if error || shot}
      <div class="flex flex-wrap items-center gap-2">
        {#if shot}
          <div class="relative">
            <FileButton
              look="shot"
              aria-label={m.feedback_redact()}
              title={m.feedback_redact()}
              data-testid="feedback-screenshot-edit"
              onclick={() =>
                shot &&
                (redact = {
                  source: shot.source,
                  boxes: shot.boxes,
                  // (A copy: Cancel leaves the attached one as it was.)
                  taken: shot.taken && { ...shot.taken },
                })}
            >
              <img
                src={shot.url}
                alt={m.feedback_screenshot()}
                class="ring-outline rounded-control h-20 w-auto max-w-32 object-cover ring-1"
                data-testid="feedback-screenshot"
              />
            </FileButton>
            <Button
              size="icon-xs-round"
              variant="secondary"
              raised
              class="absolute -end-2 -top-2"
              aria-label={m.feedback_remove_screenshot()}
              onclick={() => {
                if (shot) URL.revokeObjectURL(shot.url);
                shot = null;
              }}><X /></Button
            >
          </div>
        {/if}
        {#if error}
          <span
            class="bg-fill-quiet rounded-pill text-meta flex max-w-full min-w-0 items-center gap-1.5 py-1 ps-2.5 pe-1"
            data-testid="feedback-error-chip"
          >
            <TriangleAlert class="text-destructive size-3.5 shrink-0" />
            <span class="min-w-0 break-words">{m.feedback_error_attached({ error })}</span>
            <Button
              size="icon-xs-round"
              variant="ghost"
              aria-label={m.feedback_error_remove()}
              onclick={() => (error = undefined)}><X /></Button
            >
          </span>
        {/if}
      </div>
    {/if}
    {#if !shot}
      <div class="flex flex-wrap gap-2">
        <Button
          variant="outline"
          size={phone ? 'touch' : 'sm'}
          disabled={taking}
          data-testid="feedback-take-screenshot"
          aria-describedby="feedback-take-hint"
          onclick={take}
          >{#if taking}<LoaderCircle class="animate-spin" />{:else}<Camera
            />{/if}{m.feedback_take_screenshot()}</Button
        >
        <Button
          variant="outline"
          size={phone ? 'touch' : 'sm'}
          disabled={taking}
          data-testid="feedback-add-screenshot"
          onclick={() => input?.click()}><ImagePlus />{m.feedback_add_screenshot()}</Button
        >
      </div>
      <p id="feedback-take-hint" class="text-muted-foreground text-meta -mt-2">
        {m.feedback_take_hint()}
      </p>
    {/if}
    {#if shotFailed}
      <p class="text-destructive text-meta">{m.feedback_screenshot_failed()}</p>
    {:else if takeFailed}
      <p class="text-destructive text-meta">{m.feedback_take_failed()}</p>
    {/if}

    <div class="flex flex-col gap-2">
      <div class="flex items-center justify-between gap-3">
        <Label for="feedback-info" row={phone}>{m.feedback_device()}</Label>
        <Switch id="feedback-info" bind:checked={info} data-testid="feedback-device" />
      </div>
      <TextButton
        variant="opens"
        class="self-start"
        aria-expanded={details}
        data-testid="feedback-see-sent"
        onclick={() => (details = !details)}
        >{m.feedback_see_sent()}<ChevronDown
          class={cn('size-4 transition-transform', details && 'rotate-180')}
        /></TextButton
      >
      {#if details}
        <div
          class="bg-fill-quiet rounded-control text-meta flex flex-col gap-2 p-3"
          data-testid="feedback-details"
        >
          {#if info}
            <dl class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
              <dt class="text-muted-foreground">{m.feedback_info_version()}</dt>
              <dd class="min-w-0 break-words">{shown.version}</dd>
              <dt class="text-muted-foreground">{m.feedback_info_platform()}</dt>
              <dd class="min-w-0 break-words">{shown.platform}</dd>
              {#if shown.device}
                <dt class="text-muted-foreground">{m.feedback_info_device()}</dt>
                <dd class="min-w-0 break-words">{shown.device}</dd>
              {/if}
              <dt class="text-muted-foreground">{m.feedback_info_language()}</dt>
              <dd class="min-w-0 break-words">{shown.language}</dd>
              <dt class="text-muted-foreground">{m.feedback_info_mode()}</dt>
              <dd class="min-w-0 break-words">
                {mode.mode === 'local'
                  ? m.feedback_mode_local()
                  : m.feedback_mode_synced({ server: mode.where })}
              </dd>
            </dl>
            <p class="text-muted-foreground pt-1">{m.feedback_info_errors()}</p>
            {#if shown.errors.length}
              <ul class="flex flex-col gap-1 font-mono text-xs">
                {#each shown.errors as e, i (i)}<li class="break-words">{e}</li>{/each}
              </ul>
            {:else}
              <p>{m.feedback_info_no_errors()}</p>
            {/if}
          {:else}
            <p>{shot ? m.feedback_only_message_shot() : m.feedback_only_message()}</p>
          {/if}
          <p class="text-muted-foreground border-t pt-2">{m.feedback_never_sent()}</p>
        </div>
      {/if}
    </div>

    <div class="text-meta flex flex-col gap-2">
      <p class={iconLine}>
        <ShieldCheck />
        <span data-testid="feedback-where"
          >{local ? m.feedback_goes_to_local() : m.feedback_goes_to()}</span
        >
      </p>
      <p class={iconLine}>
        <Mail />
        <span data-testid="feedback-reply-line"
          >{accountEmail
            ? m.feedback_reply_email({ email: maskEmail(accountEmail) })
            : m.feedback_reply_app()}</span
        >
      </p>
      {#if askEmail}
        <Input
          type="email"
          bind:value={email}
          placeholder={m.feedback_email_placeholder()}
          aria-label={m.feedback_email_placeholder()}
          aria-invalid={!emailOk || undefined}
          autocomplete="email"
          data-testid="feedback-email"
        />
      {/if}
    </div>

    {#if sendFeedback.threads.length}
      <TextButton
        variant="opens-meta"
        class="self-start"
        data-testid="feedback-previous"
        onclick={previous}
        >{m.feedback_previous({ count: sendFeedback.threads.length })}<ChevronRight
          class="size-4"
        /></TextButton
      >
    {/if}

    <div class={cn('flex items-center gap-3', phone ? 'flex-col items-stretch' : 'justify-end')}>
      {#if refused}
        <p
          class="text-destructive text-meta flex items-center gap-2 sm:me-auto"
          role="alert"
          data-testid="feedback-refused"
        >
          <TriangleAlert class="size-4 shrink-0" />{m.feedback_refused()}
        </p>
      {:else if !online}
        <p
          class="text-muted-foreground text-meta flex items-center gap-2 sm:me-auto"
          data-testid="feedback-offline"
        >
          <CloudOff class="size-4 shrink-0" />{m.feedback_offline()}
        </p>
      {/if}
      {#if !phone}<Button variant="ghost" onclick={onclose}>{m.action_cancel()}</Button>{/if}
      <Button
        size={phone ? 'touch' : 'default'}
        type="submit"
        disabled={!text.trim() || busy || !emailOk}
        data-testid="feedback-submit">{m.feedback_send_go()}</Button
      >
    </div>
  </form>
{/if}
