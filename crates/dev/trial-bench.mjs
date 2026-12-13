// The core-pattern trial's timings (crates/docs/adr-001-core-pattern.md, "What was built"): one
// call from JS into each core, and opening a 1,000-item list. Build first with
// crates/dev/trial-wasm.sh, then: node crates/dev/trial-bench.mjs
const binding = await import(
  new URL('../target/trial-wasm/ensydo_trial_wasm.js', import.meta.url).href
);

const record = (i) => ({
  id: `i${i}`,
  spaceId: 's1',
  keyId: 'k1',
  payload: { type: 'item', fields: { title: `Task ${i}`, order: `a${i}` } },
  seq: 1,
  dirty: false,
  rev: 1,
  synced: null,
  pending: null,
});
const N = 20000;
const event = JSON.stringify({ event: 'complete', id: 'i1', now: 'n', stamp: 's' });
const read = JSON.stringify({ output: 'many', records: [record(1)] });
const put = JSON.stringify({ output: 'put', conflicts: [] });
const page = JSON.stringify({
  output: 'records',
  records: Array.from({ length: 1000 }, (_, i) => record(i)),
});

for (const name of ['OwnCore', 'CruxCore']) {
  const core = new binding[name]();
  let t = performance.now();
  for (let i = 0; i < N; i++) {
    // Event, its read, its write: three calls, every request answered.
    const [r] = JSON.parse(core.update(event));
    const [w] = JSON.parse(core.resolve(r.id, read));
    JSON.parse(core.resolve(w.id, put));
  }
  const call = (performance.now() - t) / (N * 3);
  t = performance.now();
  for (let i = 0; i < 50; i++) {
    const requests = JSON.parse(core.update(JSON.stringify({ event: 'open', spaceId: 's1' })));
    core.resolve(requests.find((r) => r.id !== null).id, page);
    JSON.parse(core.view());
  }
  const open = (performance.now() - t) / 50;
  console.log(
    `${name}: ${(call * 1000).toFixed(1)} µs a call, ${open.toFixed(2)} ms to open 1,000 items`,
  );
  core.free();
}
