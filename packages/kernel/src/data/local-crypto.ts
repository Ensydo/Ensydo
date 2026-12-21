export class LocalDecryptionError extends Error {
  constructor(what: string) {
    super(`The local ${what} could not be decrypted`);
    this.name = 'LocalDecryptionError';
  }
}

/** `SealedRow.h` of a row that isn't completed: after every day, so a range from a day holds it */
export const START_OPEN = '~';
