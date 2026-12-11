#!/usr/bin/env node
// dev/suppressions-shrink.js (CRP634ZP): eslint-suppressions.json lists the lint hits from before
// a rule existed (the UI components rule's raw <button>s, looks on ui components, arbitrary
// values). ESLint itself fails on a new hit and on an entry that's gone (`--prune-suppressions`
// drops it); this fails when the file grows against origin/main: `eslint --suppress-all` would
// otherwise hide new hits. Per rule the total may only fall, and no file may gain any; a renamed
// file keeps its count; a file with no entry on main may gain none. Part of `pnpm check`.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const FILE = 'eslint-suppressions.json';
const git = (...args) =>
  execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
const counts = (json) => {
  const out = {};
  for (const [file, rules] of Object.entries(JSON.parse(json || '{}')))
    for (const [rule, { count }] of Object.entries(rules)) out[`${file}\t${rule}`] = count;
  return out;
};

// The base: where this branch left main. CI's shallow checkouts have no origin/main: fetch
// main's tip there and compare with it (a land/ branch is rebased onto it).
let base;
try {
  base = git('merge-base', 'HEAD', 'origin/main');
} catch {
  if (!process.env.CI) {
    console.log('suppressions-shrink: no origin/main to compare with, skipped');
    process.exit(0);
  }
  try {
    git('fetch', '--quiet', '--depth=1', 'origin', 'main');
    base = git('rev-parse', 'FETCH_HEAD');
  } catch {
    // Some runners' checkouts can't fetch (no credentials for origin): the box's check and
    // dev/land's run the ratchet against origin/main before anything lands.
    console.log('suppressions-shrink: no origin/main to fetch here, skipped');
    process.exit(0);
  }
}
let was;
try {
  was = git('show', `${base}:${FILE}`);
} catch {
  console.log(`suppressions-shrink: origin/main has no ${FILE} yet, this branch brings it`);
  process.exit(0);
}
// Files renamed since the base keep their old path's entries
const renamed = {};
for (const line of git('diff', '-M', '--name-status', base).split('\n')) {
  const [status, from, to] = line.split('\t');
  if (status?.startsWith('R')) renamed[to] = from;
}
const before = counts(was);
const now = counts(readFileSync(FILE, 'utf8'));

const totals = (c) => {
  const out = {};
  for (const [key, n] of Object.entries(c)) {
    const rule = key.split('\t')[1];
    out[rule] = (out[rule] ?? 0) + n;
  }
  return out;
};
const total = totals(before);
const errors = [];
for (const [rule, n] of Object.entries(totals(now)))
  if (n > (total[rule] ?? 0)) errors.push(`${rule}: ${total[rule] ?? 0} → ${n} suppressed hits`);
for (const [key, n] of Object.entries(now)) {
  const [file, rule] = key.split('\t');
  const was = before[key] ?? before[`${renamed[file]}\t${rule}`] ?? 0;
  if (n > was) errors.push(`${file}: ${rule} ${was} → ${n}`);
}

if (errors.length) {
  console.error(
    `suppressions-shrink: ${FILE} grew against origin/main. Fix the new hits instead (the rule's ` +
      `message says how; a real exception takes an eslint-disable comment with its reason):\n  ` +
      errors.join('\n  '),
  );
  process.exit(1);
}
const left = Object.values(now).reduce((a, b) => a + b, 0);
const fell = Object.values(before).reduce((a, b) => a + b, 0) - left;
console.log(
  `suppressions-shrink: ${left} suppressed hits left${fell > 0 ? `, ${fell} fewer` : ''}`,
);
