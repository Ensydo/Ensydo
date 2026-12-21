# How large an account the core holds in memory

**Status: proposed: owner decides.** zQK6zDIE (DR-4 of the architecture review). Nothing below is built yet beyond the measurement.

## What it costs today

The core keeps every record of the account decoded in memory (the kernel's view: `ViewData`, plus the screens' rows), on every client. Measured with `crates/ensydo-core/tests/memory.rs` (resident memory of the test process, release build, one process per size, an account with 40 lists, tasks with dates, tags and notes) and `crates/ensydo-core-uniffi/tests/cold_start.rs` (the Android path: the SQLite store behind the UniFFI core):

|   Tasks | Resident after loading | Start to every record shown | Today first shown | Longest single core call |
| ------: | ---------------------: | --------------------------: | ----------------: | -----------------------: |
|   2,000 |                  26 MB |                           — |                 — |                        — |
|  20,000 |                 224 MB |                   0.4–0.9 s |              6 ms |                   0.47 s |
| 100,000 |             0.9–1.1 GB |                   2.0–4.6 s |              5 ms |                    2.3 s |

- About **9–11 KB of memory per task**, against about 600 bytes of the same task as JSON: the decoded maps (`IndexMap<String, Obj>` of field values with their HLCs), the per-list indexes and the screens' rows each hold their own copies of ids and strings.
- **Today stays fast at any size** (it is read first, by its own index). What grows is everything after it: reading every record, and one core call of 2.3 s at 100,000 tasks that blocks the core's thread (other screens wait for it, though the UI thread doesn't).
- **The web app was not measured.** `apps/web/e2e-perf` needs the whole e2e stack (server, a browser, an account seeded through sync), which this task judged too costly to run here. It runs the same Rust kernel in WebAssembly, so its heap should be of the same order, with a browser tab's memory limit (a few GB on a desktop, far less on a phone) as the ceiling. Follow-up: run `large-account.spec.ts` with `PERF_TASKS=100000` once and add its heap to this table.
- A phone gives an app a few hundred MB before the system kills it in the background; 100,000 tasks don't fit there today, 20,000 do.

The nightly `Perf` workflow (`.github/workflows/perf.yml`) measures this at 20,000 and 100,000 tasks against `crates/perf-baseline.json`, so it can't grow unnoticed.

## The options

1. **A hard cap with in-memory views (recommended for now).** Say what we support: an account of up to 50,000 tasks (about 500 MB, start under 2 s), counted by the core; past it the app says so and offers to archive (move done tasks older than a year out of the live set into a file or a separate archive space that is read on demand). Cheap: a count and a screen. It keeps every screen's code as it is.
2. **Make each task smaller in memory.** Intern ids and tag names, drop per-field HLC strings for a packed form, let screens share rows with the view instead of copying. Likely 3–5× less, so the same cap goes further. Moderate work in the kernel and the screens, no change to the format on disk or on the wire.
3. **Database-backed views.** Screens read their rows from the local store (SQLite on Android, IndexedDB on the web) by index instead of from an in-memory model; only the open screens' windows live in memory. Memory then stops growing with the account, but every screen, filter and search becomes a query, the web needs an index layer over IndexedDB, and the sync's merge has to read through the store. The largest change by far; it touches every screen.

**Recommendation:** 1 now, then 2 when an account approaches the cap; 3 only if accounts of several hundred thousand tasks turn out to matter.

**Why:** the measurements show Today, the first screen, is already independent of size (5 ms at 100,000), and every screen that crosses to the native app is now windowed, so the remaining cost is memory and the full read after the first screen, which a cap bounds at once and a smaller footprint pushes back. Database-backed views would remove the ceiling but rewrite every screen for accounts nobody has yet; the nightly guard tells us before one gets close.
