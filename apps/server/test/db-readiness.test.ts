import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// While the postgres image initialises a new database, its entrypoint runs a temporary server on
// the Unix socket only (listen_addresses=''), then restarts it. A `pg_isready` over the socket
// passes in that window, the app starts, connects over TCP, is refused and exits (1): the gate
// stacks' "ensydo-1 exited (1)" in release run 4181 and motion run 4274 (task 9lfFNjCd). So every
// readiness check asks over TCP, as the app connects.
const FILES = ['compose.example.yaml', 'dev/compose.e2e.yaml', 'dev/db.sh'];

describe('database readiness checks', () => {
  it.each(FILES)('%s checks over TCP', (file) => {
    const text = readFileSync(new URL(`../../../${file}`, import.meta.url), 'utf8');
    const checks = text.split('\n').filter((line) => line.includes('pg_isready'));
    expect(checks.length).toBeGreaterThan(0);
    expect(checks.filter((line) => !/ -h \S+/.test(line))).toEqual([]);
  });
});
