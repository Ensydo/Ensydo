# `next` has a fast run of its own

- **Pushes to `next` run a fixed, light part of `ci.yml`**, and the branch lands on main in batches, as pull requests with the full gate. **Why:** with many agents pushing at once, a pull request each keeps the merge queue busy with full runs; a broken commit should still be found within minutes, while its author is at it.
- **The same parts run whatever a push changed.** **Why:** of the pushes that wait for a run only the newest gets one, so a plan from its own diff would leave the others' unchecked.
- **The run is never cancelled; waiting pushes collapse into the newest.** **Why:** with cancelling, steady pushes would never let a run finish.
- **Its summary check is `next`, not `gate`, its runs don't count for a release, and it never reuses or marks a passed tree.** **Why:** GitHub counts a required check by name and commit, so a `gate` from the light run could let the same commit past main's ruleset.
