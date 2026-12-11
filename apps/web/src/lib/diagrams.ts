import type { Attachment } from 'svelte/attachments';
import { knownSize } from './diagram-source.js';

/**
 * ```mermaid blocks in Markdown shown as HTML (read only, and the stand-ins before the editor
 * comes: MarkdownEditor's staticHtml, markdown-lite) drawn as their diagram (Wg6OcCgl), in
 * place of the code block, after it's on the page: the cached HTML stays plain. A box of the
 * diagram's size takes its place at once (its last size, diagram-source.ts), DiagramView and
 * Mermaid load only when there's a diagram. Follows the HTML as it changes.
 */
export const diagrams: Attachment<HTMLElement> = (root) => {
  const shown = new Map<HTMLPreElement, { host: HTMLElement; done: () => void }>();
  let view: Promise<typeof import('./components/app/DiagramView.svelte')> | null = null;
  let gone = false;

  function scan() {
    for (const [pre, { host, done }] of shown)
      if (!pre.isConnected) {
        done();
        host.remove();
        shown.delete(pre);
      }
    for (const code of root.querySelectorAll<HTMLElement>('pre > code.language-mermaid')) {
      const pre = code.parentElement as HTMLPreElement;
      if (shown.has(pre) || pre.closest('.diagram-static')) continue;
      const source = code.textContent ?? '';
      const host = document.createElement('div');
      host.className = 'diagram-static';
      host.append(placeholder(source));
      pre.before(host);
      pre.hidden = true;
      let unmount: (() => void) | null = null;
      shown.set(pre, { host, done: () => unmount?.() });
      view ??= import('./components/app/DiagramView.svelte');
      void Promise.all([view, import('svelte')]).then(([{ default: DiagramView }, svelte]) => {
        if (gone || !shown.has(pre)) return;
        host.replaceChildren();
        const app = svelte.mount(DiagramView, { target: host, props: { source } });
        unmount = () => void svelte.unmount(app);
      });
    }
  }

  scan();
  const watch = new MutationObserver((records) => {
    // (Not for the diagrams' own drawing)
    if (records.every((r) => [...shown.values()].some(({ host }) => host.contains(r.target))))
      return;
    scan();
  });
  watch.observe(root, { childList: true, subtree: true, characterData: true });
  return () => {
    gone = true;
    watch.disconnect();
    for (const { done } of shown.values()) done();
  };
};

/** The box DiagramView keeps while it draws, as plain DOM (it loads a moment later) */
function placeholder(source: string): HTMLElement {
  const box = document.createElement('div');
  box.className = 'bg-muted/60 mx-auto w-full animate-pulse rounded-md';
  const size = knownSize(source);
  if (size) {
    box.style.maxWidth = `${size.width}px`;
    box.style.aspectRatio = `${size.width} / ${size.height}`;
  } else box.style.height = `${Math.min(420, 60 + source.split('\n').length * 26)}px`;
  return box;
}
