# Filters are per device

- **Whether completed tasks show (in place or as a section) is this device's choice, not synced** (chosen per list: [Showing completed tasks is per list](showing-completed-tasks-is-per-list.md)); the tag chips are session state. The settings record keeps its old `showDone`/`doneSection` fields (old records have them), but the app no longer reads or writes them.
  **Why:** a filter is about what this screen shows. Synced, a change on one device (or a settings record arriving while choosing) switched it under the other.
