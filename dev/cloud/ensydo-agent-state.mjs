#!/usr/bin/env node
// ensydo-agent-state.mjs pack <cli home> | restore <cli home>
// The paired agent's login, small enough for an environment variable (ENSYDO_AGENT_STATE):
// session.json plus the meta rows that unlock the master key (sealedMasterKey + sessionKeyCopy,
// Ensydo crates/ensydo-kernel src/account.rs bind_device) and the agent's setup marks. Records, cursors
// and the rest are left out: the CLI creates the tables and pulls everything again
// (apps/cli/src/storage.ts open, session.ts withEngine). A full ensydo.db is ~10 MB.
// pack prints base64 JSON; restore reads it from ENSYDO_AGENT_STATE (or stdin) and writes a
// new session.json + ensydo.db. Credential: never print it into logs.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, writeFileSync, mkdirSync, existsSync, chmodSync } from 'node:fs';
import { join } from 'node:path';

const KEYS = [
  'sealedMasterKey',
  'sessionKeyCopy',
  'identityRegistered:kem',
  'profileSpace',
  'profileSent',
];
const [cmd, home] = process.argv.slice(2);
if (!home || !['pack', 'restore'].includes(cmd)) {
  console.error('usage: ensydo-agent-state.mjs pack|restore <cli home>');
  process.exit(2);
}
if (cmd === 'pack') {
  const db = new DatabaseSync(join(home, 'ensydo.db'), { readOnly: true });
  const meta = {};
  for (const k of KEYS) {
    const row = db.prepare('select value from meta where key = ?').get(k);
    if (row) meta[k] = row.value;
  }
  if (!meta.sealedMasterKey) {
    console.error('This CLI home is not unlocked (no sealedMasterKey): pair it first.');
    process.exit(1);
  }
  const session = JSON.parse(readFileSync(join(home, 'session.json'), 'utf8'));
  process.stdout.write(
    Buffer.from(JSON.stringify({ v: 1, session, meta })).toString('base64') + '\n',
  );
} else {
  const raw = (process.env.ENSYDO_AGENT_STATE || readFileSync(0, 'utf8')).trim();
  let state;
  try {
    state = JSON.parse(Buffer.from(raw, 'base64').toString('utf8'));
  } catch {
    console.error("ENSYDO_AGENT_STATE isn't base64 JSON from `ensydo-agent-state.mjs pack`.");
    process.exit(1);
  }
  if (state.v !== 1 || !state.session?.token || !state.meta?.sealedMasterKey) {
    console.error('ENSYDO_AGENT_STATE lacks the session or the sealed master key.');
    process.exit(1);
  }
  mkdirSync(home, { recursive: true, mode: 0o700 });
  const dbFile = join(home, 'ensydo.db');
  if (existsSync(dbFile)) {
    console.error(`${dbFile} exists already: not overwriting.`);
    process.exit(1);
  }
  const db = new DatabaseSync(dbFile);
  db.exec('create table if not exists meta (key text primary key, value text not null)');
  const put = db.prepare('insert or replace into meta (key, value) values (?, ?)');
  for (const [k, v] of Object.entries(state.meta)) if (KEYS.includes(k)) put.run(k, String(v));
  db.close();
  chmodSync(dbFile, 0o600);
  writeFileSync(join(home, 'session.json'), JSON.stringify(state.session, null, 2) + '\n', {
    mode: 0o600,
  });
}
