# Search by meaning runs on the device, its index sealed per device

Plan and decisions: https://app.ensydo.com/t/RDDu4kBq (user, 2026-11-30); model pick
https://app.ensydo.com/t/56yL9sRm; built in https://app.ensydo.com/t/n232y15P, behind the
`meaning-search` developer flag until the plan's last step.

- **The model runs on the device: Granite Embedding 97M multilingual r2 (Apache-2.0), int8 ONNX on
  onnxruntime-web's WASM backend, with @huggingface/tokenizers** (not all of transformers.js).
  **Why:** the server never sees content; it was the best of what ran on a phone (56yL9sRm), and
  transformers.js would bring sharp and onnxruntime-node along.
- **It isn't in the app: devices download it (74 MB gzipped) from where the server says**
  (`/api/instance` `models`: ENSYDO_MODEL_URL, signed links at /api/models/ to `models/` in the
  ENSYDO_DOWNLOADS_S3_BUCKET, or ENSYDO_MODEL_DIR served at /models/), the files
  named by their SHA-256, which the app checks. The Android app waits for Wi-Fi and charging, phone
  browsers for "Download now", desktops start at once. **Why:** 74 MB in every install would weigh
  on everyone who never uses it; the hash keeps a changed or swapped file out wherever it's hosted;
  where it's hosted can change without an app release (wDz2u6d2).
- **Ensydo's servers: a private Scaleway bucket with signed links** (wDz2u6d2, user 2026-12-03),
  `models/` in the general downloads bucket `ensydo-downloads-<env>` (bbktIlSx, user 2026-12-03:
  later release files go there too; never user data, which keeps its own buckets).
  `/api/models/<sha256>.gz` redirects to a link valid for a minute (200 a day per address, 12 through the server);
  `?via=server` streams it through the server when a device can't reach the bucket, which the app
  tries by itself. **Why:** no third party (Hugging Face, GitHub) sees users' addresses, the files
  can't be linked from elsewhere or fetched in a loop for free, and the bytes skip the container.
  Egress costs €0 up to ~3,000 devices a month. **Not in the self-hosted Docker image:**
  self-hosters set ENSYDO_MODEL_URL (or a bucket) if they want it; the image stays small.
- **ONNX Runtime's WASM (15 MB) ships with the app but isn't installed with it**: the service worker
  leaves it out, devices that use the feature keep it with the model in Cache Storage
  (`ensydo-model`, kept when the service worker tidies). **Why:** its JS and WASM must match
  exactly, which bundling guarantees.
- **One thread.** The app sends no COOP/COEP, so WASM has no threads; measured on one thread
  (desktop Chromium): 27 ms per query, 230 ms per ~160-word passage. **Why:** fast enough for
  typing, and isolation would block cross-origin images and fetches without CORP.
- **Per-device index, int8 vectors in blocks of 500 rows sealed with the storage key**, in a
  database of its own beside the account's (`<database>-meaning`, deleted with it at logout), all
  in a worker's memory while the account is open. **Why:** the plan's per-device index (simpler
  than syncing vectors); int8 costs ~1% of the cosine; blocks keep a change's rewrite small; a
  table in the account's database would raise its version for everyone, flag on or off (every tab
  reloads, every desktop update copies it, an older build can't open it).
- **What's read: a task's title, description (≤5 pieces of ~160 words), checklist and its
  attachments' text; not the list's name**, which the plan had. **Why:** a name every task of a
  list shares made them look alike to the model, and a query's real match stood out less.
- **Related means standing out, not a fixed similarity**: at least 0.08 above the median of all
  tasks' scores for that query and within 0.08 of the best. **Why:** this model's similarities are
  bunched (any query scores 0.6–0.75 against anything; "xyz" scored 0.75), so a floor either finds
  nothing or everything.
- **Keyword results first, in their order, then up to 10 related tasks the words didn't find**,
  asked for 150 ms after typing stops. Not rank fusion, as planned. **Why:** names, codes and typos stay
  keyword territory, and the related tasks come a moment after the words' results: moving rows
  already shown would make Enter open another task than the one on top.
- **The model gets a worker of its own, ended after 2 minutes without indexing or a search.**
  **Why:** it holds ~270 MB; the index's worker (a few MB) stays.

Known limits: tasks completed more than 7 days ago aren't read at start, so they're indexed only
once something read them (Show older), and leave the index only once everything was read; a new
model means indexing everything again (blocks carry the model's ID).
