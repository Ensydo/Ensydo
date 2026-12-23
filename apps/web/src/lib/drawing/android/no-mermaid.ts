/**
 * In place of `@excalidraw/mermaid-to-excalidraw` in the Android app's drawing page: it brings all
 * of Mermaid along (more than the editor itself), only to turn pasted Mermaid text into shapes.
 * Without it Excalidraw pastes that text as text.
 */
export const parseMermaidToExcalidraw = () => Promise.reject(new Error('not in this build'));
