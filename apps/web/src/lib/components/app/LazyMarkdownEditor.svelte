<script lang="ts">
  import {
    loadMarkdownEditor,
    markdownEditor,
    type MarkdownEditorProps,
  } from '#lib/markdown-editor.svelte.js';
  import { m } from '#lib/i18n.js';
  import { diagrams } from '#lib/diagrams.js';
  import { markdownLite } from '#lib/markdown-lite.js';
  import { taskChip, taskLinkCode } from '#lib/task-links.svelte.js';
  import { cn } from '#lib/utils.js';
  import { afterFirstFrame } from '#lib/calm.js';
  import { untrack } from 'svelte';

  /**
   * MarkdownEditor, loaded on demand; until then its text shown as the editor will show it, in its
   * place and size (markdown-lite.ts), so nothing below moves when the editor comes.
   *
   * (Calm showed that stand-in while every card opened, the editor once nothing moved: ~70 ms
   * sooner to a phone's first frame, but long descriptions' lines moved when the editor came.)
   */
  let {
    editor = $bindable(null),
    later = false,
    ...rest
  }: MarkdownEditorProps & {
    /**
     * The editor built after the tap's first frame, the stand-in below shown in that frame: a
     * list's empty notes, built anew with every list opened (~135 ms of a desktop's list switch
     * at 4× CPU, 6qxV6akX; docs/development.md#a-tap-does-only-its-first-frame). Only empty: a
     * long text's lines may sit a little differently in the editor (above).
     */
    later?: boolean;
  } = $props();
  const deferred = untrack(() => later);
  let due = $state(!deferred);
  if (deferred) void afterFirstFrame(() => (due = true));

  const Editor = $derived(markdownEditor());

  const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
  /** Pasted links to tasks as their chips (task-links), as the editor will show them */
  const withTaskLinks = (html: string) =>
    html.replace(/<a>(https?:\/\/[^<&]+)<\/a>/g, (whole, url: string) => {
      const code = taskLinkCode(url);
      if (!code) return whole;
      const chip = taskChip(code, m.untitled());
      const label = chip.label.replace(/[&<>"]/g, (c) => ESC[c]!);
      return `<a><span class="task-link" data-state="${chip.state}" title="${label}">${label}</span></a>`;
    });
  const lite = $derived(withTaskLinks(markdownLite(rest.value ?? '', rest.placeholder)));
  if (!markdownEditor()) void loadMarkdownEditor();
</script>

{#if Editor && due}
  <Editor bind:editor {...rest} />
{:else}
  <div
    class={cn('markdown-editor min-w-0', rest.class)}
    onpointerdown={() => {
      if (!markdownEditor()) void loadMarkdownEditor();
    }}
    role="presentation"
  >
    <!-- eslint-disable-next-line svelte/no-at-html-tags -- markdown-lite escapes everything -->
    <div class="tiptap" {@attach diagrams}>{@html lite}</div>
  </div>
{/if}
