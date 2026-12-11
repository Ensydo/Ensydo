# One sheet; personal preferences sync, screen preferences don't

- **One sheet system:** the date menu on phones uses our `BottomSheet` like every other sheet (vaul-svelte is gone). `data-sheet-no-drag` is the only opt-out from dragging a sheet.
  **Why:** two sheet systems had different gestures and timings, and vaul was a pre-release kept for one component.
- **Preferences about the person sync; those about the screen stay per device.** Synced (settings record): counts in the sidebar (`showCounts`), swipe actions (`swipeRight`, `swipeLeft`), and the like. Per device: filters (Completed per list, [Showing completed tasks is per list](showing-completed-tasks-is-per-list.md); the tag chips are session state), theme, density, text size, widths, the sidebar's state, where task details open, language. Each synced one keeps a copy on the device, so it holds before unlocking.
  **Why:** a swipe changed on one device had to be changed again on every other.
