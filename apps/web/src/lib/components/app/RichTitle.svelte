<script lang="ts">
  import { oneLine } from '#lib/one-line.js';
  import { untrack } from 'svelte';
  import type { HTMLAttributes } from 'svelte/elements';
  import { m } from '#lib/i18n.js';
  import { LINK_REST_MS, titleParts, type TitlePart } from '#lib/links.js';
  import { openLink } from '#lib/open.js';
  import { touchOnly } from '#lib/pointer.js';
  import { bareLink, taskChip, taskLinkCode } from '#lib/task-links.svelte.js';

  /**
   * A title with links in it, edited as it's shown (FasfJFiE): the text around the links is typed
   * into, a link stays its text, one piece (Backspace takes it whole), and is changed through its
   * menu (`onlink`, the details' LinkMenu: resting the mouse on it, or a tap on a touch screen; a
   * click with the mouse opens it, 8soyYMrN). Written as
   * Markdown, it showed `[text](address)` while edited: the title grew when clicked into and shrank
   * when left, so the click on a button below that left it landed outside the card and closed it.
   */
  let {
    value = $bindable(),
    el = $bindable(null),
    onlink,
    onopen,
    oninput,
    class: cls = '',
    ...rest
  }: {
    value: string;
    el?: HTMLElement | null;
    /** A link tapped (`hover`: the mouse rested on it) */
    onlink: (part: Required<TitlePart>, at: DOMRect, hover: boolean) => void;
    /** A link opened by a click (its menu, shown for the mouse resting there, goes) */
    onopen?: () => void;
    oninput?: () => void;
    class?: string;
  } & Omit<HTMLAttributes<HTMLDivElement>, 'oninput'> = $props();

  /** The title the field's contents say, as last written there or put in */
  let written: string | null = null;
  /** Left: the contents are drawn again (a link typed as text shows as one) */
  let left = $state(0);

  /** The title as the field's contents write it: a link as written in the title */
  function read(node: Node): string {
    let out = '';
    for (const c of node.childNodes) {
      if (c instanceof HTMLElement && c.dataset.raw !== undefined) out += c.dataset.raw;
      else if (c instanceof HTMLBRElement) out += ' ';
      else if (c.nodeType === Node.TEXT_NODE) out += c.textContent ?? '';
      else out += read(c);
    }
    return out.replace(/[\n\u00a0]/g, ' ');
  }

  /** Where the link `a` is written in the title */
  function partOf(a: HTMLElement): Required<TitlePart> {
    const range = document.createRange();
    range.selectNodeContents(el!);
    range.setEndBefore(a);
    const before = document.createElement('div');
    before.append(range.cloneContents());
    const from = read(before).length;
    return {
      text: a.dataset.text!,
      href: a.getAttribute('href')!,
      from,
      to: from + a.dataset.raw!.length,
    };
  }

  // The contents from the title, unless they're what wrote it (rebuilt, the cursor would go).
  // Task chips' titles are read here too: a chip whose task changed is redrawn, unless being
  // typed in.
  $effect(() => {
    const node = el;
    if (!node) return;
    const nodes = titleParts(value).map((part) => {
      if (!part.href) return document.createTextNode(part.text);
      const raw = value.slice(part.from, part.to);
      const a = document.createElement('a');
      a.href = part.href;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.contentEditable = 'false';
      a.dataset.testid = 'title-link';
      a.dataset.raw = raw;
      a.dataset.text = part.text;
      const code = taskLinkCode(part.href);
      if (code) {
        const chip = taskChip(code, m.untitled());
        a.className = 'task-link-anchor';
        const span = document.createElement('span');
        span.className = 'task-link';
        span.dataset.state = chip.state;
        span.title = chip.label;
        span.textContent = bareLink(part.text, part.href) ? chip.label : part.text;
        a.append(span);
      } else {
        a.className =
          'text-link underline decoration-current/40 underline-offset-2 hover:decoration-current';
        a.textContent = part.text;
      }
      return a;
    });
    void left;
    untrack(() => {
      // Typed in: the contents wrote the title.
      if (written === value && document.activeElement === node) return;
      node.replaceChildren(...nodes);
      written = value;
    });
  });
  function changed() {
    written = value = read(el!);
    oninput?.();
  }

  /** The link under the mouse, its menu shown once it rests there */
  let resting: ReturnType<typeof setTimeout> | undefined;
  $effect(() => () => clearTimeout(resting));
</script>

<!-- A click opens a link (a link to a task opens the task); a tap on a touch screen, with no mouse
     to rest on it, opens its menu instead. -->
<div
  bind:this={el}
  contenteditable="true"
  role="textbox"
  tabindex="0"
  aria-multiline="false"
  class="whitespace-pre-wrap outline-none {cls}"
  {...rest}
  oninput={changed}
  onfocusout={() => left++}
  onbeforeinput={(e) => {
    // One line of plain text: no breaks, no bold or italics.
    if (/^(insertParagraph|insertLineBreak|format)/.test(e.inputType)) e.preventDefault();
  }}
  onpaste={(e) => {
    e.preventDefault();
    const text = oneLine(e.clipboardData?.getData('text/plain') ?? '');
    if (text) document.execCommand('insertText', false, text);
  }}
  ondrop={(e) => {
    const text = e.dataTransfer?.getData('text/plain');
    if (!text || e.dataTransfer?.types.includes('Files')) return;
    e.preventDefault();
    const at = document.caretPositionFromPoint?.(e.clientX, e.clientY);
    if (at) getSelection()?.collapse(at.offsetNode, at.offset);
    document.execCommand('insertText', false, oneLine(text));
  }}
  onpointerdown={(e) => {
    if ((e.target as Element).closest('a')) e.stopPropagation();
  }}
  onmousedown={(e) => {
    // The focus stays: pressed into the link (focusable), the field was left, which draws it
    // again (`left`), and the link pressed was gone by the press's end, so no click (8soyYMrN).
    if ((e.target as Element).closest('a')) e.preventDefault();
  }}
  onclick={(e) => {
    const a = (e.target as Element).closest<HTMLAnchorElement>('a[data-raw]');
    if (!a) return;
    e.preventDefault();
    e.stopPropagation();
    clearTimeout(resting);
    if (taskLinkCode(a.href) || !touchOnly()) {
      onopen?.();
      void openLink(a.href);
    } else onlink(partOf(a), a.getBoundingClientRect(), false);
  }}
  onpointerover={(e) => {
    const a = (e.target as Element).closest<HTMLAnchorElement>('a[data-raw]');
    if (!a || e.pointerType !== 'mouse' || taskLinkCode(a.href)) return;
    clearTimeout(resting);
    resting = setTimeout(() => {
      if (a.isConnected && a.matches(':hover')) onlink(partOf(a), a.getBoundingClientRect(), true);
    }, LINK_REST_MS);
  }}
  onpointerout={(e) => {
    if ((e.target as Element).closest('a[data-raw]')) clearTimeout(resting);
  }}
></div>
