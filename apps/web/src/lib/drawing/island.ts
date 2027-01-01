/**
 * Excalidraw (React) as an island in Svelte (XHNK3oSe): the drawing editor (DrawingEditor.svelte),
 * merging and previews of `.excalidraw` attachments. Loaded only through `import()`,
 * so React and Excalidraw (3.2 MB, 1.1 MB compressed) stay out of the start. Everything that talks to the outside is
 * off: no collaboration, no AI (text-to-diagram, magic frame), no embeds of other sites, no
 * "Browse libraries", no Excalidraw+ or social links in the menu; fonts come from us
 * (dev/excalidraw-assets.ts), never from esm.sh.
 */
import { createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import {
  Excalidraw,
  MainMenu,
  exportToSvg,
  getTextFromElements,
  reconcileElements,
  restore,
  serializeAsJSON,
} from '@excalidraw/excalidraw';
import '@excalidraw/excalidraw/index.css';
import './island.css';
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types';
import { parseDrawing, safeElements, safeFiles } from './drawing';

declare global {
  interface Window {
    EXCALIDRAW_ASSET_PATH?: string | string[];
  }
}
// Our copy only: with a string the loader still falls back to esm.sh when a font fails, with
// an array too; a font that isn't ours (Xiaolai) is skipped by the fetch guard below.
window.EXCALIDRAW_ASSET_PATH = '/excalidraw/';

export interface Scene {
  /** The file as Excalidraw writes it (`.excalidraw`, application/vnd.excalidraw+json) */
  json: string;
  text: string;
}

export interface Island {
  /** The drawing now, as a file, plus its text for search */
  scene(): Scene;
  setTheme(theme: 'light' | 'dark'): void;
  /** Whether anything changed since it opened */
  changed(): boolean;
  /**
   * Escape: left to Excalidraw while something is being drawn, typed or a menu is open; else it
   * deselects, and with nothing selected it closes the editor.
   */
  escape(): 'excalidraw' | 'deselected' | 'close';
  destroy(): void;
}

/** How often it's looked whether the drawing is there: about a frame */
const SETTLE_MS = 16;

export function mount(
  el: HTMLElement,
  opts: {
    json?: string;
    theme: 'light' | 'dark';
    readOnly?: boolean;
    /** Excalidraw's language code ('de-DE'); English when it has none */
    lang?: string;
    /** Its canvas is there, with the drawing on it */
    onready?: () => void;
    onchange?: () => void;
    /**
     * In the Android app's WebView (android/page.ts): without what it can't do there (files picked or
     * saved by the page) or doesn't have (Mermaid, left out of its build).
     */
    embedded?: boolean;
  },
): Island {
  // Before the root: a file that isn't a drawing throws here and leaves nothing mounted.
  const initial = opts.json ? restore(parseDrawing(opts.json), null, null) : null;
  const root: Root = createRoot(el);
  let api: ExcalidrawImperativeAPI | null = null;
  let theme = opts.theme;
  let start = -1;
  let paper: string | undefined;
  let gone = false;
  const version = () =>
    (api?.getSceneElementsIncludingDeleted() ?? []).reduce((n, e) => n + e.version, 0);

  const render = () =>
    root.render(
      h(
        Excalidraw,
        {
          excalidrawAPI: (a) => {
            api = a;
            // e2e tests read and change the scene through this.
            (globalThis as { drawingApi?: ExcalidrawImperativeAPI }).drawingApi = a;
            const settle = (): void => {
              if (gone) return;
              // Until then it shows "Loading scene…", and what's loaded isn't a change.
              if (a.getAppState().isLoading) {
                setTimeout(settle, SETTLE_MS);
                return;
              }
              start = version();
              paper = a.getAppState().viewBackgroundColor;
              opts.onready?.();
            };
            // Not with the next frame: iOS can leave a page without any for half a minute.
            setTimeout(settle, SETTLE_MS);
          },
          initialData: initial
            ? {
                elements: safeElements(initial.elements),
                appState: { ...initial.appState },
                files: safeFiles(initial.files),
                // The whole drawing in view, not where it was last scrolled to
                scrollToContent: true,
              }
            : null,
          theme,
          langCode: opts.lang,
          viewModeEnabled: opts.readOnly,
          aiEnabled: false,
          isCollaborating: false,
          validateEmbeddable: () => false,
          renderEmbeddable: () => null,
          autoFocus: true,
          onChange: () => opts.onchange?.(),
          UIOptions: {
            canvasActions: {
              loadScene: false,
              saveToActiveFile: false,
              toggleTheme: null,
              export: { saveFileToDisk: true },
            },
            tools: { image: !opts.embedded },
          },
        },
        // Our own menu: Excalidraw's default one links to Excalidraw+, GitHub, X and Discord.
        h(
          MainMenu,
          null,
          opts.embedded ? null : h(MainMenu.DefaultItems.SaveAsImage),
          opts.embedded ? null : h(MainMenu.DefaultItems.Export),
          h(MainMenu.DefaultItems.ClearCanvas),
          h(MainMenu.DefaultItems.ChangeCanvasBackground),
          opts.embedded ? null : h(MainMenu.DefaultItems.Help),
        ),
      ),
    );
  render();

  return {
    scene() {
      const elements = api?.getSceneElementsIncludingDeleted() ?? [];
      const appState = api?.getAppState() ?? {};
      const files = api?.getFiles() ?? {};
      return {
        json: serializeAsJSON(elements, appState, files, 'local'),
        text: getTextFromElements(elements.filter((e) => !e.isDeleted)),
      };
    },
    setTheme(t) {
      theme = t;
      render();
    },
    changed: () =>
      start >= 0 && (version() !== start || api?.getAppState().viewBackgroundColor !== paper),
    escape() {
      const s = api?.getAppState();
      if (!s || !api) return 'close';
      const busy =
        s.editingTextElement ||
        s.newElement ||
        s.openDialog ||
        s.openMenu ||
        s.openPopup ||
        s.openSidebar ||
        s.activeTool.type !== 'selection';
      if (busy) return 'excalidraw';
      if (Object.keys(s.selectedElementIds).length === 0) return 'close';
      api.updateScene({ appState: { selectedElementIds: {}, selectedGroupIds: {} } });
      return 'deselected';
    },
    destroy: () => {
      gone = true;
      root.unmount();
      // A closed editor's: tests wait for the next one's.
      const g = globalThis as { drawingApi?: ExcalidrawImperativeAPI };
      if (g.drawingApi === api) delete g.drawingApi;
    },
  };
}

/**
 * Edits of one drawing made apart (offline on two devices): per element the higher `version`
 * wins, `versionNonce` breaks ties. Nothing is lost, but an element erased in one of them is back
 * when another still has it: a saved scene doesn't say what was erased. The first one's settings (background, grid) stay; pictures in any of them are kept.
 */
export function merge(mine: string, ...theirs: string[]): string {
  const a = restore(parseDrawing(mine), null, null);
  let elements = safeElements(a.elements);
  let files = safeFiles(a.files);
  for (const other of theirs) {
    const b = restore(parseDrawing(other), null, null);
    elements = reconcileElements(
      elements,
      safeElements(b.elements) as unknown as Parameters<typeof reconcileElements>[1],
      a.appState as Parameters<typeof reconcileElements>[2],
    );
    files = { ...safeFiles(b.files), ...files };
  }
  return serializeAsJSON(elements, a.appState, files, 'local');
}

/**
 * The tile's picture: the drawing as an SVG on its own background, light (dark mode shows it
 * through Excalidraw's own dark filter, AttachmentList), and the text in it for search.
 */
export async function preview(json: string): Promise<{ svg: Blob; text: string }> {
  const s = restore(parseDrawing(json), null, null);
  const elements = safeElements(s.elements).filter((e) => !e.isDeleted);
  const svg = await exportToSvg({
    elements,
    appState: { ...s.appState, exportBackground: true, exportWithDarkMode: false },
    files: safeFiles(s.files),
    exportPadding: 16,
  });
  const text = new XMLSerializer().serializeToString(svg);
  return {
    svg: new Blob([text], { type: 'image/svg+xml' }),
    text: getTextFromElements(elements),
  };
}
