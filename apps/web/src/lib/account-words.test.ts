import type { PasskeyInfo } from '@ensydo/kernel';
import { describe, expect, it, vi } from 'vitest';
import de from '../../messages/de.json';
import en from '../../messages/en.json';
import { passkeyAddedNote } from './passkey-offer';

vi.mock('./i18n', () => ({
  m: new Proxy({}, { get: (_, key) => () => key }),
}));

/** A catalog's plain texts (plurals are objects) */
const texts = (catalog: object): Record<string, string> =>
  Object.fromEntries(Object.entries(catalog).filter(([, text]) => typeof text === 'string'));

describe.each([
  {
    lang: 'en',
    messages: texts(en),
    passphrase: /passphrase/i,
    password: /\bpassword\b(?! manager)/i,
  },
  { lang: 'de', messages: texts(de), passphrase: /passphrase/i, password: /\bpasswort\b/i },
])(
  '$lang: accounts read "password", never "passphrase" (6QRGoe1R)',
  ({ messages, passphrase, password }) => {
    it('no password-account text says passphrase', () => {
      for (const [key, text] of Object.entries(messages))
        if (key.endsWith('_password')) expect(text, key).not.toMatch(passphrase);
    });

    it('the recovery key file names the password', () => {
      expect(messages.rk_file_only_way_password).toMatch(password);
      expect(messages.rk_file_only_way_password).not.toMatch(passphrase);
    });
  },
);

describe('the note after adding a passkey', () => {
  const passkey = (key: boolean) => ({ key }) as unknown as PasskeyInfo;

  it('one that unlocks says so', () => {
    expect(passkeyAddedNote(passkey(true))).toBe('passkeys_added');
  });

  it("one that can't names what still unlocks", () => {
    expect(passkeyAddedNote(passkey(false))).toBe('passkeys_added_signin_password');
  });
});
