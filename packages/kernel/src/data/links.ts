/**
 * How tasks and lists show in links (and in the CLI): the last 8 characters of their Base62 ID.
 * That's about 47 random bits, plenty within one user's data; a device finds the record in its
 * own copy (LinkIndex), since the server can't. The last characters, not the first: the first
 * digit of a 128-bit number in Base62 is only ever 0 to 7.
 */
export const LINK_CODE_LENGTH = 8;
