// Encrypting a 25 MB file takes the kernel over half a second on a slow phone, opening it as long;
// here it doesn't hold up the UI (#lib/file-worker, the only one who starts this).
import { decryptFile, encryptFile } from '@ensydo/kernel';

/** One file's contents, and to open it its key: nothing else of the account comes here. */
export type FileRequest =
  { op: 'seal'; file: Blob } | { op: 'open'; data: Uint8Array; key: string };

export type FileResponse =
  /** Its code and the kernel have loaded: it takes a file */
  | { ready: true }
  /** Encrypted, with its new key and its size before */
  | { ok: true; key: string; data: Uint8Array; size: number }
  /** Decrypted */
  | { ok: true; plain: Uint8Array }
  /** `refused`: the encrypted file was changed or cut short, or the key is another's */
  | { ok: false; refused: boolean };

/**
 * Whether the kernel looked at the file and refused it: its own errors, not a crash or a lack of
 * memory, after which this thread's page may still open it.
 */
const isRefusal = (err: unknown) =>
  err instanceof Error && (err.name === 'Error' || err.message === 'offset is out of bounds');

const answer = (res: FileResponse, bytes?: Uint8Array) =>
  self.postMessage(res, { transfer: bytes ? [bytes.buffer as ArrayBuffer] : [] });

self.onmessage = async (e: MessageEvent<FileRequest>) => {
  const req = e.data;
  try {
    if (req.op === 'seal') {
      const plain = new Uint8Array(await req.file.arrayBuffer());
      const { key, data } = await encryptFile(plain);
      answer({ ok: true, key, data, size: plain.length }, data);
    } else {
      const plain = await decryptFile(req.data, req.key);
      answer({ ok: true, plain }, plain);
    }
  } catch (err) {
    answer({ ok: false, refused: req.op === 'open' && isRefusal(err) });
  }
};
// What was sent doesn't fit in here: the page does it, rather than wait for an answer.
self.onmessageerror = () => answer({ ok: false, refused: false });
answer({ ready: true });
