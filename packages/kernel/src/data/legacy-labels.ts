import { utf8 } from '../shell/encoding';

/** The strings, for keys.ts's readers of what they sealed. */
export const OLD_LABELS = {
  recoveryKey: 'todo recovery key v1',
  sealedKey: 'todo sealed key v1',
  viewLink: 'todo view link v1',
} as const;

/** The AADs of key slots sealed with todo's labels (no `labels` tag on the slot). */
export const OLD_AAD = {
  passphrase: utf8('todo key blob v2 passphrase'),
  recovery: utf8('todo key blob v2 recovery'),
  login: utf8('todo key blob v2 login'),
};

/** The PRF input passkey slots were sealed for before (asked for as `eval.second`). */
export const OLD_PASSKEY_PRF_INPUT = utf8('todo unlock v1');
