/**
 * First byte of every record ciphertext, the format the record is written in. 3: the JSON deflated with a preset dictionary (record-dictionary.ts), then encrypted;
 * the format byte is part of the AAD. Older ones (2: the JSON as it is) aren't read any more:
 * every record was written again (docs/decisions.md).
 */
export const RECORD_FORMAT_VERSION = 3;

export class DecryptionError extends Error {
  constructor(message = 'Record could not be decrypted') {
    super(message);
    this.name = 'DecryptionError';
  }
}
