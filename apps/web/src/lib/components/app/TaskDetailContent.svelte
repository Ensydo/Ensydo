<script lang="ts">
  import { named } from '#lib/named.js';
  import { untrack } from 'svelte';
  import { TASK_CHECKBOX } from '#lib/checkbox.js';
  import { isApart } from '@ensydo/kernel';
  import { m } from '#lib/i18n.js';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import Plus from '@lucide/svelte/icons/plus';
  import { Checkbox } from '#lib/components/ui/checkbox/index.js';
  import { FilePick } from '#lib/components/ui/file-pick/index.js';
  import { InlineField } from '#lib/components/ui/inline-field/index.js';
  import MarkdownEditor from './LazyMarkdownEditor.svelte';
  import ChecklistEditor from './ChecklistEditor.svelte';
  import TaskCheckbox from './TaskCheckbox.svelte';
  import { app } from '#lib/app.svelte.js';
  import TaskComments from './TaskComments.svelte';
  import TaskAttachments from './TaskAttachments.svelte';
  import AttachmentList from './AttachmentList.svelte';
  import TitleText from './TitleText.svelte';
  import { localAttachment, type Attachment } from '#lib/attachments.js';
  import { editLocal } from '#lib/edit-attached.js';
  import { feedback } from '#lib/feedback.svelte.js';
  import type { DetailProps } from '#lib/task-detail/props.js';
  import type { DetailState } from '#lib/task-detail/state.svelte.js';
  import type { EditBuffer } from '#lib/task-detail/edit-buffer.svelte.js';
  import type { ChecklistMode } from '#lib/task-detail/checklist.svelte.js';
  import { stepDrafts } from '#lib/ai/step-drafts.svelte.js';

  /**
   * What a task's details hold (TaskDetail): the description (or checklist), subtasks, files and
   * comments.
   */
  let {
    p,
    d,
    edit,
    checklist,
  }: {
    p: DetailProps;
    d: DetailState;
    edit: EditBuffer;
    checklist: ChecklistMode;
  } = $props();

  /**
   * A subtask in another section than this task is shown there (3sjHeZGe): its section's name
   * beside it here, by subtask.
   */
  const awayIn = $derived.by(() => {
    const sections = p.lists.find((l) => l.id === p.task.listId)?.sections ?? [];
    const known = new Set(sections.map((s) => s.id));
    const nameOf = (id: string | null) => {
      const section = sections.find((s) => s.id === id);
      return section ? section.name || m.untitled() : m.no_section();
    };
    return new Map(
      p.subtasks.flatMap((sub) =>
        isApart(sub, p.task, known) ? [[sub.id, nameOf(sub.section)] as const] : [],
      ),
    );
  });

  /** The task's list, named where its subtasks say they show there too */
  const listName = $derived(p.lists.find((l) => l.id === p.task.listId)?.name || m.untitled());

  /** Suggest steps' drafts (a9p7Ewvq) for this task: they show under its subtasks */
  const steps = $derived(!!p.onaddsubtask && !!stepDrafts[p.task.id]);

  /** A mouse button or pen held down right now (the subtask field's blur waits for its end;
   * a touch moves the focus only once the finger is up) */
  let pressing = false;

  /** A draft's files, shown as an added task's are */
  const draftFiles = $derived((p.files ?? []).map(localAttachment));

  /** Edits a draft's picture: the edited copy is the one it's added with, Undo swaps back. */
  async function editDraft(a: Attachment) {
    const old = p.files?.[draftFiles.indexOf(a)];
    if (!old) return;
    const now = await editLocal(old);
    if (!now) return;
    p.onrefile?.(old, now);
    feedback.undoable(m.picture_edited(), () => p.onrefile?.(now, old));
  }
</script>

{#snippet checklistHeading(inset: boolean)}
  <!-- A heading like the subtasks' and comments', so the lines read apart from the description
       above them; inset like the lines on a read-only link. -->
  <h3 class={['text-muted-foreground mt-4 pb-1 text-xs font-medium', inset && 'px-1']}>
    {m.checklist()}
    {#if p.task.checklist.length}
      <span class="text-primary tabular-nums" data-testid="checklist-count"
        >{p.task.checklist.filter((i) => i.done).length}/{p.task.checklist.length}</span
      >
    {/if}
  </h3>
{/snippet}

{#snippet readonlyText()}
  <!-- Only to read (a read-only link): the description as the editor shows it, the checklist's
       lines with their boxes only shown. -->
  {#if p.task.body.trim()}
    <MarkdownEditor
      class={['shrink-0', p.rowTitle ? 'mt-1.5' : 'mt-1'].join(' ')}
      value={p.task.body}
      label={d.note ? m.note() : m.description()}
      readonly
    />
  {/if}
  {#if p.task.checklistMode && !d.note && p.task.checklist.length}
    {@render checklistHeading(true)}
    <ul class="flex flex-col" data-testid="detail-checklist">
      {#each p.task.checklist as item (item.id)}
        <li class="flex items-start gap-2.5 px-1 py-1 text-sm">
          <span class="flex h-5 shrink-0 items-center">
            <TaskCheckbox mark checked={!!item.done} class={TASK_CHECKBOX} />
          </span>
          <span
            class={[
              'min-w-0 flex-1 wrap-anywhere',
              item.done && 'text-muted-foreground line-through',
            ]}><TitleText title={item.text} /></span
          >
        </li>
      {/each}
    </ul>
  {/if}
{/snippet}

{#snippet content()}
  {#if p.readonly}
    {@render readonlyText()}
  {:else}
    <MarkdownEditor
      bind:editor={d.descriptionEditor}
      late={!d.describeNow}
      class={[
        // shrink-0: in the scrolling column a min-height would let it shrink below its text,
        // which then runs over the comments.
        'shrink-0',
        // Open in place, the title is only a step bigger than the text (openTitle): the
        // text is a little apart, so the two don't run together. Its colour is the sheet's, not a
        // lighter shade (jR1eIPxf).
        p.rowTitle ? 'mt-1.5' : 'mt-1',
        // With a checklist, the description is usually empty: one line.
        p.task.checklistMode ? 'min-h-0' : p.inline ? 'min-h-6' : 'min-h-12',
      ].join(' ')}
      value={edit.body}
      placeholder={d.note
        ? m.note_placeholder()
        : p.task.checklistMode
          ? m.checklist_note_placeholder()
          : m.description_placeholder()}
      label={d.note ? m.note() : m.description()}
      onfinish={edit.finish}
      onchange={(md) => {
        edit.body = md;
        edit.queue({ body: edit.body });
      }}
      onfocus={() => (edit.editing = 'body')}
      onblur={() => {
        edit.flush();
        // Right after (see MarkdownEditor); focus may be in the title by then.
        queueMicrotask(() => {
          if (edit.editing === 'body') edit.editing = null;
        });
      }}
    />
    {#if p.task.checklistMode && !d.note}
      {@render checklistHeading(false)}
      <div>
        <ChecklistEditor
          taskId={p.task.id}
          formerIds={p.task.formerIds}
          items={p.task.checklist}
          onchange={checklist.changeLine}
          ondelete={checklist.deleteLine}
        />
      </div>
    {/if}
  {/if}
  {#if (p.onaddsubtask || p.readonly) && !p.draft && !d.note && (p.subtasks.length || d.addingSubtask || steps)}
    <section class="mt-4 flex flex-col gap-0.5" aria-label={m.subtasks()}>
      <!-- Told apart from the checklist (Qa09AQO3, option B): the heading says they're tasks of
           their own, in the list too, and they sit on a surface of their own. -->
      {#if p.subtasks.length}
        <h3
          class="text-muted-foreground flex flex-wrap items-baseline gap-x-2 px-1 pb-1 text-xs font-medium"
        >
          <span
            >{m.subtasks()}
            <span class="text-primary tabular-nums"
              >{p.subtasks.filter((s) => s.completedAt).length}/{p.subtasks.length}</span
            ></span
          >
          <span class="text-subtle-foreground font-normal" data-testid="subtasks-own"
            >{m.subtasks_own({ list: listName })}</span
          >
        </h3>
      {/if}
      <div
        class={[
          'flex flex-col',
          (p.subtasks.length || d.addingSubtask) && 'bg-muted/60 -mx-1 rounded-lg p-1',
        ]}
      >
        <ul data-testid="detail-subtasks">
          {#each p.subtasks as sub (sub.id)}
            <li class="hover:bg-accent group/sub flex items-start gap-2.5 rounded-sm px-1 py-1">
              <span class="flex h-5 shrink-0 items-center">
                {#if p.readonly}
                  <TaskCheckbox mark checked={!!sub.completedAt} class={TASK_CHECKBOX} />
                {:else}
                  <Checkbox
                    bind:checked={
                      () => !!sub.completedAt, (v) => p.ontogglesubtask?.(sub, v === true)
                    }
                    aria-label={named(
                      sub.completedAt ? m.mark_not_done() : m.mark_done(),
                      sub.title,
                    )}
                    class={TASK_CHECKBOX}
                  />
                {/if}
              </span>
              <button
                type="button"
                class={[
                  'flex min-w-0 flex-1 items-start gap-1 text-left text-sm',
                  sub.completedAt && 'text-muted-foreground',
                ]}
                onclick={() => {
                  edit.flush();
                  p.onopen?.(sub.id);
                }}
              >
                <span class="line-clamp-12 min-w-0 flex-1 wrap-anywhere">
                  {sub.title || m.untitled()}
                </span>
                {#if awayIn.has(sub.id)}
                  <span
                    class="text-muted-foreground mt-px max-w-32 shrink-0 truncate text-xs"
                    data-testid="detail-subtask-section">{awayIn.get(sub.id)}</span
                  >
                {/if}
                <!-- It's a task of its own: it opens, unlike a checklist item. -->
                <ChevronRight
                  class="text-subtle-foreground group-hover/sub:text-muted-foreground mt-0.5 size-4 shrink-0"
                  aria-hidden="true"
                />
              </button>
            </li>
          {/each}
        </ul>
        {#if p.onaddsubtask && (d.addingSubtask || p.subtasks.length)}
          <form
            class="flex items-center gap-2.5 px-1"
            onsubmit={(e) => {
              e.preventDefault();
              d.addTypedSubtask();
            }}
          >
            <Plus class="text-primary size-4 shrink-0" />
            <InlineField
              data-testid="subtask-add"
              size="row"
              placeholder={m.add_subtask()}
              aria-label={m.add_subtask()}
              enterkeyhint="done"
              bind:value={d.newSubtask}
              bind:ref={d.subtaskInput}
              onblur={() => {
                // Left without Enter (another field, Save, a tap outside): added, as the title is
                // kept. Not when the window lost focus (another app or tab): typing goes on there
                // on return, and closing or hiding the page adds it then (state.svelte.ts).
                if (!document.hasFocus()) return;
                const keep = () => {
                  d.addTypedSubtask();
                  queueMicrotask(() => {
                    if (!d.newSubtask.trim()) d.addingSubtask = false;
                  });
                };
                // Left by a press (a click on another row): added once the press is over, so the
                // new subtask's row doesn't push the rows down under the pointer mid-click. (Gone
                // meanwhile, by a switch or a close: it was added for its task then.)
                // Untracked: the browser also says so in the middle of an update that takes the
                // field off the page, where Svelte refuses a change of state otherwise.
                if (!pressing) return untrack(keep);
                const done = new AbortController();
                const after = () => {
                  done.abort();
                  setTimeout(keep);
                };
                window.addEventListener('pointerup', after, { signal: done.signal });
                window.addEventListener('pointercancel', after, { signal: done.signal });
              }}
            />
          </form>
        {/if}
      </div>
      {#if steps}
        {#await import('./StepDrafts.svelte') then { default: StepDrafts }}
          <StepDrafts task={p.task} />
        {/await}
      {/if}
    </section>
  {/if}
  {#if !p.draft}
    <TaskAttachments bind:this={d.attachments} task={p.task} />
  {:else if app.me?.files}
    <FilePick
      bind:ref={d.draftInput}
      multiple
      data-testid="draft-attach-input"
      onchange={(e) => {
        const picked = [...(e.currentTarget.files ?? [])];
        e.currentTarget.value = '';
        d.attach(picked);
      }}
    />
    <!-- As an added task's (kd9MZyzq): previews, the viewer, Edit; attached once it's added. -->
    <AttachmentList
      attachments={draftFiles}
      listId={p.task.listId}
      onremove={(a) => p.onunfile?.(draftFiles.indexOf(a))}
      onedit={(a) => void editDraft(a)}
    />
  {/if}
  <!-- The room down to the comments belongs to the description: a click there writes on. -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class={[
      'min-h-4',
      !p.readonly && 'cursor-text',
      p.ondone ? 'min-h-6' : p.inline || p.readonly ? '' : 'flex-1',
    ]}
    data-testid="description-rest"
    onmousedown={p.readonly ? undefined : d.writeOn}
  ></div>
  {#if !p.draft}
    <TaskComments
      bind:this={d.comments}
      task={p.task}
      composer={d.members.length > 1 && !p.readonly && !d.note}
      pinLatest={!p.inline}
      stickAlways={!(p.inline && p.touch)}
      surface={p.inline ? 'bg-background dark:bg-card' : p.touch ? 'bg-popover' : 'bg-background'}
    />
  {/if}
{/snippet}

<svelte:window
  onpointerdowncapture={(e) => (pressing = e.pointerType !== 'touch')}
  onpointerupcapture={() => (pressing = false)}
  onpointercancelcapture={() => (pressing = false)}
/>

{@render content()}
