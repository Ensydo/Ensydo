# Showing completed tasks is per list

- **The filter bar's Completed (shown or not, in place or in a Completed section) is chosen per
  list**, in the list's entry of `ensydo:list-looks` (`showDone`, `doneSection`;
  `lib/workspace/list-looks.ts` `doneOf`), like its layout and view options
  ([per device](a-list-s-layout-and-view-options-are-per-device.md)). Not synced.
  **Why:** Completed turned on in one list mustn't show completed tasks in every list.
- **A list without its own choice hides them**, and puts them in a Completed section if the
  device-wide `ensydo:done-section` says so (read, no longer written). The device-wide
  `ensydo:show-done` isn't a list's starting value (then every list would keep showing them until
  turned off one by one); it holds the views that aren't lists (Anytime's Completed).
- A completed task opened from elsewhere (search, a link) turns Completed on in its own list.
