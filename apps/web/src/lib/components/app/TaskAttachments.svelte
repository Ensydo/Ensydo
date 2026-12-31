<script lang="ts">
  import { addAttachment, setAttachmentDeleted } from '@ensydo/kernel';
  import { FilePick } from '#lib/components/ui/file-pick/index.js';
  import { editAttached } from '#lib/edit-attached.js';
  import { sealFile } from '#lib/file-worker.js';
  import { saving } from '#lib/saving.js';
  import { SvelteSet } from 'svelte/reactivity';
  import { app } from '#lib/app.svelte.js';
  import { fileErrorMessage, formatSize, type Attachment } from '#lib/attachments.js';
  import { m } from '#lib/i18n.js';
  import type { Task } from '#lib/tasks.js';
  import { deferred } from '#lib/undo.js';
  import AttachmentList from './AttachmentList.svelte';
  import { startUpload, uploads } from '#lib/uploads.svelte.js';
  import { pickAttachments } from '#lib/attach-source.svelte.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import { openDrawing } from '#lib/drawing/drawings.js';

  /**
   * A task's attached files (shown by AttachmentList). Files are encrypted on this device before
   * they're uploaded. The details call `pick` (the paperclip) and `add` (dropped or pasted files).
   * Pictures are edited from the viewer's Edit button (#lib/edit-attached); no note offers it
   * after attaching any more (w0R3Voru). Drawings (XHNK3oSe) open in
   * the drawing editor, only to look at for a viewer of a shared list; `draw` starts a new one.
   */
  let { task }: { task: Task } = $props();

  // None on a list's read-only page (app.guest): its files are only shown there.
  const data = (getWorkspace() as ReturnType<typeof getWorkspace> | undefined)?.data;

  let input = $state<HTMLInputElement | null>(null);
  /** What went wrong with the files just added, shown under them until the next ones */
  let errors = $state<string[]>([]);
  /** Removed, until its Undo goes */
  const hidden = new SvelteSet<string>();

  const shown = $derived(task.attachments.filter((a) => !hidden.has(a.id)));

  /** Whether files can be attached here (the server stores them) */
  export const available = () => !!app.me?.files;

  /**
   * The paperclip; `after` once the picking is over (pickAttachments). `withDrawing`: a phone's
   * sheet offers a drawing too (not from the menu's Attach tile, which has Drawing beside it).
   */
  export function pick(after?: () => void, withDrawing = true) {
    pickAttachments(input, (files) => void add(files), after, withDrawing ? draw : undefined);
  }

  /** Only looking: a viewer of a shared list */
  const viewer = () => app.spaces.find((s) => s.id === task.listId)?.role === 'viewer';

  const owner = () => ({ id: task.id, taskId: task.id, listId: task.listId });

  /** A new drawing (the paperclip's Drawing) */
  export function draw() {
    void openDrawing(owner(), null);
  }

  export async function add(files: File[]) {
    const limits = app.me?.files;
    if (!limits || !data?.reader()) return;
    // Its ID now: an upload's turn comes after the file is read and the edits before it, often
    // once the details have closed, and a closed card's `task` is gone (dldyHTzs).
    const taskId = task.id;
    // Uploads finish in any order; the files keep the order they were picked in.
    const picked = Date.now();
    await Promise.all(
      files.map(async (file, i) => {
        if (file.size > limits.maxFileBytes) {
          errors.push(
            m.attachment_too_big_size({ name: file.name, max: formatSize(limits.maxFileBytes) }),
          );
          return;
        }
        // In the shared list, not here: the upload goes on when the details close, and the
        // task's row shows it coming (c0Z8SoSs).
        const coming = startUpload(taskId, file.name, file);
        let id: string | undefined;
        try {
          const addedAt = new Date(picked + i).toISOString();
          const write = async () => {
            const sealed = await sealFile(file);
            // Long: an upload doesn't hold up other edits. A failed one says so (data.edit).
            return data.edit(
              () =>
                addAttachment(data.engine(), taskId, {
                  name: file.name,
                  type: file.type,
                  sealed,
                  addedAt,
                  onProgress: coming.progress,
                }),
              { long: true },
            );
          };
          // (A logout or the app's own reload waits for its encryption too.)
          id = await saving(write());
        } catch (err) {
          errors.push(fileErrorMessage(err));
        } finally {
          coming.done(id);
        }
      }),
    );
  }

  async function edit(a: Attachment) {
    const error = await editAttached({ id: task.id, taskId: task.id, listId: task.listId }, a);
    if (error) errors.push(error);
  }

  function remove(a: Attachment) {
    const engine = data?.reader();
    if (!data || !engine) return;
    hidden.add(a.id);
    const { id: taskId, listId } = task;
    deferred(
      m.attachment_removed(),
      async () => {
        const removed = await data.edit(async () => {
          await setAttachmentDeleted(data.engine(), taskId, a.id, new Date().toISOString());
          return true;
        });
        hidden.delete(a.id);
        if (!removed) return;
        // Best effort: if it fails, the sync's daily sweep deletes it (deleteRemovedFiles).
        await engine.files.delete(listId, a.id).catch(() => undefined);
      },
      () => hidden.delete(a.id),
    );
  }
</script>

<FilePick
  bind:ref={input}
  multiple
  data-testid="attach-input"
  onchange={(e) => {
    const files = [...(e.currentTarget.files ?? [])];
    e.currentTarget.value = '';
    void add(files);
  }}
/>
<!-- Files on their way: picked here, added with a new task, or shared from another app. -->
{#if app.guest}
  <!-- A list's read-only page: only shown (drawings open to look at, AttachmentList). -->
  <AttachmentList attachments={shown} listId={task.listId} />
{:else}
  <AttachmentList
    attachments={shown}
    listId={task.listId}
    textOf={task.id}
    onremove={remove}
    onedit={(a) => void edit(a)}
    ondraw={(a) => void openDrawing(owner(), a, viewer())}
    uploading={uploads.get(task.id) ?? []}
  />
{/if}
{#each errors as error, i (i)}
  <p class="text-destructive text-sm" role="alert" data-testid="attach-error">{error}</p>
{/each}
