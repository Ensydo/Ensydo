# No glass

Every surface that was glass or an island is solid. Takes the blur out of [the islands](islands.md); everything else of them stays.

- **No blur anywhere:** no `backdrop-filter` / `backdrop-blur` in the app.
- **Solid, the same colours:** every glass and island colour (`--glass-tint*`, `--island-tint`, the open card's `--open-card-tint`, the light phone pills' 78 %) is mixed over the page's colour instead of over `transparent`, so each surface looks as it did over the plain page and hides what's behind it. **Why:** without the blur a see-through surface would show the rows behind it crisp.
- **Unchanged:** corners, rims, rings, shadows, the header pill, the layout (the header laid over the view, a board running on under the sidebar), the scrims.
- **Checked:** `src/lib/no-glass.test.ts` fails on any blur in `src` and on a glass or island colour mixed over `transparent`.
