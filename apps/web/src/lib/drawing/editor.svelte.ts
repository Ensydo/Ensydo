/** The drawing open in the editor (DrawingEditor.svelte, mounted once in MainApp; XHNK3oSe) */
export const drawingEditor = $state<{
  current: {
    name: string;
    /** The scene to start from (undefined: a new drawing), or why it couldn't be read */
    json: Promise<string | undefined>;
    readOnly: boolean;
    /** The scene as it's drawn, to keep it until the editor closes (bYlq1O45) */
    keep?: (json: string) => unknown;
    /** The scene when it changed, else null */
    done: (json: string | null) => void;
  } | null;
}>({ current: null });

/** Opens the editor; resolves with the scene once it's closed, if it changed */
export function edit(
  name: string,
  json: Promise<string | undefined>,
  readOnly: boolean,
  keep?: (json: string) => unknown,
) {
  drawingEditor.current?.done(null);
  return new Promise<string | null>((resolve) => {
    drawingEditor.current = {
      name,
      json,
      readOnly,
      keep: readOnly ? undefined : keep,
      done: (out) => {
        drawingEditor.current = null;
        resolve(readOnly ? null : out);
      },
    };
  });
}
