// The spike's Macrobenchmark results as a markdown table: medians (ms) per test, the start
// (TTID, TTFD) and each step of the data path (Start.kt's trace sections).
//   node summary.mjs <…benchmarkData.json> [logcat.txt]
import { readFileSync } from 'node:fs';

const data = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const steps = ['keystore', 'jna', 'dlopen', 'uniffi', 'seed', 'open', 'query', 'decode'];
const cols = ['timeToInitialDisplayMs', 'timeToFullDisplayMs', ...steps.map((s) => `spike.${s}`)];
/** A metric by its key, or (a trace section's: `spike.<step>FirstMs`) by the key's start */
const metric = (m, c) =>
  m[c] ?? Object.entries(m).find(([k]) => k.startsWith(c) && /^[A-Z]/.test(k.slice(c.length)))?.[1];
const head = ['TTID', 'TTFD (list)', ...steps];
const fmt = (m) => (m ? `${Math.round(m.median)}` : '–');
const spread = (m) => (m ? ` (${Math.round(m.minimum)}–${Math.round(m.maximum)})` : '');
console.log(
  `Medians in ms over ${data.benchmarks[0]?.repeatIterations ?? '?'} cold starts; TTFD with its range.`,
);
console.log(`Device: ${data.context?.build?.model ?? '?'}, ${data.context?.build?.device ?? ''}\n`);
console.log(`| test | ${head.join(' | ')} |`);
console.log(`|---|${head.map(() => '---').join('|')}|`);
for (const b of data.benchmarks) {
  const name = b.name.replace(/^start\[(.*)\]$/, '$1');
  const m = b.metrics ?? {};
  const cells = cols.map((c, i) => fmt(metric(m, c)) + (i === 1 ? spread(metric(m, c)) : ''));
  console.log(`| ${name} | ${cells.join(' | ')} |`);
}
console.log(
  `\nMetrics of the first test: ${Object.keys(data.benchmarks[0]?.metrics ?? {}).join(', ')}`,
);

// The app's own times per start (Start.report: `mode <m>: app 12 · keystore 40 · …`, ms after
// the process started), medians per mode over both compilations.
if (process.argv[3]) {
  const byMode = new Map();
  for (const line of readFileSync(process.argv[3], 'utf8').split('\n')) {
    const m = line.match(/mode (\w+): (.*) \(ms after/);
    if (!m) continue;
    const runs = byMode.get(m[1]) ?? [];
    runs.push(
      Object.fromEntries(
        m[2]
          .split(' · ')
          .map((p) => p.split(' '))
          .map(([k, v]) => [k, Number(v)]),
      ),
    );
    byMode.set(m[1], runs);
  }
  const med = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
  console.log("\nThe app's marks, median ms after the process started (both compilations):\n");
  for (const [mode, runs] of byMode) {
    const keys = [...new Set(runs.flatMap(Object.keys))];
    console.log(
      `- ${mode} (${runs.length}): ${keys.map((k) => `${k} ${med(runs.map((r) => r[k]).filter((x) => x !== undefined))}`).join(' · ')}`,
    );
  }
}
