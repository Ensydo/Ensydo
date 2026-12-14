/**
 * The route policy table (src/routes/policy.ts) as the Rust server reads it: the Rust server
 * (crates/ensydo-server, `policy.rs`) takes every route's policy from
 * `crates/ensydo-server/fixtures/route-policies.json`, so both servers gate each route the same
 * way. This keeps the file what ROUTE_POLICIES says; after changing the table:
 * `UPDATE_RUST_FIXTURES=1 pnpm vitest run rust-policy` here, then `pnpm format`.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ROUTE_POLICIES } from '../src/routes/policy';

const FILE = new URL('../../../crates/ensydo-server/fixtures/route-policies.json', import.meta.url);

describe('the Rust server’s route policies', () => {
  it('are the TS table', () => {
    if (process.env.UPDATE_RUST_FIXTURES)
      writeFileSync(FILE, `${JSON.stringify(ROUTE_POLICIES, null, 2)}\n`);
    expect(JSON.parse(readFileSync(FILE, 'utf8'))).toEqual(ROUTE_POLICIES);
  });
});
