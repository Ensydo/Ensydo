// The core's timings: one update and its two resolves from JS (median µs a call), and opening a
// 1,000-item list and reading its view (the trial measured 5.6 µs a call). Build first with
// crates/dev/core-wasm.sh, then: node crates/dev/core-bench.mjs
const { Core } = await import(
  new URL('../target/core-wasm/ensydo_core_wasm.js', import.meta.url).href
);

const record = (i) => ({
  id: `i${i}`,
  spaceId: 's1',
  keyId: 'k1',
  payload: {
    type: 'item',
    schema: 4,
    t: '0000000070000dev1',
    fields: { title: `Task ${i}`, order: `a${String(i).padStart(5, '0')}` },
  },
  seq: 1,
  dirty: false,
  rev: 1,
  synced: null,
  pending: null,
});
const empty = new Uint8Array(0);
const send = (core, event) => {
  const m = core.update(JSON.stringify(event), empty);
  const requests = JSON.parse(m.json);
  m.free();
  return requests;
};
const answer = (core, id, a) => {
  const m = core.resolve(id, JSON.stringify(a), empty);
  const requests = JSON.parse(m.json);
  m.free();
  return requests;
};
const median = (xs) => xs.sort((a, b) => a - b)[xs.length >> 1];
const asking = (requests) => requests.find((r) => r.id !== null);

const core = new Core();
const complete = { feature: 'complete', event: 'complete', id: 'i1', now: 'n', stamp: 's' };
const put = { answer: 'put', conflicts: [] };
const times = [];
for (let i = 0; i < 20000; i++) {
  // Event, its read, its write: three calls, every request answered.
  const t = performance.now();
  const read = asking(send(core, complete));
  const write = asking(answer(core, read.id, { answer: 'many', records: [record(1)] }));
  answer(core, write.id, put);
  times.push((performance.now() - t) / 3);
}
const call = median(times);

const page = { answer: 'records', records: Array.from({ length: 1000 }, (_, i) => record(i)) };
const opens = [];
for (let i = 0; i < 50; i++) {
  const t = performance.now();
  const read = asking(send(core, { feature: 'list', event: 'open', spaceId: 's1' }));
  answer(core, read.id, page);
  JSON.parse(core.view());
  opens.push(performance.now() - t);
}
console.log(
  `Core: ${(call * 1000).toFixed(1)} µs a call (median), ${median(opens).toFixed(2)} ms to open 1,000 items`,
);
core.free();
