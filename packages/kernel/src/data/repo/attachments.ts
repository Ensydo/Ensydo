/** What the current way of reading files' text tries (schema.ts `textV`): 1 their own text, 2 OCR */
export const ATTACHMENT_TEXT_VERSION = 1;
/**
 * The most text kept per file and per record (all its files together), in UTF-8 bytes: the whole
 * record is encrypted and pushed again on every edit, and may be at most 512 KiB.
 */
export const ATTACHMENT_TEXT_FILE = 24 * 1024;
export const ATTACHMENT_TEXT_RECORD = 128 * 1024;
