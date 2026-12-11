import { Capacitor, registerPlugin } from '@capacitor/core';
import { isBackground, isNative } from './native/platform';
import { feedback } from './feedback.svelte';
import { m } from './i18n';
import { reportError } from './report';

/**
 * Where the paperclip's files come from. On the web it's the browser's file picker (phones' own
 * offer the camera there). The Android app asks first, in a sheet (AttachSourceSheet): take a
 * photo (the camera app), choose photos (Android's photo picker), files, and scan a document where
 * Google Play services have the scanner (AttachPickerPlugin.kt). Where a drawing can be started
 * (XHNK3oSe), phones get the sheet on the web too, with Files and Drawing; a desktop's paperclip
 * has its own menu for that (TaskDetailFooter).
 */

interface Picked {
  path: string;
  name: string;
  type: string;
}
interface AttachPicker {
  options(): Promise<{ scan: boolean }>;
  photos(): Promise<{ files: Picked[] }>;
  scan(): Promise<{ files: Picked[] }>;
  done(o: { path: string }): Promise<void>;
}

// An APK from before the plugin keeps the plain file picker.
const plugin =
  isNative && !isBackground && Capacitor.isPluginAvailable('AttachPicker')
    ? registerPlugin<AttachPicker>('AttachPicker')
    : null;

type Take = (files: File[]) => void;

export const attachSource = $state({
  /** The sheet is open */
  open: false,
  /** The phone has a document scanner */
  scan: false,
  /** Sheets mounted (AttachSourceSheet): without one, the file picker opens as before */
  sheets: 0,
  /** The camera, photos and scanner are offered (the Android app) */
  native: !!plugin,
  /** A drawing can be started from this pick */
  draw: false,
});

let current: {
  input: HTMLInputElement;
  take: Take;
  after?: () => void;
  draw?: () => void;
} | null = null;
let asked = false;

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
  attachSource.draw = !!draw;
  if (!attachSource.sheets || (!plugin && !draw)) {
    picker(input);
    return;
  }
  if (plugin && !asked) {
    asked = true;
    plugin.options().then(
      (o) => (attachSource.scan = o.scan),
      (err: unknown) => reportError('attach options', err),
    );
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

/** The sheet's choice (the camera is its own `<input capture>`, then `took`). */
export function chooseSource(source: 'files' | 'photos' | 'scan' | 'camera' | 'drawing') {
  const pick = current;
  chosen = true;
  attachSource.open = false;
  if (!pick) return;
  if (source === 'camera') return;
  if (source === 'drawing') {
    ended();
    pick.draw?.();
    return;
  }
  if (source === 'files') {
    picker(pick.input);
    return;
  }
  void fromNative(source, pick.take).finally(() => {
    if (current === pick) ended();
  });
}

/** Photos taken with the camera (the sheet's `<input capture>`), or none (`cancel`). */
export function took(files: File[]) {
  if (files.length) current?.take(files);
  ended();
}

async function fromNative(source: 'photos' | 'scan', take: Take) {
  if (!plugin) return;
  try {
    const { files } = await (source === 'photos' ? plugin.photos() : plugin.scan());
    const read = await Promise.all(files.map(readPicked));
    if (read.length) take(read);
  } catch (err) {
    reportError(`attach ${source}`, err);
    feedback.note(source === 'scan' ? m.attach_scan_failed() : m.attach_read_failed());
  }
}

async function readPicked(p: Picked): Promise<File> {
  // The app's local server hands out its own files to the WebView (like shared files).
  const res = await fetch(Capacitor.convertFileSrc(`file://${p.path}`));
  if (!res.ok) throw new Error(`reading a picked file: ${res.status}`);
  const file = new File([await res.blob()], p.name, { type: p.type });
  void plugin?.done({ path: p.path }).catch(() => undefined);
  return file;
}
