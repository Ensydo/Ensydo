// The bits of Node rust-fixtures.test.ts uses. Core gets no Node types (env.d.ts): these are
// modules a file has to import, not globals, so core's own code can't use them by accident.
declare module 'node:fs' {
  export function readFileSync(path: string): Uint8Array;
  export function readdirSync(path: string): string[];
  export function writeFileSync(path: string, data: Uint8Array): void;
  export function mkdirSync(path: string, options?: { recursive?: boolean }): void;
  export function rmSync(path: string, options?: { recursive?: boolean; force?: boolean }): void;
}
declare module 'node:process' {
  /** The package's folder when its tests run (`pnpm test`, vitest) */
  export function cwd(): string;
  export const env: Record<string, string | undefined>;
}
