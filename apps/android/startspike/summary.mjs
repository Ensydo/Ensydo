// The spike's Macrobenchmark results as a markdown table: medians (ms) per test, the start
// (TTID, TTFD) and each step of the data path (Start.kt's trace sections).
//   node summary.mjs <…benchmarkData.json>
import { readFileSync } from 'node:fs';

const data = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const steps = ['keystore', 'jna', 'dlopen', 'uniffi', 'seed', 'open', 'query', 'decode'];
const cols = ['timeToInitialDisplayMs', 'timeToFullDisplayMs', ...steps.map((s) => `spike.${s}Ms`)];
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
  const name = b.params ? Object.values(b.params).join(' · ') : b.name;
  const m = b.metrics ?? {};
  const cells = cols.map((c, i) => fmt(m[c]) + (i === 1 ? spread(m[c]) : ''));
  console.log(`| ${name} | ${cells.join(' | ')} |`);
}
