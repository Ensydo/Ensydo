# How large an account the core holds in memory

**Status: proposed: owner decides.** zQK6zDIE (DR-4 of the architecture review). Of the options below, only a part of 2 is built (the numbers of 2026-12-23).

## What it costs today

The core keeps every record of the account decoded in memory (the kernel's view: `ViewData`, plus the screens' rows), on every client. Measured with `crates/ensydo-core/tests/memory.rs` (resident memory of the test process, release build, one process per size, an account with 40 lists, tasks with dates, tags and notes) and `crates/ensydo-core-uniffi/tests/cold_start.rs` (the Android path: the SQLite store behind the UniFFI core):

|   Tasks | Resident after loading | Start to every record shown | Today first shown | Longest single core call |
| ------: | ---------------------: | --------------------------: | ----------------: | -----------------------: |
|   2,000 |                  26 MB |                           — |                 — |                        — |
|  20,000 |                 224 MB |                   0.4–0.9 s |              6 ms |                   0.47 s |
| 100,000 |             0.9–1.1 GB |                   2.0–4.6 s |              5 ms |                    2.3 s |

- About **9–11 KB of memory per task**, against about 600 bytes of the same task as JSON: the decoded maps (`IndexMap<String, Obj>` of field values with their HLCs), the per-list indexes and the screens' rows each hold their own copies of ids and strings.
- **Today stays fast at any size** (it is read first, by its own index). What grows is everything after it: reading every record, and one core call of 2.3 s at 100,000 tasks that blocks the core's thread (other screens wait for it, though the UI thread doesn't).
- **The web app**, measured again on 2026-12-31 (`apps/web/dev/start-ab.ts --cold`, `--records 100000`: tasks with ~450 characters of notes, 60 % done long ago and so not read at a start, 625 history records; headless Chromium on a 4-core Linux machine; medians of 6 starts in a new browser, the page's process 10 s after its first screen, every record stored before):

  |   Tasks | The page's process | …after a garbage collection | JavaScript objects | The kernel's memory | First screen |
  | ------: | -----------------: | --------------------------: | -----------------: | ------------------: | -----------: |
  |  20,000 |             451 MB |                      325 MB |              52 MB |               57 MB |        1.3 s |
  |  50,000 |             637 MB |                      479 MB |              94 MB |              135 MB |        2.3 s |
  | 100,000 |             885 MB |                      736 MB |             165 MB |              266 MB |        4.8 s |

  The 50,000 row is from a run of its own, with 5 starts.

  Side by side on that machine, the app of 2026-12-23 (ae9ec343e) took 435 MB at 20,000 tasks and 600 MB at 50,000 (316 and 457 MB after a garbage collection), with the first screen as fast: the page has grown by about 4 % since. One commit made all of it (44a5602f5, found by bisecting at 50,000): its patch in `crates/ensydo-wasm/shim/build.sh` that hands text to the WASM with `encodeInto` instead of a loop over the characters. That commit built without the patch takes 441 MB after a garbage collection instead of 460 (4 starts each), and its first screen isn't slower (2.2 against 2.3 s). In Chromium `encodeInto` was also the slower of the two for text of 8 to 700 characters (the patch was measured in Node). The numbers noted on 2026-12-23 themselves (422 and 798 MB, 1.9 and 6.7 s) are from another run and don't compare with the table.

  Before each record's content was kept once in JavaScript and history left out of the view, 100,000 tasks took 929 MB (230 MB of objects, 348 MB in the kernel), against the 798 MB of 2026-12-23.

- **The core since then** (`memory.rs` again, 2026-12-23, with tasks kept without the fields that are their defaults): 101 MB at 20,000 tasks and 489 MB at 100,000, about 5 KB per task. On another machine than the table above, so not a before and after. In the web app a task edited field by field no longer keeps its fields' times in the view (15 % less for 40,000 such tasks: 211 → 179 MB); the native core keeps them, because Updates tells from them when a task was made or assigned.
- A phone gives an app a few hundred MB before the system kills it in the background; 100,000 tasks don't fit there today, 20,000 do.

The nightly `Perf` workflow (`.github/workflows/perf.yml`) measures this at 20,000 and 100,000 tasks against `crates/perf-baseline.json`, so it can't grow unnoticed.

## The options

1. **A hard cap with in-memory views (recommended for now).** Say what we support: an account of up to 50,000 tasks, counted by the core (the core alone, by the first table: about 500 MB, start under 2 s; the whole web app, measured: about 640 MB for the page's process, first screen after 2.3 s); past it the app says so and offers to archive (move done tasks older than a year out of the live set into a file or a separate archive space that is read on demand). Cheap: a count and a screen. It keeps every screen's code as it is.
2. **Make each task smaller in memory.** Intern ids and tag names, drop per-field HLC strings for a packed form, let screens share rows with the view instead of copying. Likely 3–5× less, so the same cap goes further. Moderate work in the kernel and the screens, no change to the format on disk or on the wire.
3. **Database-backed views.** Screens read their rows from the local store (SQLite on Android, IndexedDB on the web) by index instead of from an in-memory model; only the open screens' windows live in memory. Memory then stops growing with the account, but every screen, filter and search becomes a query, the web needs an index layer over IndexedDB, and the sync's merge has to read through the store. The largest change by far; it touches every screen.

**Recommendation:** 1 now, then 2 when an account approaches the cap; 3 only if accounts of several hundred thousand tasks turn out to matter.

**Why:** the measurements show Today, the first screen, is already independent of size (5 ms at 100,000), and every screen that crosses to the native app is now windowed, so the remaining cost is memory and the full read after the first screen, which a cap bounds at once and a smaller footprint pushes back. Database-backed views would remove the ceiling but rewrite every screen for accounts nobody has yet; the nightly guard tells us before one gets close.
