/** 32 hex digits as a UUID string. */
export const formatUuid = (hex: string) =>
  `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;

/**
 * A random UUIDv4 right now, without waiting for libsodium, and in a page without a secure
 * context: `crypto.randomUUID` is missing over plain http (a self-hosted server without HTTPS),
 * `crypto.getRandomValues` isn't (P0Pms0S7). Use this where `crypto.randomUUID()` was.
 */
export function randomUuid(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  return formatUuid(Array.from(b, (x) => x.toString(16).padStart(2, '0')).join(''));
}
