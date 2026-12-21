/**
 * A calendar file's content, for "unchanged since the last fetch": Google sends no ETag or
 * Last-Modified and iCloud answers If-None-Match with 200, so the app compares this instead and
 * an unchanged file isn't parsed or stored again. DTSTAMP lines are left out: Google sets them to
 * the time of the request. BLAKE2b (libsodium), as hex.
 */
export declare function calendarContentHash(body: string): Promise<string>;
