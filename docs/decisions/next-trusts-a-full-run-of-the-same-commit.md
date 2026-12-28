# `next` trusts a full run of the same commit

- **A push to `next` skips its run when the very same commit already passed a full `ci.yml` run started by hand**, every job green at the first attempt. Its log names that run; the commits' metadata is still checked. **Why:** the full run is a superset of `next`'s, and with many agents the runners are the bottleneck.
- **The same commit, not the same files, and nothing that needed a second attempt.** Any doubt (a rebase, another commit, a rerun, a red or cancelled job, GitHub not answering) runs as always. **Why:** no gate stands behind this skip until the batch's pull request, so it takes no chances.
- **The pass counts for one day.** **Why:** the run also looks at things outside the repo, such as new security advisories.

This replaces "it never reuses a passed tree" in [`next` has a fast run of its own](2026-12-22-next-has-a-fast-run-of-its-own.md); the rest of that decision stands.
