#!/usr/bin/env node
// The performance guard (DR-3, zQK6zDIE): checks the scale tests' measurements (JSON lines that
// crates/dev/perf.rs appends to PERF_OUT: { key, us, bytes }) and fails when a time, the bytes
// crossing the bridge or the memory held are more than `tolerance` (25 %) above what they were.
//
// Bytes are compared with crates/perf-baseline.json. Times are compared with the same tests of
// the baseline's commit (`timesOf`), measured alternately on the same machine (perf-run.sh):
// GitHub's runners differ by more than the tolerance (0.78 to 1.33 times the baseline within a
// week, xDzlhfj8), so a time of another run says little. The middle of a key's rounds counts, not
// the fastest: one lucky round of the baseline's (410 ms among 489 to 541) made a steady commit look
// 27 % slower. A time also gets `slackUs` on top: a
// change of a few µs is noise, not a regression. A key of the baseline that either side didn't
// measure fails too (a measurement went missing); a new one is listed. It writes a short Markdown
// summary to GITHUB_STEP_SUMMARY (or stdout).
//
//   node crates/dev/perf-check.mjs <measured.jsonl> <reference.jsonl>   compare
//   node crates/dev/perf-check.mjs <measured.jsonl> --write             write it as the new baseline
//
// The nightly .github/workflows/perf.yml runs it; the baseline is refreshed from that run's
// artifact (`perf-baseline.proposed.json`, written with --write), never by hand-picked numbers,
// and `timesOf` with it: the commit on main that was measured.
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const BASELINE = join(dirname(fileURLToPath(import.meta.url)), '..', 'perf-baseline.json');

function median(times) {
  const sorted = times.toSorted((a, b) => a - b);
  const half = sorted.length >> 1;
  return sorted.length % 2 ? sorted[half] : (sorted[half - 1] + sorted[half]) / 2;
}

/** The measurements of a PERF_OUT file by key: the median time of its rounds, the most bytes. */
function measured(text) {
  const rounds = new Map();
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    const { key, us, bytes } = JSON.parse(line);
    const had = rounds.get(key) ?? { times: [], bytes: 0 };
    rounds.set(key, { times: [...had.times, us], bytes: Math.max(had.bytes, bytes) });
  }
  return new Map(
    [...rounds].map(([key, { times, bytes }]) => [
      key,
      { us: Math.round(median(times) * 10) / 10, bytes },
    ]),
  );
}

/** What's over the limit, what went missing and what's new. */
function compare(baseline, now, reference) {
  const { tolerance, slackUs, entries } = baseline;
  const over = [];
  const missing = [];
  for (const [key, { bytes }] of Object.entries(entries)) {
    const m = now.get(key);
    const ref = reference.get(key);
    if (!m) missing.push(key);
    if (!ref) missing.push(`${key} (reference)`);
    if (!m || !ref) continue;
    if (m.us > ref.us * (1 + tolerance) + slackUs)
      over.push({ key, what: 'µs', base: ref.us, now: m.us });
    if (m.bytes > Math.ceil(bytes * (1 + tolerance)))
      over.push({ key, what: 'bytes', base: bytes, now: m.bytes });
  }
  const added = [...now.keys()].filter((k) => !(k in entries));
  return { over, missing, added };
}

const pct = (base, now) =>
  base > 0 ? `${now >= base ? '+' : ''}${Math.round((now / base - 1) * 100)} %` : 'new';

/** The run's summary, in Markdown. */
function summary(baseline, now, reference, { over, missing, added }) {
  const lines = ['## Performance guard', ''];
  const ok = !over.length && !missing.length;
  lines.push(
    ok
      ? `All ${Object.keys(baseline.entries).length} measurements within +${baseline.tolerance * 100} % of the baseline (times: of ${baseline.timesOf.slice(0, 9)} on this machine).`
      : `**${over.length} over the baseline, ${missing.length} missing** (limit: +${baseline.tolerance * 100} %, times +${baseline.slackUs} µs).`,
  );
  if (over.length) {
    lines.push('', '| Measurement | | Baseline | Now | Change |', '|---|---|--:|--:|--:|');
    for (const o of over)
      lines.push(`| \`${o.key}\` | ${o.what} | ${o.base} | ${o.now} | ${pct(o.base, o.now)} |`);
  }
  if (missing.length) lines.push('', `Missing: ${missing.map((k) => `\`${k}\``).join(', ')}`);
  if (added.length) lines.push('', `New (not in the baseline): ${added.length}`);
  // The largest moves either way, so a trend shows before it fails.
  const moves = Object.entries(baseline.entries)
    .filter(([k]) => now.has(k) && reference.has(k))
    .map(([k]) => ({ k, b: reference.get(k).us, n: now.get(k).us }))
    .filter((m) => m.b >= 100)
    .sort((x, y) => Math.abs(y.n / y.b - 1) - Math.abs(x.n / x.b - 1))
    .slice(0, 8);
  if (moves.length) {
    lines.push('', '<details><summary>Largest changes in time (of those ≥ 100 µs)</summary>', '');
    lines.push('| Measurement | Baseline µs | Now µs | Change |', '|---|--:|--:|--:|');
    for (const m of moves) lines.push(`| \`${m.k}\` | ${m.b} | ${m.n} | ${pct(m.b, m.n)} |`);
    lines.push('', '</details>');
  }
  return lines.join('\n') + '\n';
}

function main([file, other]) {
  if (!file || !other) {
    console.error('usage: perf-check.mjs <measured.jsonl> <reference.jsonl> | --write');
    return 2;
  }
  const now = measured(readFileSync(file, 'utf8'));
  const baseline = JSON.parse(readFileSync(BASELINE, 'utf8'));
  if (other === '--write') {
    const entries = Object.fromEntries([...now.entries()].sort(([a], [b]) => a.localeCompare(b)));
    writeFileSync(BASELINE, JSON.stringify({ ...baseline, entries }, null, 2) + '\n');
    console.log(`wrote ${now.size} measurements to ${BASELINE}`);
    return 0;
  }
  const reference = measured(readFileSync(other, 'utf8'));
  const result = compare(baseline, now, reference);
  const text = summary(baseline, now, reference, result);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);
  console.log(text);
  return result.over.length || result.missing.length ? 1 : 0;
}

if (import.meta.url === `file://${process.argv[1]}`) process.exitCode = main(process.argv.slice(2));
