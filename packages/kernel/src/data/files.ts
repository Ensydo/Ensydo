/**
 * Attachments: a random key per file, crypto_secretstream in 64 KiB chunks, the last one marked
 * final so a cut-off file doesn't decrypt. The key stays in the item's attachment entry.
 */
export const FILE_CHUNK = 64 * 1024;
