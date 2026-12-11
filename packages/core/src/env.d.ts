// Core runs in browsers, workers and Node, so it only gets the globals all of them have.
declare class TextEncoder {
  encode(input?: string): Uint8Array;
}
declare class TextDecoder {
  decode(input?: Uint8Array): string;
}
declare const console: {
  log(...args: unknown[]): void;
  warn(...args: unknown[]): void;
  error(...args: unknown[]): void;
};
declare function structuredClone<T>(value: T): T;
declare function setTimeout(fn: () => void, ms?: number): unknown;
declare const crypto: {
  /** Only in a secure context (a page over plain http has none) */
  randomUUID?(): string;
  getRandomValues<T extends Uint8Array>(array: T): T;
};
/** WHATWG URL, as far as core uses it (calendar-fetch.ts, forge.ts) */
declare class URL {
  constructor(url: string | URL, base?: string | URL);
  href: string;
  origin: string;
  hostname: string;
  pathname: string;
  protocol: string;
  username: string;
  password: string;
}
