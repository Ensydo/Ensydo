import { isApple } from '#lib/ui.svelte.js';
import { m } from '#lib/i18n.js';
import { untrack } from 'svelte';
import { replaceTitleLink, titleParts, type TitlePart } from '#lib/links.js';
import type { Span } from '#lib/quickadd.js';
import { native } from '#lib/native/bridge.js';
import type { DetailProps } from './props.js';
import type { DetailState } from './state.svelte.js';
import type { EditBuffer } from './edit-buffer.svelte.js';

/**
 * A task's title field (TaskDetail): quick add's marked words, the links in it (edited as shown,
 * RichTitle), its keys, and the focus when it opens.
 */
/** The title's caret: a textarea's selection, or the rich title's range */
type Caret = [number, number] | Range;

/** Something written in: a text field, a textarea or an editor */
function writable(el: EventTarget | null) {
  if (el instanceof HTMLTextAreaElement) return true;
  if (el instanceof HTMLInputElement)
    return ![
      'button',
      'checkbox',
      'radio',
      'file',
      'submit',
      'reset',
      'range',
      'color',
      'image',
    ].includes(el.type);
  return el instanceof HTMLElement && el.isContentEditable;
}

export function detailTitle(p: DetailProps, d: DetailState, edit: EditBuffer) {
  let titleInput = $state<HTMLTextAreaElement | null>(null);
  /** The title with links in it, edited as shown (RichTitle) */
  let titleRich = $state<HTMLElement | null>(null);
  const titleMarks = $derived(p.marks?.(edit.title) ?? []);
  /** Told to screen readers after a marked word was kept as text */
  let unmarked = $state('');
  function unmark([start, end]: Span) {
    const words = edit.title.slice(start, end);
    p.onunmark?.(words);
    unmarked = m.quickadd_kept_text({ words });
  }
  /** Alt+Enter: the marked word at the cursor, else the nearest before it, else the first after. */
  function unmarkAtCursor(field: HTMLTextAreaElement) {
    const at = field.selectionStart;
    const span =
      titleMarks.find(([s, e]) => s <= at && at <= e) ??
      titleMarks.findLast(([, e]) => e <= at) ??
      titleMarks[0];
    if (span) unmark(span);
  }
  const altEnter = isApple ? ['⌥', 'Enter'] : ['Alt', 'Enter'];
  /**
   * With links in it, the title is edited as shown (RichTitle); stays the field it is while typed
   * in (a link typed or pasted shows once left). Not in quick add, whose marks need a textarea.
   */
  const linksShown = $derived(!p.marks && titleParts(edit.title).some((p) => p.href));
  let richTitle = $state(untrack(() => linksShown));
  $effect.pre(() => {
    if (edit.editing !== 'title') richTitle = linksShown;
  });
  /**
   * The link in the title clicked (or rested on with the mouse: `hover`): its menu shows
   * (LinkMenu), as for one in the description
   */
  let titleLinkAt = $state<{ part: Required<TitlePart>; at: DOMRect; hover: boolean } | null>(null);
  $effect(() => {
    void d.taskId;
    titleLinkAt = null;
  });
  /** The clicked link changed (text and address), or made plain text (no address) */
  function setTitleLink(text: string, href?: string) {
    const { part } = titleLinkAt!;
    titleLinkAt = null;
    edit.title = replaceTitleLink(edit.title, part, text, href);
    edit.queue({ title: edit.title });
    edit.flush();
  }
  function titleFocused() {
    edit.editing = 'title';
    // Sorted by last change or title, its row keeps its place while this is typed in (RHudcbpZ).
    if (d.ws) d.ws.sel.titleTyping = d.typingIn = p.task.id;
  }
  /**
   * Where the caret was when the title was left for a button or a menu (the paperclip: its
   * picker over, the focus comes back there, 031Mddhb). Gone once another field is written in.
   */
  let leftAt: Caret | null = null;
  $effect(() => {
    void d.taskId;
    leftAt = null;
  });
  $effect(() => {
    const away = (e: FocusEvent) => {
      if (e.target !== (titleInput ?? titleRich) && writable(e.target)) leftAt = null;
    };
    document.addEventListener('focusin', away);
    return () => document.removeEventListener('focusin', away);
  });
  function caretIn(field: HTMLElement): Caret | null {
    if (field instanceof HTMLTextAreaElement) return [field.selectionStart, field.selectionEnd];
    const range = getSelection()?.rangeCount ? getSelection()!.getRangeAt(0) : null;
    return range && field.contains(range.commonAncestorContainer) ? range.cloneRange() : null;
  }
  d.titleBack = () => {
    const field = titleInput ?? titleRich;
    const at = field && (document.activeElement === field ? caretIn(field) : leftAt);
    if (!at) return null;
    return () => {
      const now = titleInput ?? titleRich;
      // Gone, or something else is being written in by now.
      if (!now?.isConnected || (writable(document.activeElement) && document.activeElement !== now))
        return;
      now.focus({ preventScroll: true });
      if (now instanceof HTMLTextAreaElement) {
        if (Array.isArray(at)) now.setSelectionRange(...at);
        else now.setSelectionRange(now.value.length, now.value.length);
      } else if (!Array.isArray(at) && now.contains(at.commonAncestorContainer)) {
        getSelection()?.removeAllRanges();
        getSelection()?.addRange(at);
      } else getSelection()?.collapse(now, now.childNodes.length);
      // Android leaves the keyboard down for a focus without a tap.
      void native.plugin?.showKeyboard();
    };
  };
  function titleLeft(e?: FocusEvent) {
    const field = titleInput ?? titleRich;
    leftAt = field && !writable(e?.relatedTarget ?? null) ? caretIn(field) : null;
    edit.flush();
    d.leftTitle();
    // Right after: closing the details mid-update blurs it (see MarkdownEditor). Unless focus
    // went on to the description meanwhile.
    queueMicrotask(() => {
      if (edit.editing === 'title') edit.editing = null;
    });
  }
  function titleKeys(e: KeyboardEvent) {
    // Tab: on to the description (not to the buttons in between).
    if (
      e.key === 'Tab' &&
      !e.shiftKey &&
      !e.altKey &&
      !e.ctrlKey &&
      !e.metaKey &&
      d.description()
    ) {
      e.preventDefault();
      edit.flush();
      d.descriptionEditor!.commands.focus('end');
      return;
    }
    // Alt+Enter in quick add: a marked word stays text.
    if (e.key === 'Enter' && e.altKey && !e.isComposing && p.onunmark && titleMarks.length) {
      e.preventDefault();
      unmarkAtCursor(e.currentTarget as HTMLTextAreaElement);
      return;
    }
    // Enter saves and closes, a new task and one being edited alike (phones too); not while
    // an IME is still composing a word. Shift+Enter in a new task's card adds it and opens the next
    // one below it (QAot4uCi; FloatNewCards).
    if (e.key === 'Enter' && !e.isComposing) {
      e.preventDefault();
      edit.finish(e.shiftKey);
    }
  }
  $effect(() => {
    if (!p.focusTitle) return;
    const input = titleInput ?? titleRich;
    if (!input) return;
    // A card opening in place is built hidden until it's placed (FloatTaskCard `openAt`), and a
    // hidden field takes no focus: tried again each frame until it shows (lNcSbQRd: a share into
    // the running Android app raised the keyboard with no field focused). Not once something
    // else is written in meanwhile.
    let frame = 0;
    const place = (tries: number) => {
      input.focus({ preventScroll: true });
      if (document.activeElement !== input) {
        if (tries < 60)
          frame = requestAnimationFrame(() => {
            if (!writable(document.activeElement)) place(tries + 1);
          });
        return;
      }
      // (Selected once: focused again later, e.g. the sheet grown, it keeps what was typed.)
      const all = untrack(() => p.selectTitle);
      if (input instanceof HTMLTextAreaElement)
        input.setSelectionRange(all ? 0 : input.value.length, input.value.length);
      else if (all) getSelection()?.selectAllChildren(input);
      else getSelection()?.collapse(input, input.childNodes.length);
      if (all) p.ontitleselected?.();
      // Android leaves the keyboard down for a focus without a tap (e.g. a task just made from a
      // share): the app raises it.
      void native.plugin?.showKeyboard();
    };
    place(0);
    return () => cancelAnimationFrame(frame);
  });

  // A new task: straight to its title, taking the keyboard over from where it was primed.
  $effect(() => {
    if (!p.draft) return;
    void d.taskId;
    (titleInput ?? titleRich)?.focus({ preventScroll: true });
  });
  return {
    get titleInput() {
      return titleInput;
    },
    set titleInput(v) {
      titleInput = v;
    },
    get titleRich() {
      return titleRich;
    },
    set titleRich(v) {
      titleRich = v;
    },
    get titleMarks() {
      return titleMarks;
    },
    get unmarked() {
      return unmarked;
    },
    set unmarked(v) {
      unmarked = v;
    },
    unmark,
    altEnter,
    get richTitle() {
      return richTitle;
    },
    set richTitle(v) {
      richTitle = v;
    },
    get titleLinkAt() {
      return titleLinkAt;
    },
    set titleLinkAt(v) {
      titleLinkAt = v;
    },
    setTitleLink,
    titleFocused,
    titleLeft,
    titleKeys,
  };
}
