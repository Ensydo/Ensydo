# The service worker isn't started for the start's files

The service worker registers Static Routing rules (`addRoutes`, Chromium): `/` without a query,
the app's addresses it has remembered, and `/_app/immutable/*` come from its cache without
starting it.

**Why:** with the worker started for them, the page's own load is fast at the median but takes
over a second at p90 (the worker's start-up), against under 200 ms without one.

What index.html preloads (`apps/web/dev/preload.ts`): [index.html preloads what runs before the page, not MainApp](index-html-preloads-what-runs-before-the-page-not-mainapp.md).
