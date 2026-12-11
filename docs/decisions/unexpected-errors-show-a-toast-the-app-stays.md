# Unexpected errors show a toast, the app stays

An error of ours (a part that throws while rendering or in an effect, an event handler, a promise
nobody waits for) never swaps the app for an error page. A toast at the bottom says "Something
went wrong. Nothing was lost." and the app goes on: the failed part (`Guard`, a
`<svelte:boundary>` around the page, sidebar, list, task panel, phone nav, settings, drag copy) is
built again. Only a part that fails 3 times within 10 s stays away; then the toast says "Part of
the app stopped working. Nothing was lost." and offers Reload. `routes/+error.svelte` is the last
resort (Reload). Network failures get no toast. Every error still goes to the client log.
`lib/crash.svelte.ts`, `CrashCard.svelte`, e2e/crash.spec.ts. Where and how it shows (a round
card, at the top on phones, shared with failures, asking for a report) is
[Crashes and failures share one card](crashes-and-failures-share-one-card.md).

This is the one toast beside [Feedback without toasts](feedback-without-toasts.md): a
crash has no place of its own and must show whatever failed, so it sits in the root layout, over
everything, styled like the Undo pill.

**Why:** the app must always stay usable, Reload is offered only when needed, and saying that
nothing was lost is true (what's written is in IndexedDB the moment it's written). A bare
"500 Internal Error" page for any client error left the user nowhere.
