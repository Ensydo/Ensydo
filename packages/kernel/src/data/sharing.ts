/**
 * The recipient has no post-quantum key yet (UserInfo.kemPublicKey): their app hasn't registered
 * one, so nothing can be sealed to them until it has (as with a user without any key).
 */
export class NoKemKeyError extends Error {
  constructor() {
    super('This user has no post-quantum key yet');
    this.name = 'NoKemKeyError';
  }
}

/**
 * A share that opened, but whose message can never be used: not what a share carries (a key of
 * the wrong length), or for another space than the share names.
 */
export class BadShareError extends Error {
  constructor(why: string) {
    super(`This share can't be used: ${why}`);
    this.name = 'BadShareError';
  }
}
