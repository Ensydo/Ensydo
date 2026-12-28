/**
 * Where the paperclip's files come from. The browser's file picker (phones' own offer the camera there).
 * Where a drawing can be started (XHNK3oSe), phones get a sheet first, with Files and Drawing
 * (AttachSourceSheet); a desktop's paperclip has its own menu for that (TaskDetailFooter).
 */

type Take = (files: File[]) => void;

export const attachSource = $state({
  /** The sheet is open */
  open: false,
  /** Sheets mounted (AttachSourceSheet): without one, the file picker opens as before */
  sheets: 0,
});

let current: {
  input: HTMLInputElement;
  take: Take;
  after?: () => void;
  draw?: () => void;
} | null = null;

/**
 * The paperclip: `input` is the button's own `<input type=file>` (Files), `take` gets what was
 * picked, `after` runs once when the picking is over: files taken, the picker or the sheet
 * left without any (the details put the focus back in the title then, 031Mddhb). `draw` starts a
 * drawing instead (the sheet's Drawing).
 */
export function pickAttachments(
  input: HTMLInputElement | null | undefined,
  take: Take,
  after?: () => void,
  draw?: () => void,
) {
  if (!input) return;
  // An earlier pick never told its end (a sheet replaced): it is over now.
  ended();
  current = { input, take, after, draw };
  if (!attachSource.sheets || !draw) {
    picker(input);
    return;
  }
  attachSource.open = true;
}

/** The browser's file picker: over with the files (`change`, after `take`) or without (`cancel`). */
function picker(input: HTMLInputElement) {
  const pick = current;
  const done = () => {
    input.removeEventListener('change', done);
    input.removeEventListener('cancel', done);
    if (current === pick) ended();
  };
  input.addEventListener('change', done);
  input.addEventListener('cancel', done);
  input.click();
}

/** The picking is over: `after`, once. */
export function ended() {
  const after = current?.after;
  if (current) current.after = undefined;
  after?.();
}

/** The sheet closed: without a choice, the picking is over (a choice ends it itself). */
export function sheetClosed() {
  if (!chosen) ended();
  chosen = false;
}
let chosen = false;

/** The sheet's choice. */
export function chooseSource(source: 'files' | 'drawing') {
  const pick = current;
  chosen = true;
  attachSource.open = false;
  if (!pick) return;
  if (source === 'drawing') {
    ended();
    pick.draw?.();
    return;
  }
  picker(pick.input);
}
