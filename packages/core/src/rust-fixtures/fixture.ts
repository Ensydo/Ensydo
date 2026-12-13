/**
 * Fixtures for the Rust types (crates/ensydo-types, crates/AGENTS.md "Fixtures"): values as TS
 * writes them, which rust-fixtures.test.ts writes to crates/ensydo-types/fixtures/. The Rust
 * tests parse each file as the type its name starts with, write it again and must get the same
 * bytes back.
 */
export interface Fixture {
  /** `<Rust type>.<case>`, e.g. `PullResponse.restart` or `payload.item-full` */
  name: string;
  /** JSON (payloads, key blobs) or MessagePack (the /sync bodies, wire.ts) */
  kind: 'json' | 'msgpack';
  /** The value as TS writes it: through its schema (`v.parse`, `parsePayload`) or as the server builds it */
  value: () => unknown;
}

/** A space or record ID. */
export const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;

/** An HLC timestamp (hlc.ts format). */
export const hlc = (n: number) => `${n.toString(36).padStart(9, '0')}0000dev1`;
