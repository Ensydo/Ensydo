#!/usr/bin/env node
// The performance guard (DR-3, zQK6zDIE): compares the scale tests' measurements (JSON lines
// that crates/dev/perf.rs appends to PERF_OUT: { key, us, bytes }) with crates/perf-baseline.json,
// and fails when a time or the bytes crossing the bridge are more than `tolerance` (25 %) above
// it. A time also gets `slackUs` on top: a change of a few µs is the runner's noise, not a
// regression. A key of the baseline that wasn't measured fails too (a measurement went missing);
// a new one is listed. It writes a short Markdown summary to GITHUB_STEP_SUMMARY (or stdout).
//
//   node crates/dev/perf-check.mjs <measured.jsonl>           compare
//   node crates/dev/perf-check.mjs <measured.jsonl> --write   write it as the new baseline
//
// The nightly .github/workflows/perf.yml runs it; the baseline is refreshed from that run's
// artifact (`perf-baseline.json`, written with --write), never by hand-picked numbers.
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const BASELINE = join(dirname(fileURLToPath(import.meta.url)), '..', 'perf-baseline.json');

/** The measurements of a PERF_OUT file by key; a key measured twice keeps its fastest time. */
function measured(text) {
  const out = new Map();
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    const { key, us, bytes } = JSON.parse(line);
    const had = out.get(key);
    out.set(
      key,
      had ? { us: Math.min(had.us, us), bytes: Math.max(had.bytes, bytes) } : { us, bytes },
    );
  }
  return out;
}

/** What's over the baseline, what went missing and what's new. */
function compare(baseline, now) {
  const { tolerance, slackUs, entries } = baseline;
  const over = [];
  const missing = [];
  for (const [key, base] of Object.entries(entries)) {
    const m = now.get(key);
    if (!m) {
      missing.push(key);
      continue;
    }
    const usLimit = base.us * (1 + tolerance) + slackUs;
    const bytesLimit = Math.ceil(base.bytes * (1 + tolerance));
    if (m.us > usLimit) over.push({ key, what: 'µs', base: base.us, now: m.us, limit: usLimit });
    if (m.bytes > bytesLimit)
      over.push({ key, what: 'bytes', base: base.bytes, now: m.bytes, limit: bytesLimit });
  }
  const added = [...now.keys()].filter((k) => !(k in entries));
  return { over, missing, added };
}

const pct = (base, now) =>
  base > 0 ? `${now >= base ? '+' : ''}${Math.round((now / base - 1) * 100)} %` : 'new';

/** The run's summary, in Markdown. */
function summary(baseline, now, { over, missing, added }) {
  const lines = ['## Performance guard', ''];
  const ok = !over.length && !missing.length;
  lines.push(
    ok
      ? `All ${Object.keys(baseline.entries).length} measurements within +${baseline.tolerance * 100} % of the baseline.`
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
    .filter(([k]) => now.has(k))
    .map(([k, b]) => ({ k, b: b.us, n: now.get(k).us }))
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

function main([file, flag]) {
  if (!file) {
    console.error('usage: perf-check.mjs <measured.jsonl> [--write]');
    return 2;
  }
  const now = measured(readFileSync(file, 'utf8'));
  const baseline = JSON.parse(readFileSync(BASELINE, 'utf8'));
  if (flag === '--write') {
    const entries = Object.fromEntries([...now.entries()].sort(([a], [b]) => a.localeCompare(b)));
    writeFileSync(BASELINE, JSON.stringify({ ...baseline, entries }, null, 2) + '\n');
    console.log(`wrote ${now.size} measurements to ${BASELINE}`);
    return 0;
  }
  const result = compare(baseline, now);
  const text = summary(baseline, now, result);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);
  console.log(text);
  return result.over.length || result.missing.length ? 1 : 0;
}

if (import.meta.url === `file://${process.argv[1]}`) process.exitCode = main(process.argv.slice(2));
