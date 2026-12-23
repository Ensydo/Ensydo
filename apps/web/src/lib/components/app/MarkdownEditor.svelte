<script lang="ts" module>
  import { Editor, getMarkRange } from '@tiptap/core';
  import { Selection } from '@tiptap/pm/state';
  import { withoutTrailingLine } from '#lib/markdown-lite.js';
  import { splitBlock } from '@tiptap/pm/commands';
  import { flushSync, untrack } from 'svelte';
  import { Placeholder } from '@tiptap/extensions';
  import { cn } from '#lib/utils.js';
  import { LINK_REST_MS, safeHref } from '#lib/links.js';
  import { openLink } from '#lib/open.js';
  import { touchOnly } from '#lib/pointer.js';
  import { m } from '#lib/i18n.js';
  import { afterMotion, calm } from '#lib/calm.js';
  import { redrawTaskLinks, TaskLinkMarks } from '#lib/task-link-marks.js';
  import { TrailingLine, withoutTrailingLine as withoutKeptLine } from '#lib/trailing-line.js';
  import { LinkTitles } from '#lib/link-title-marks.js';
  import { linkTitlesOn } from '#lib/link-titles.js';
  import { SafeCodeBlock } from '#lib/safe-markdown.js';
  import { MarkdownPaste, markdownSchema, ownMarkdown } from '#lib/markdown-schema.js';
  import { DiagramCodeBlock } from '#lib/diagram-node-view.svelte.js';
  import { markdownWriter } from '#lib/markdown-writer.js';
  import { diagrams } from '#lib/diagrams.js';
  import { app } from '#lib/app.svelte.js';
  import { setStaticRenderer } from '#lib/markdown-editor.svelte.js';
  import { bareLink, taskChip, taskLinkCode, taskLinksVersion } from '#lib/task-links.svelte.js';
  import LinkMenu from './LinkMenu.svelte';

  /**
   * Read only, the Markdown is shown as HTML made by one shared editor that's never shown:
   * a list of comments would otherwise build an editor each, which holds up opening the task.
   */
  let shared: Editor | null = null;
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- a cache, not state
  const rendered = new Map<string, string>();
  function staticHtml(markdown: string): string {
    const hit = rendered.get(markdown);
    if (hit !== undefined) return hit;
    shared ??= new Editor({
      editable: false,
      extensions: extensionsFor({ readonly: true, placeholder: () => '' }),
    });
    shared.commands.setContent(markdown, { contentType: 'markdown', emitUpdate: false });
    // Links only to the web and mail (as when they're clicked), opened in the system's browser.
    const tpl = document.createElement('template');
    tpl.innerHTML = shared.getHTML();
    for (const a of tpl.content.querySelectorAll('a')) {
      const href = safeHref(a.getAttribute('href') ?? '');
      if (href) a.setAttribute('href', href);
      else a.removeAttribute('href');
    }
    // A checklist's boxes are shown, not ticked here.
    for (const box of tpl.content.querySelectorAll('input')) box.setAttribute('disabled', '');
    const html = tpl.innerHTML;
    // The oldest made goes (those made ahead, markdown-editor.svelte.ts `renderAhead`, mustn't
    // take the place of all the others).
    if (rendered.size >= 500) rendered.delete(rendered.keys().next().value!);
    rendered.set(markdown, html);
    return html;
  }
  setStaticRenderer(staticHtml);

  /**
   * Links to tasks as chips with their titles (task-links), done on every showing: the titles
   * change, the cache above doesn't. Reactive, read in the template. `asEditor`: a pasted link
   * (its text is its address) as the editor draws it (task-link-marks.ts: its address shrunk to
   * nothing, the title after it), so a stand-in breaks its lines where the editor will.
   */
  function withTaskLinks(html: string, asEditor = false): string {
    if (!html.includes('/t/')) return html;
    const tpl = document.createElement('template');
    tpl.innerHTML = html;
    let any = false;
    for (const a of tpl.content.querySelectorAll('a[href]')) {
      const href = a.getAttribute('href')!;
      const code = taskLinkCode(href);
      if (!code) continue;
      any = true;
      const chip = taskChip(code, m.untitled());
      const span = document.createElement('span');
      span.className = 'task-link';
      span.dataset.state = chip.state;
      span.title = chip.label;
      const bare = bareLink(a.textContent ?? '', href);
      if (bare && asEditor) {
        span.classList.add('task-link-bare');
        span.dataset.title = chip.label;
        span.append(...a.childNodes);
      } else if (bare) span.textContent = chip.label;
      else span.append(...a.childNodes);
      a.replaceChildren(span);
    }
    return any ? tpl.innerHTML : html;
  }

  function extensionsFor({
    readonly,
    placeholder,
  }: {
    readonly: boolean;
    placeholder: () => string;
  }) {
    return [
      ...markdownSchema({ readonly }),
      // Editing: ```mermaid as its diagram (Wg6OcCgl); read only, diagrams.ts after it's shown.
      readonly ? SafeCodeBlock : DiagramCodeBlock,
      Placeholder.configure({ placeholder }),
      ownMarkdown(),
      ...(readonly
        ? []
        : [
            MarkdownPaste,
            TaskLinkMarks,
            TrailingLine,
            // Links typed or pasted get their page's title (u16iJLeB).
            LinkTitles.configure({
              enabled: () => linkTitlesOn(app.synced.linkTitles.current, !!app.me),
              skip: (href) => !!taskLinkCode(href),
            }),
          ]),
    ];
  }
</script>

<script lang="ts">
  /**
   * The description: Markdown, edited as formatted text. Markdown typed in turns into formatting
   * as you go (`**bold**`, `# `, `- `, `- [ ] `, `[text](url)`), and so does Markdown pasted in
   * (markdown-schema.ts). There are no formatting buttons. Links open on click (with the mouse resting on one, or a
   * tap on a touch screen, its menu shows); plain URLs become links. A click on
   * the empty part of the area (it may be taller than the text) puts the cursor at the end.
   */
  let {
    value,
    placeholder = '',
    label,
    class: className = '',
    onchange,
    onfocus,
    onblur,
    readonly = false,
    onsubmit,
    onfinish,
    oncancel,
    late = false,
    editor = $bindable(null),
  }: {
    /** Markdown */
    value: string;
    /** Shown, not edited (links still open) */
    readonly?: boolean;
    placeholder?: string;
    label: string;
    class?: string;
    onchange?: (markdown: string) => void;
    onfocus?: () => void;
    onblur?: () => void;
    /**
     * A short text that's sent (a comment): Enter sends it, unless in a list or code (where it
     * goes on), or on a touch screen (a new line: the send button sends); Ctrl/⌘+Enter always.
     * Shift+Enter starts a new paragraph.
     */
    onsubmit?: () => void;
    /** Ctrl/⌘+Enter in a longer text (a description): the caller is done with it; Enter stays as is. */
    onfinish?: () => void;
    /** Escape (editing a comment: leaves it as it was) */
    oncancel?: () => void;
    /**
     * Built once the motion that shows it is over (with calm on), its own HTML in its place until
     * then: a card opening in place on a phone built Tiptap inside the tap, 17–47 ms at 4× CPU
     * before its first frame (meGiPFrQ). A click, or `late` turning false, builds it at once.
     */
    late?: boolean;
    /** The Tiptap editor, for its owner to put the cursor in it */
    editor?: Editor | null;
  } = $props();

  let element = $state<HTMLElement | null>(null);
  /** The link clicked while writing: its menu shows (LinkMenu) */
  let linkAt = $state<{
    href: string;
    text: string;
    from: number;
    to: number;
    rect: DOMRect;
    /** Shown for the mouse resting on it */
    hover: boolean;
  } | null>(null);
  let resting: ReturnType<typeof setTimeout> | undefined;
  $effect(() => () => clearTimeout(resting));
  /** A link in text that's only shown (no place in an editor: it can't be changed) */
  function shownLink(a: Element, href: string, hover: boolean) {
    const text = a.textContent?.trim() ?? '';
    return { href, text, from: 0, to: 0, rect: a.getBoundingClientRect(), hover };
  }
  let focused = $state(false);
  /** The Markdown the editor holds, to tell outside changes from our own. */
  let current = '';
  /** Content from outside is being put in: no change to report. */
  let applying = false;
  /** Being taken down: destroying a focused editor blurs it, mid-update. */
  let destroying = false;

  /** `late`: not built yet, shown as its HTML (a frame, then until nothing moves) */
  let waiting = $state(untrack(() => late) && calm());
  // No longer late (asked for): built now.
  $effect(() => {
    if (!late) waiting = false;
  });
  $effect(() => {
    if (!waiting) return;
    let gone = false;
    requestAnimationFrame(() =>
      setTimeout(() => void afterMotion().then(() => !gone && (waiting = false))),
    );
    return () => (gone = true);
  });
  /** What's shown until it's built: the editor's HTML, or its placeholder */
  function waitingHtml(value: string) {
    // (An empty line as ProseMirror draws it: a <br>, else it has no height and the text below
    // moves when the editor comes. An empty last one after a list, quote or code takes no room
    // there, nor here: trailing-line.ts, markdown-lite.ts `withoutTrailingLine`, SximaIG3.)
    if (!value.trim()) {
      const p = document.createElement('p');
      p.className = 'is-editor-empty';
      p.dataset.placeholder = placeholder;
      p.append(document.createElement('br'));
      return p.outerHTML;
    }
    return withTaskLinks(withoutTrailingLine(trailingBreaks(staticHtml(value))), true);
  }
  /**
   * Empty paragraphs (and ones ending in a line break) with the break ProseMirror puts in them,
   * else they have no height and the card grows by their lines once the editor comes (the
   * user's description ending in blank lines and a `&nbsp;`, Fymwkn0o).
   */
  function trailingBreaks(html: string) {
    if (!/<(p|h[1-6])><\/|<br><\/(p|h[1-6])>/.test(html)) return html;
    const tpl = document.createElement('template');
    tpl.innerHTML = html;
    for (const block of tpl.content.querySelectorAll('p, h1, h2, h3, h4, h5, h6')) {
      const last = block.lastChild;
      if (!last || last.nodeName === 'BR') {
        const br = document.createElement('br');
        br.className = 'ProseMirror-trailingBreak';
        block.append(br);
      }
    }
    return tpl.innerHTML;
  }
  /** Clicked before it was built: built now, the cursor where the click was */
  function buildAt(e: MouseEvent) {
    e.preventDefault(); // (a link in it opens as in the editor)
    const a = (e.target as Element).closest('a[href]');
    const href = a && safeHref(a.getAttribute('href') ?? '');
    if (href && (readonly || !touchOnly())) {
      void openLink(href);
      return;
    }
    waiting = false;
    flushSync();
    if (!editor) return;
    const { view } = editor;
    const at = view.posAtCoords({ left: e.clientX, top: e.clientY });
    const sel = at
      ? Selection.near(view.state.doc.resolve(at.pos))
      : Selection.atEnd(view.state.doc);
    view.dispatch(view.state.tr.setSelection(sel));
    view.focus();
  }

  // Made once per element: reading the props here mustn't make it again on every change.
  $effect(() => {
    if (!element || readonly || waiting) return;
    const ed = untrack(() => makeEditor(element!));
    current = ed.getMarkdown();
    editor = ed;
    return () => {
      destroying = true;
      ed.destroy();
      editor = null;
    };
  });

  // Another label or placeholder (a task turned into a note): drawn again with it.
  $effect(() => {
    void [label, placeholder];
    untrack(() => editor && !editor.isDestroyed && editor.view.setProps({}));
  });

  function makeEditor(element: HTMLElement) {
    const ed = new Editor({
      element,
      editable: !readonly,
      // Its label and placeholder as they are now (a task turned into a note: "Note").
      extensions: extensionsFor({ readonly, placeholder: () => placeholder }),
      content: value,
      contentType: 'markdown',
      editorProps: {
        attributes: (): Record<string, string> =>
          readonly
            ? { 'aria-label': label }
            : { 'aria-label': label, 'aria-multiline': 'true', role: 'textbox' },
        handleKeyDown: (view, event) => {
          if (event.key === 'Escape' && oncancel) {
            event.preventDefault();
            event.stopPropagation();
            oncancel();
            return true;
          }
          if (
            event.key === 'Enter' &&
            (event.ctrlKey || event.metaKey) &&
            !event.isComposing &&
            !onsubmit &&
            onfinish
          ) {
            event.preventDefault();
            onfinish();
            return true;
          }
          if (event.key !== 'Enter' || event.isComposing || !onsubmit) return false;
          const at = view.state.selection.$from;
          let inList = false;
          for (let d = at.depth; d > 0; d--)
            if (['listItem', 'taskItem', 'codeBlock'].includes(at.node(d).type.name)) inList = true;
          // Shift+Enter: a new paragraph (where `- ` starts a list), as Enter does elsewhere.
          if (event.shiftKey) {
            if (inList) return false;
            event.preventDefault();
            return splitBlock(view.state, view.dispatch);
          }
          if (!(event.ctrlKey || event.metaKey) && (touchOnly() || inList)) return false;
          event.preventDefault();
          onsubmit();
          return true;
        },
        handleClick: (view, pos, event) => {
          const a = (event.target as Element | null)?.closest?.('a[href]');
          const href = a && safeHref(a.getAttribute('href') ?? '');
          if (!href || event.button !== 0) return false;
          // A click opens it (the click event, below). Tapped while written on a touch screen,
          // with no mouse to rest on it, it offers to open, edit or unlink it (LinkMenu)
          // (8soyYMrN).
          if (readonly || !touchOnly()) return true;
          const range = getMarkRange(view.state.doc.resolve(pos), view.state.schema.marks.link!);
          if (!range) {
            void openLink(href);
            return true;
          }
          linkAt = {
            href,
            text: view.state.doc.textBetween(range.from, range.to),
            ...range,
            rect: a.getBoundingClientRect(),
            hover: false,
          };
          return true;
        },
        handleDOMEvents: {
          // ProseMirror marks every Escape as handled (prosemirror-view's captureKeyDown), so the
          // card, panel or sheet around it didn't close from the comment field or the
          // description. Without our own Escape it's left to them: ProseMirror skips an event
          // this takes (fjBZ4plg).
          keydown: (_view, event) => event.key === 'Escape' && !oncancel && !event.isComposing,
          // A link clicked opens. Not from handleClick: that runs on mouseup, where Chromium
          // opens no new tab (8soyYMrN).
          click: (_view, event) => {
            const a = (event.target as Element | null)?.closest?.('a[href]');
            const href = a && safeHref(a.getAttribute('href') ?? '');
            if (!href || event.button !== 0 || (!readonly && touchOnly())) return false;
            event.preventDefault();
            // (The second click of a double click: opened by the first)
            if (event.detail > 1) return true;
            clearTimeout(resting);
            linkAt = null;
            void openLink(href);
            return true;
          },
          // The mouse resting on a link shows its menu too (x7t4QVhJ).
          pointerover: (view, event) => {
            const a = (event.target as Element | null)?.closest?.('a[href]');
            if (!a || event.pointerType !== 'mouse' || event.buttons || readonly) return false;
            clearTimeout(resting);
            resting = setTimeout(() => {
              if (!a.isConnected || !a.matches(':hover') || view.isDestroyed) return;
              const href = safeHref(a.getAttribute('href') ?? '');
              const at = view.state.doc.resolve(view.posAtDOM(a, 0));
              const range = getMarkRange(at, view.state.schema.marks.link!);
              if (!href || !range || linkAt) return;
              linkAt = {
                href,
                text: view.state.doc.textBetween(range.from, range.to),
                ...range,
                rect: a.getBoundingClientRect(),
                hover: true,
              };
            }, LINK_REST_MS);
            return false;
          },
          pointerout: (_view, event) => {
            if ((event.target as Element | null)?.closest?.('a[href]')) clearTimeout(resting);
            return false;
          },
        },
      },
      // Untracked: an effect that sets content must not come to depend on the counter.
      onUpdate: ({ editor }) => {
        const markdown = editor.getMarkdown();
        // (The first click adds the empty line below a closing list: nothing written.)
        if (markdown === current) return;
        current = markdown;
        // Not for content set from outside (autolinking adds an edit of its own then).
        if (!applying) onchange?.(current);
      },
      onFocus: ({ editor }) => {
        queueMicrotask(() => !editor.isDestroyed && redrawTaskLinks(editor.view));
        focused = true;
        onfocus?.();
      },
      onBlur: ({ editor }) => {
        queueMicrotask(() => !editor.isDestroyed && redrawTaskLinks(editor.view));
        // A blur can come in the middle of an update, where state can't change (Svelte makes
        // what's going away inert, which blurs it; destroy blurs too): `focused` right after.
        // The owner hears of it at once (to save) and puts off its own state the same way.
        if (!destroying) queueMicrotask(() => (focused = false));
        onblur?.();
      },
    });
    // On every key: only what the key changed is written again.
    const write = markdownWriter(ed.markdown!);
    ed.getMarkdown = () => write(withoutKeptLine(ed.state.doc));
    return ed;
  }

  // A linked task changed (its title, done): its chip shows it.
  $effect(() => {
    taskLinksVersion();
    if (editor && !editor.isDestroyed) untrack(() => redrawTaskLinks(editor!.view));
  });

  // Changed elsewhere (another task, another device): show it, unless it's being typed in.
  $effect(() => {
    const next = value;
    if (!editor || focused || next === current) return;
    applying = true;
    try {
      editor.commands.setContent(next, { contentType: 'markdown', emitUpdate: false });
      // (Replaced whole, its cursor went to the end: into the empty line kept after a closing
      // list, which then showed until the cursor left it, and what's below moved up a line
      // once it did; SximaIG3. At the start, as in an editor just built.)
      const { state, view } = editor;
      view.dispatch(state.tr.setSelection(Selection.atStart(state.doc)));
    } finally {
      applying = false;
    }
    current = editor.getMarkdown();
  });
</script>

{#if readonly}
  <!-- Shown, not edited: HTML from the shared editor, laid out as the editor would. -->
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <!-- A link in it (a comment's) gets the menu a link being written gets, without Edit and
       Remove (rYyaAoTh): tapped on a touch screen, its sheet; the mouse resting on it, its menu
       below it; a click opens it. -->
  <div
    class={cn('markdown-editor min-w-0', className)}
    onclick={(e) => {
      const a = (e.target as Element | null)?.closest('a[href]');
      // (Ctrl/⌘ or Shift: what they do on any link, a new tab or window)
      if (!a || e.ctrlKey || e.metaKey || e.shiftKey) return;
      e.preventDefault();
      // (The second click of a double click: the first did it)
      if (e.detail > 1) return;
      const href = safeHref(a.getAttribute('href') ?? '');
      if (!href) return;
      clearTimeout(resting);
      if (touchOnly()) linkAt = shownLink(a, href, false);
      else {
        linkAt = null;
        void openLink(href);
      }
    }}
    onpointerover={(e) => {
      const a = (e.target as Element | null)?.closest('a[href]');
      // (Not while text is being selected with it)
      if (!a || e.pointerType !== 'mouse' || e.buttons) return;
      clearTimeout(resting);
      resting = setTimeout(() => {
        const href = safeHref(a.getAttribute('href') ?? '');
        if (!href || !a.isConnected || !a.matches(':hover') || linkAt) return;
        linkAt = shownLink(a, href, true);
      }, LINK_REST_MS);
    }}
    onpointerout={(e) => {
      if ((e.target as Element | null)?.closest('a[href]')) clearTimeout(resting);
    }}
  >
    <div class="tiptap" aria-label={label} {@attach diagrams}>
      <!-- eslint-disable-next-line svelte/no-at-html-tags -- made by the editor's schema, links checked -->
      {@html withTaskLinks(staticHtml(value))}
    </div>
  </div>
{:else}
  <!-- The editor inside is the textbox; this only hands it clicks below the text. -->
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div
    class={cn('markdown-editor min-w-0', !readonly && 'cursor-text', className)}
    bind:this={element}
    onclick={(e) => {
      if (waiting) buildAt(e);
    }}
    onmousedown={(e) => {
      // Below the text: the cursor goes at the end, as if the text filled the area.
      if (readonly || !editor || e.target !== e.currentTarget) return;
      e.preventDefault();
      // Right away (Tiptap's own focus waits a frame, and typing may already have started).
      const { view } = editor;
      view.dispatch(view.state.tr.setSelection(Selection.atEnd(view.state.doc)));
      view.focus();
    }}
  >
    {#if waiting}
      <!-- (ProseMirror's own styles, from Tiptap's injected CSS: break-spaces, not pre-wrap, or a
           word whose space after it doesn't fit the line any more wraps only once the editor
           comes, and the whole text reflows after the card has opened, hfzXgpGV. A line break
           in a paragraph is one there.) -->
      <div
        class="tiptap relative break-words whitespace-break-spaces [font-feature-settings:'liga'_0] [font-variant-ligatures:none] [&_pre]:whitespace-pre-wrap"
        {@attach diagrams}
      >
        <!-- eslint-disable-next-line svelte/no-at-html-tags -- made by the editor's schema, links checked -->
        {@html waitingHtml(value)}
      </div>
    {/if}
  </div>
{/if}
{#if linkAt && readonly}
  {#key linkAt}
    <LinkMenu
      href={linkAt.href}
      text={linkAt.text}
      at={linkAt.rect}
      hover={linkAt.hover}
      onopen={() => {
        const { href } = linkAt!;
        linkAt = null;
        void openLink(href);
      }}
      onclose={() => (linkAt = null)}
    />
  {/key}
{:else if linkAt && editor}
  {@const ed = editor}
  {#key linkAt}
    <LinkMenu
      href={linkAt.href}
      text={linkAt.text}
      at={linkAt.rect}
      hover={linkAt.hover}
      onopen={() => {
        // Read before it's cleared (what's derived from it goes with it).
        const { href } = linkAt!;
        linkAt = null;
        void openLink(href);
      }}
      onsave={(text, href) => {
        const { from, to } = linkAt!;
        linkAt = null;
        // Focused first, right away (Tiptap's focus waits a frame): changed while the field is
        // blurred, the text saved on blur would come back over the change.
        ed.view.focus();
        ed.chain()
          .focus()
          .insertContentAt(
            { from, to },
            { type: 'text', text, marks: [{ type: 'link', attrs: { href } }] },
          )
          .run();
      }}
      onremove={() => {
        const { from, to } = linkAt!;
        linkAt = null;
        ed.view.focus();
        ed.chain().focus().setTextSelection({ from, to }).unsetLink().run();
      }}
      onclose={() => (linkAt = null)}
    />
  {/key}
{/if}
