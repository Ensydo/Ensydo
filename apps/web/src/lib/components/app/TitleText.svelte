<script lang="ts">
  import { m } from '#lib/i18n.js';
  import { titleParts, type TitlePart } from '#lib/links.js';
  import { openLink } from '#lib/open.js';
  import { bareLink, taskChip, taskLinkCode } from '#lib/task-links.svelte.js';

  /**
   * A task title with its links clickable (Markdown links show their text). A link to another
   * task is a chip with that task's title (task-links), and opens it here. With `onlink`, a
   * click on any other link goes there instead of opening it (the details' LinkMenu). With
   * `linksOpen` false, a click on a link is the click of what holds the title (a phone's row: a
   * tap anywhere on it opens the task, 9nnzFzh1).
   */
  let {
    title,
    onlink,
    linksOpen = true,
  }: {
    title: string;
    onlink?: (part: Required<TitlePart>, at: DOMRect) => void;
    linksOpen?: boolean;
  } = $props();
  const parts = $derived(
    titleParts(title).map((part) => {
      const code = part.href ? taskLinkCode(part.href) : null;
      return { ...part, code, bare: !!code && bareLink(part.text, part.href!) };
    }),
  );
</script>

<!-- External links: nothing for the router to resolve. -->
<!-- eslint-disable svelte/no-navigation-without-resolve -->
{#each parts as part, i (i)}{#if part.href}<a
      href={part.href}
      target="_blank"
      rel="noopener noreferrer"
      class={part.code
        ? 'task-link-anchor'
        : 'text-link underline decoration-current/40 underline-offset-2 hover:decoration-current'}
      data-testid="title-link"
      onpointerdown={(e) => linksOpen && e.stopPropagation()}
      onclick={(e) => {
        e.preventDefault();
        if (!linksOpen) return;
        // Opens the link, not the task.
        e.stopPropagation();
        if (onlink && !part.code)
          onlink(part as Required<TitlePart>, e.currentTarget.getBoundingClientRect());
        else void openLink(part.href!);
      }}
      >{#if part.code}{@const chip = taskChip(part.code, m.untitled())}<span
          class="task-link"
          data-state={chip.state}
          title={chip.label}>{part.bare ? chip.label : part.text}</span
        >{:else}{part.text}{/if}</a
    >{:else}{part.text}{/if}{/each}
