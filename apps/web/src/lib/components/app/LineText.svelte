<script lang="ts">
  import { tick } from 'svelte';
  import { LINK_REST_MS, titleParts, type TitlePart, type WrittenLink } from '#lib/links.js';
  import { restOn } from '#lib/mouse-rest.js';
  import { openLink } from '#lib/open.js';
  import { touchOnly } from '#lib/pointer.js';
  import { taskLinkCode } from '#lib/task-links.svelte.js';
  import LinkMenu from './LinkMenu.svelte';
  import TitleText from './TitleText.svelte';

  /**
   * A checklist line's text as it's read, its links as any other on the card (T31YgrjM): tapped on a
   * touch screen, or with Enter, one shows its menu; the mouse resting on it shows it below it; a
   * click opens it. A link to a task opens the task. Without `onrelink` (only to read) the menu
   * offers to open and copy.
   */
  let {
    text,
    onrelink,
  }: {
    text: string;
    /** The menu's Edit (the link's new text and address) and Remove (no address: its text stays) */
    onrelink?: (link: WrittenLink, text: string, href?: string) => void;
  } = $props();

  let holder = $state<HTMLElement | null>(null);
  let menu = $state<{
    part: Required<TitlePart>;
    raw: string;
    /** Which of the text's links */
    nth: number;
    at: DOMRect;
    /** Shown for the mouse resting on it */
    hover: boolean;
    /** Opened with a key: the focus goes in, and back to the link */
    keys: boolean;
  } | null>(null);

  /** Calls off the mouse's rest on a link */
  let resting: (() => void) | undefined;
  $effect(() => () => resting?.());

  const linkOf = (e: Event) => (e.target as Element).closest<HTMLAnchorElement>('a[href]');
  const links = () => [...(holder?.querySelectorAll<HTMLAnchorElement>('a[href]') ?? [])];

  function show(a: HTMLAnchorElement, how: 'hover' | 'keys' | 'tap') {
    const nth = links().indexOf(a);
    const part = titleParts(text).filter((p) => p.href)[nth] as Required<TitlePart> | undefined;
    if (!part) return;
    menu = {
      part,
      raw: text.slice(part.from, part.to),
      nth,
      at: a.getBoundingClientRect(),
      hover: how === 'hover',
      keys: how === 'keys',
    };
  }

  function onclick(e: MouseEvent) {
    const a = linkOf(e);
    if (!a) return;
    // (The second click of a double click: the first did it)
    if (e.detail > 1) return;
    resting?.();
    menu = null;
    // (A key's click counts none.)
    const keys = e.detail === 0;
    // (A finger leaves no focus on it, which would show the line's x.)
    if (touchOnly() && !keys) a.blur();
    if (taskLinkCode(a.href) || (!touchOnly() && !keys)) void openLink(a.href);
    else show(a, keys ? 'keys' : 'tap');
  }

  function done(change?: () => void) {
    if (!menu) return;
    const { nth, keys } = menu;
    menu = null;
    change?.();
    if (!keys) return;
    // Back to the link, or to the line's box if that was the link's end.
    const line = holder?.closest('li');
    void tick().then(() => {
      const again = line?.querySelectorAll<HTMLElement>('a[href]')[nth];
      (again ?? line?.querySelector<HTMLElement>('[role=checkbox]'))?.focus();
    });
  }
  function relink(to: string, href?: string) {
    const { part, raw } = menu!;
    done(() => onrelink?.({ raw, from: part.from }, to, href));
  }
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<span
  bind:this={holder}
  {onclick}
  onclickcapture={(e) => {
    // (Ctrl/⌘ or Shift: what they do on any link, a new tab or window; nothing of the line's.)
    if (linkOf(e) && (e.ctrlKey || e.metaKey || e.shiftKey)) e.stopPropagation();
  }}
  onpointerdown={() => resting?.()}
  onpointerover={(e) => {
    const a = linkOf(e);
    if (!a || e.pointerType !== 'mouse' || e.buttons || taskLinkCode(a.href)) return;
    resting?.();
    resting = restOn(e, a, LINK_REST_MS, () => {
      if (!menu) show(a, 'hover');
    });
  }}
  onpointerout={(e) => {
    if (linkOf(e)) resting?.();
  }}><TitleText title={text} linksOpen={false} /></span
>
{#if menu}
  {#key menu}
    <LinkMenu
      href={menu.part.href}
      text={menu.part.text}
      at={menu.at}
      hover={menu.hover}
      keys={menu.keys}
      onopen={() => {
        const { href } = menu!.part;
        done();
        void openLink(href);
      }}
      onsave={onrelink && relink}
      onremove={onrelink && (() => relink(menu!.part.text))}
      onclose={() => done()}
    />
  {/key}
{/if}
