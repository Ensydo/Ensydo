# index.html preloads what runs before the page, not MainApp

`dev/preload.ts` names the entries, the root layout and page, and libsodium in index.html
(SvelteKit's fallback names only some of them). It doesn't name MainApp's closure (~110 files,
~2 MB of the start's 3.3 MB): the page `import()`s MainApp as its code runs, while the start
unlocks and reads its data, and Vite's preload helper (`__vite__mapDeps`) then asks for all of
MainApp's files at once: one wave, not one per import level. `oneWave` in dev/preload.ts fails the
build if no start script names them all any more; then MainApp goes back among the roots. This
replaces the MainApp part of
[The start's files are preloaded](the-start-s-files-are-preloaded-the-service-worker-isn-t.md).

**Why:** in the Android app every file comes through one shared pipe from the APK (all ~210 at
once, done after ~330 ms on a recent phone), so preloading MainApp's files held up the page's own:
they finished last, and the page's code ran ~460 ms after the start. Modelled on such a pipe, the
page's code ran ~120–200 ms earlier without them, and the first paint came no later, on a
10,000-row account or an empty one. Naming them with `fetchpriority="low"` was no better.
