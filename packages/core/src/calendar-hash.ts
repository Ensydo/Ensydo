import { sodium } from './sodium';

/**
 * A calendar file's content, for "unchanged since the last fetch": Google sends no ETag or
 * Last-Modified and iCloud answers If-None-Match with 200, so the app compares this instead and
 * an unchanged file isn't parsed or stored again. DTSTAMP lines are left out: Google sets them to
 * the time of the request. BLAKE2b (libsodium), as hex.
 */
export async function calendarContentHash(body: string): Promise<string> {
  const s = await sodium();
  const content = body.replace(/^DTSTAMP[:;][^\r\n]*\r?\n/gim, '');
  return s.to_hex(s.crypto_generichash(16, new TextEncoder().encode(content), null));
}
