<script lang="ts">
  import ArrowUp from '@lucide/svelte/icons/arrow-up';
  import { MediaQuery } from 'svelte/reactivity';
  import { tick, untrack } from 'svelte';
  import { AskSession, modelSetup, ticked, type Exchange } from '#lib/ai/ask.svelte.js';
  import { findTask } from '#lib/ai/ask-changes.js';
  import type { Preview } from '#lib/ai/changes.js';
  import { feedback } from '#lib/feedback.svelte.js';
  import { askUi } from '#lib/ai/ask-ui.svelte.js';
  import type { AiError } from '#lib/ai/client.js';
  import { modelChoice } from '#lib/ai/setting.js';
  import { hostOf, provider } from '#lib/ai/providers.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import { Checkbox } from '#lib/components/ui/checkbox/index.js';
  import * as Dialog from '#lib/components/ui/dialog/index.js';
  import { Textarea } from '#lib/components/ui/textarea/index.js';
  import { dayLabel } from '#lib/dates.js';
  import { m } from '#lib/i18n.js';
  import { sharedText } from '#lib/ai/shared-text.js';
  import { ui } from '#lib/ui.svelte.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import { undoable } from '#lib/undo.js';
  import { formatDateTime } from '#lib/format.svelte.js';
  import AiConsent from './AiConsent.svelte';
  import AskChanges from './AskChanges.svelte';
  import DraftVoice from './DraftVoice.svelte';
  import { lookForVoice, voice } from '#lib/voice.svelte.js';
  import { touchOnly } from '#lib/pointer.js';
  import BottomSheet from './BottomSheet.svelte';
  import { PHONE } from '#lib/breakpoints.js';

  /**
   * Ask (cNWkU9Bm; behind the `ask` developer flag until the AI plan's last step): a
   * question about the tasks, answered by the model chosen in Settings › Assist, with the tasks it's
   * about and tasks it suggests making (added once ticked and confirmed). A sheet on phones, a
   * dialog on desktops (as Send feedback). The first request to a place asks first (the consent
   * part, in the sheet); without a model it shows the way to set one up.
   */
  const phone = new MediaQuery(PHONE, false);
  const ws = getWorkspace();
  const session = new AskSession(ws);
  let text = $state('');
  let field = $state<HTMLTextAreaElement | null>(null);
  let scroller = $state<HTMLElement | null>(null);
  /** No model set up: the setup part instead of the field */
  let needsSetup = $state(false);
  /** The mic is listening: it stays in the ↑'s place, the question filling as it hears */
  let voiceOn = $state(false);
  let mic = $state<ReturnType<typeof DraftVoice>>();
  /** Phones: a mic in the ↑'s place while nothing is typed speaks the question (t0eCIQXR) */
  const touch = $derived(touchOnly());
  $effect(() => {
    if (askUi.open && touch) void lookForVoice();
  });

  const choice = $derived(modelChoice.current);
  const model = $derived(choice ? `${provider(choice.provider).name} · ${choice.model}` : '');

  $effect(() => {
    void modelSetup().then((s) => (needsSetup = !s));
  });
  // Closed: what's under way stops (a request, the consent's question, the mic). The sheet stays
  // mounted (MainApp), so this isn't left to its unmount.
  $effect(() => {
    if (!askUi.open)
      untrack(() => {
        session.stop();
        mic?.stopListening();
        voiceOn = false;
      });
  });
  $effect(() => () => session.stop());
  // Opened: whether there's a last Ask change to undo (24 h).
  $effect(() => {
    if (askUi.open) untrack(() => void session.loadLast());
  });

  const close = () => (askUi.open = false);

  async function send() {
    const q = text.trim();
    // (While the mic listens its words still come: stopped first, then ↑)
    if (!q || session.busy || voiceOn) return;
    const asked = session.ask(q);
    text = '';
    await tick();
    scroller?.scrollTo({ top: scroller.scrollHeight });
    if (!(await asked)) {
      text = q;
      needsSetup = true;
    }
    await tick();
    scroller?.scrollTo({ top: scroller.scrollHeight });
  }
  // Opened with a question (search's Ask row): asked at once, each time it opens with one.
  $effect(() => {
    const q = askUi.question;
    if (!q) return;
    askUi.question = '';
    untrack(() => {
      text = q;
      void send();
    });
  });

  function onkey(e: KeyboardEvent) {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      void send();
    }
  }

  function setUp() {
    close();
    ui.settingsSection = 'ai';
    ui.settings = true;
  }

  function errorText(e: AiError): string {
    const name = choice ? provider(choice.provider).name : '';
    const host = choice ? hostOf(choice.base) : '';
    switch (e.kind) {
      case 'unreachable':
        return m.ask_error_unreachable({ host });
      case 'key':
        return m.ask_error_key({ name });
      case 'model':
        return m.ask_error_model({ name, model: choice?.model ?? '' });
      case 'rate':
        return m.ask_error_rate({ name });
      case 'answer':
        return m.ask_error_answer({ message: e.message });
      default:
        return m.ask_error_server({ name, message: e.message });
    }
  }

  const taskOf = (id: string) => ws.data.view.tasks.get(id);
  const listName = (id: string | null) =>
    (id && ws.data.view.lists.find((l) => l.id === id)?.name) || m.list_inbox();

  function openTask(id: string) {
    const t = taskOf(id);
    if (!t) return;
    close();
    ws.nav.openFound(t);
  }

  function toggle(ex: Exchange, j: number, on: boolean) {
    ex.picked = on ? [...ex.picked, j] : ex.picked.filter((x) => x !== j);
  }

  /** Tasks with a ticked field, in a preview */
  const tickedTasks = (p: Preview, picks: Record<string, boolean>) =>
    p.tasks.filter((t) => t.fields.some((c) => ticked(picks, t, c, (id) => findTask(ws, id))))
      .length;

  async function apply(ex: Exchange) {
    const applied = await session.apply(ex);
    if (!applied) return;
    undoable(m.ask_changes_applied({ count: applied.tasks.length }), async () => {
      // As "Undo last Ask change" with what it ticks (a field changed since stays), and only
      // while this change is still the last one.
      await session.loadLast();
      if (session.last?.at !== applied.at) return;
      await session.startUndo();
      const n = await session.undo();
      if (n) feedbackUndone(n);
    });
  }

  function feedbackUndone(n: number) {
    feedback.note(m.ask_undone({ count: n }));
  }

  async function undo() {
    const n = await session.undo();
    if (n) feedbackUndone(n);
  }

  async function retry(ex: Exchange) {
    session.exchanges.splice(session.exchanges.indexOf(ex), 1);
    text = ex.question;
    await send();
  }
</script>

{#snippet answerPart(ex: Exchange, i: number)}
  <div class="flex flex-col gap-2" data-testid="ask-exchange">
    <p
      class="bg-fill-quiet rounded-control max-w-[85%] self-end px-3 py-2 text-sm whitespace-pre-wrap"
      data-testid="ask-question"
    >
      {ex.question}
    </p>
    {#if ex.busy}
      <p class="text-muted-foreground text-sm" data-testid="ask-busy">{m.ask_thinking()}</p>
    {:else if ex.error}
      <div class="flex flex-col items-start gap-2" data-testid="ask-error">
        <p class="text-destructive text-sm">{errorText(ex.error)}</p>
        <Button variant="outline" size="sm" onclick={() => void retry(ex)}>{m.ask_retry()}</Button>
      </div>
    {:else if ex.answer}
      {#if ex.answer.text}
        <p class="text-sm whitespace-pre-wrap" data-testid="ask-answer">{ex.answer.text}</p>
      {/if}
      {#if ex.answer.tasks.length}
        <div class="flex flex-col" data-testid="ask-tasks">
          {#each ex.answer.tasks as id (id)}
            {@const t = taskOf(id)}
            {#if t}
              <Button
                variant="ghost"
                class="h-auto justify-start gap-2 px-2 py-1.5 text-start font-normal"
                data-testid="ask-task"
                onclick={() => openTask(id)}
              >
                <span class="min-w-0 flex-1 truncate">{t.title || m.untitled()}</span>
                <span class="text-muted-foreground text-meta shrink-0">{listName(t.listId)}</span>
              </Button>
            {/if}
          {/each}
        </div>
      {/if}
      {#if ex.answer.make.length}
        <div class="flex flex-col gap-1" data-testid="ask-make">
          {#each ex.answer.make as t, j (j)}
            {@const id = `ask-make-${i}-${j}`}
            {@const people = session.seenBy(ex, t)}
            <label for={id} class="flex items-start gap-2 px-2 py-1.5 text-sm">
              <Checkbox
                {id}
                class="mt-0.5"
                disabled={ex.made.length > 0 || ex.making}
                checked={ex.picked.includes(j)}
                onCheckedChange={(on) => toggle(ex, j, on === true)}
              />
              <span class="flex min-w-0 flex-1 flex-col">
                <span data-testid="ask-make-title">{t.title}</span>
                <span class="text-muted-foreground text-meta" data-testid="ask-make-where"
                  >{[
                    listName(t.list),
                    people ? sharedText(people) : '',
                    t.date ? dayLabel(t.date) : '',
                  ]
                    .filter(Boolean)
                    .join(' · ')}</span
                >
                {#if t.note}
                  <span
                    class="text-muted-foreground text-meta break-words whitespace-pre-wrap"
                    data-testid="ask-make-note">{t.note}</span
                  >
                {/if}
              </span>
            </label>
          {/each}
          {#if ex.made.length}
            <p class="text-muted-foreground text-meta px-2" data-testid="ask-made">
              {m.ask_made({ count: ex.made.length })}
            </p>
          {:else}
            {#if ex.nowShared}
              <p class="px-2 text-sm" role="status" data-testid="ask-now-shared">
                {m.ask_now_shared()}
              </p>
            {/if}
            <Button
              size="sm"
              class="self-start"
              data-testid="ask-make-add"
              disabled={!ex.picked.length || ex.making}
              onclick={() => void session.make(ex)}
              >{m.ask_make({ count: ex.picked.length })}</Button
            >
          {/if}
        </div>
      {/if}
      {#if ex.preview}
        {@const p = ex.preview}
        <div class="flex flex-col gap-2" data-testid="ask-proposed">
          <AskChanges
            preview={p}
            bind:picks={ex.picks}
            disabled={ex.applying || ex.applied !== null}
            id={`ask-change-${i}`}
          />
          {#if ex.applied !== null}
            <p class="text-muted-foreground text-meta px-2" data-testid="ask-changes-applied">
              {m.ask_changes_applied({ count: ex.applied })}
            </p>
          {:else if p.tasks.length}
            <Button
              size="sm"
              class="self-start"
              data-testid="ask-changes-apply"
              disabled={!tickedTasks(p, ex.picks) || ex.applying}
              onclick={() => void apply(ex)}
              >{m.ask_changes_apply({ count: tickedTasks(p, ex.picks) })}</Button
            >
          {/if}
        </div>
      {/if}
    {/if}
  </div>
{/snippet}

{#snippet undoPart()}
  {#if session.undoing}
    {@const u = session.undoing}
    <div class="bg-fill-quiet rounded-surface flex flex-col gap-3 p-3" data-testid="ask-undo">
      <h3 class="px-2 text-sm font-medium">
        {m.ask_undo_title({ when: formatDateTime(new Date(session.last?.at ?? Date.now())) })}
      </h3>
      {#if u.preview.tasks.some((t) => t.fields.length)}
        <AskChanges preview={u.preview} bind:picks={u.picks} disabled={u.busy} id="ask-undo" />
      {:else}
        <p class="text-muted-foreground px-2 text-sm">{m.ask_undo_nothing()}</p>
      {/if}
      <div class="flex justify-end gap-2">
        <Button variant="ghost" onclick={() => (session.undoing = null)}
          >{m.ask_undo_cancel()}</Button
        >
        {#if u.preview.tasks.some((t) => t.fields.length)}
          <Button
            data-testid="ask-undo-apply"
            disabled={!tickedTasks(u.preview, u.picks) || u.busy}
            onclick={() => void undo()}
            >{m.ask_undo_apply({ count: tickedTasks(u.preview, u.picks) })}</Button
          >
        {/if}
      </div>
    </div>
  {:else if session.last}
    <Button
      variant="ghost"
      size="sm"
      class="self-start"
      data-testid="ask-undo-last"
      onclick={() => void session.startUndo()}>{m.ask_undo_last()}</Button
    >
  {/if}
{/snippet}

{#snippet body()}
  <div class="flex min-h-0 flex-1 flex-col gap-3" data-testid="ask">
    {#if model}
      <p class="text-muted-foreground text-meta" data-testid="ask-model">
        {m.ask_with({
          name: choice ? provider(choice.provider).name : '',
          model: choice?.model ?? '',
        })}
      </p>
    {/if}
    <div
      bind:this={scroller}
      class="-mx-1 flex min-h-24 flex-1 flex-col gap-4 overflow-y-auto px-1 py-1"
      data-sheet-scroll
    >
      {@render undoPart()}
      {#if !session.exchanges.length && !needsSetup}
        <p class="text-muted-foreground text-sm">{m.ask_intro()}</p>
      {/if}
      {#each session.exchanges as ex, i (i)}{@render answerPart(ex, i)}{/each}
      {#if session.consent}<AiConsent c={session.consent} />{/if}
    </div>
    {#if needsSetup}
      <div class="flex flex-col gap-3" data-testid="ask-setup">
        <h3 class="text-row font-semibold">{m.ask_setup_title()}</h3>
        <p class="text-muted-foreground text-sm">{m.ask_setup_text()}</p>
        <Button class="self-start" data-testid="ask-setup-open" onclick={setUp}
          >{m.ask_setup_open()}</Button
        >
      </div>
    {:else}
      <div class="flex items-end gap-2">
        <Textarea
          bind:ref={field}
          bind:value={text}
          rows={1}
          class="max-h-40 min-h-10 resize-none"
          placeholder={m.ask_placeholder()}
          aria-label={m.ask_placeholder()}
          data-testid="ask-input"
          onkeydown={onkey}
        />
        {#if touch && voice.info && (!text.trim() || voiceOn)}
          <!-- Nothing typed: the mic speaks the question ("Make tasks for the move: …"), its words
               going into the field; ↑ sends it once it's stopped (what was heard can be fixed first). -->
          <DraftVoice
            bind:this={mic}
            value={text}
            onheard={(t) => (text = t)}
            bind:listening={voiceOn}
          />
        {:else}
          <Button
            size="icon"
            aria-label={m.ask_send()}
            data-testid="ask-send"
            disabled={!text.trim() || session.busy || !!session.consent}
            onclick={() => void send()}><ArrowUp /></Button
          >
        {/if}
      </div>
    {/if}
  </div>
{/snippet}

{#if phone.current}
  <BottomSheet
    bind:open={askUi.open}
    label={m.ask_title()}
    testid="ask-sheet"
    onopened={() => field?.focus()}
  >
    <div
      class="flex max-h-[85dvh] min-h-0 flex-col gap-3 px-5 pt-1 pb-[calc(env(safe-area-inset-bottom)+1.25rem)]"
    >
      <h2 class="text-base font-semibold">{m.ask_title()}</h2>
      {@render body()}
    </div>
  </BottomSheet>
{:else}
  <Dialog.Root bind:open={askUi.open}>
    <Dialog.Content
      class="flex max-h-[85dvh] flex-col sm:max-w-xl"
      data-testid="ask-sheet"
      onOpenAutoFocus={(e) => {
        e.preventDefault();
        field?.focus();
      }}
    >
      <Dialog.Header>
        <Dialog.Title>{m.ask_title()}</Dialog.Title>
      </Dialog.Header>
      {@render body()}
    </Dialog.Content>
  </Dialog.Root>
{/if}
