import { randomBytes, timingSafeEqual } from 'node:crypto';
import { dataKey } from './data-key';

/**
 * Device tokens for password login (a "device cookie"): a device that signed in to an address with
 * its password gets one, and its later logins to that address count their failures per token
 * instead of per address. Failures from elsewhere can't lock it out that way; guesses with a token
 * still count per token, per IP and per IP and address. A token only says
 * "this device knew the password once": it signs nobody in. `<nonce>.<mac>`, the mac by the data
 * key's lookup HMAC over the address and nonce, so the server keeps no state; a new data key or
 * another address makes it worthless.
 */
const mac = (email: string, nonce: string) =>
  dataKey().lookup('login-device', `${email.toLowerCase()}\0${nonce}`).toString('base64url');

/** A new device token for `email`. */
export function newLoginDevice(email: string): string {
  const nonce = randomBytes(16).toString('base64url');
  return `${nonce}.${mac(email, nonce)}`;
}

/** Whether `token` is a device token for `email`. */
export function isLoginDevice(email: string, token: string | undefined): boolean {
  const [nonce, given, ...rest] = (token ?? '').split('.');
  if (!nonce || !given || rest.length) return false;
  const want = Buffer.from(mac(email, nonce));
  const got = Buffer.from(given);
  return got.length === want.length && timingSafeEqual(got, want);
}
