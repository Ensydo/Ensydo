import type { Component, ComponentProps } from 'svelte';
import type MarkdownEditorType from './components/app/MarkdownEditor.svelte';
import { afterMotion, calm, whenIdle } from './calm';

export type MarkdownEditorProps = ComponentProps<typeof MarkdownEditorType>;

/** Tiptap is a big part of the app: it loads when the first editor shows, not at the start. */
let Editor = $state<Component<MarkdownEditorProps> | null>(null);
let loading: Promise<unknown> | undefined;
/** The lab's "editor not loaded yet": no loading in the background (motion-lab/stage.ts) */
let held = false;

/** The editor once it has loaded (LazyMarkdownEditor shows it). */
export const markdownEditor = () => Editor;

/**
 * Loads the editor (once). With calm on (calm.ts), it takes the place of the editors' stand-ins
 * only once nothing moves: all of them change at once, which took frames from a card opening.
 */
export function loadMarkdownEditor() {
  loading ??= import('./components/app/MarkdownEditor.svelte').then(async (mod) => {
    await afterMotion();
    Editor = mod.default;
  });
  return loading;
}

/**
 * Loads the editor in the background once the app shows, so it's there when a task opens: after
 * a second, or with calm on, when the browser is idle and nothing moves (loading it runs Tiptap's
 * code, ~100 ms on a phone, which a motion then started lost frames to).
 */
export function preloadMarkdownEditor(): () => void {
  if (held) return () => {};
  let cancelled = false;
  if (calm()) {
    whenIdle(() => {
      if (!cancelled) void loadMarkdownEditor();
    });
    return () => (cancelled = true);
  }
  const timer = setTimeout(() => void loadMarkdownEditor(), 1000);
  return () => clearTimeout(timer);
}

/** The lab: the editor loads only when one shows (a task opening), as before it had loaded */
export function holdEditorPreload() {
  held = true;
}

/** Fills the read-only HTML's cache (MarkdownEditor.svelte's `staticHtml`), once its code has loaded */
let renderStatic: ((markdown: string) => unknown) | null = null;
export function setStaticRenderer(render: (markdown: string) => unknown) {
  renderStatic = render;
}

const ahead: string[] = [];
let rendering = false;

/**
 * Comments' Markdown made into the HTML they show as, ahead and in idle time, one at a time: a task
 * opened with comments it hadn't shown yet parsed every one of them in the tap that opened it, on a
 * phone the longest frame of the opening (~50 ms for a few comments at 1.4× CPU, VRJNLnt6). Opened
 * then, it finds them made. Nothing before the editor's code has loaded (the comments show their
 * stand-in until then anyway, LazyMarkdownEditor).
 */
export function renderAhead(markdowns: Iterable<string>) {
  if (!renderStatic) return;
  for (const markdown of markdowns)
    if (markdown.trim() && !ahead.includes(markdown)) ahead.push(markdown);
  if (!rendering) renderNext();
}

function renderNext() {
  const markdown = ahead.shift();
  if (markdown === undefined) {
    rendering = false;
    return;
  }
  rendering = true;
  whenIdle(() => {
    try {
      renderStatic?.(markdown);
    } catch {
      // Shown later as it always was: made when its task opens.
    }
    renderNext();
  });
}
