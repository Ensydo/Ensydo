/** 32 hex digits as a UUID string. */
export declare const formatUuid: (hex: string) => string;
/**
 * A random UUIDv4 right now, without waiting for libsodium, and in a page without a secure
 * context: `crypto.randomUUID` is missing over plain http (a self-hosted server without HTTPS),
 * `crypto.getRandomValues` isn't (P0Pms0S7), and the host's bytes come from it. Use this where
 * `crypto.randomUUID()` was.
 */
export declare function randomUuid(): string;
