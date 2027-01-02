# Lists without an add field; Completed is a filter

> **Superseded in part** by [+ Task in the header, and the add row is one line](add-task-in-words.md): how the add rows and the header's + look and what one click does.
>
> **Superseded in part:** views that gather tasks (Today, Upcoming, tags, filters) have no add field either; on desktop they end in an Add a task row and T writes the task in a card (`SmartView`).

- **A list has no add field above its tasks** (desktop). Each part (the tasks without a section, every section) ends in a very muted "Add a task" row, and exactly one shows at a time: the part under the pointer's, else the one of the tasks without a section. The others keep their room, invisible, so nothing moves as they fade (layout.css `[data-add-row]`). It opens the new task's card at the part's end. N still writes one at the list's top (over a task: below it; over a section's heading: at its top). Views that gather tasks (Today, Anytime, tags, filters) keep their add field with quick add. Phones keep their +. A leading `note:` still makes a note.
  **Why:** an almost empty list looked unfinished, with the field, an empty section and a Completed section stacked.
- **The header's + in a list grouped by section adds a section at the end** (named at once); in other lists it writes a new task.
  **Why:** tasks are added in the parts.
- **Completed tasks don't have a section of their own by default: "Completed" (with the count) in the filter bar, where the tag chips are, shows them where they were**, ticked, among the open ones (in their section, by their place; in a sorted list, where the sorting puts them). Chosen per list on the device ([Showing completed tasks is per list](showing-completed-tasks-is-per-list.md)); opening a completed task from search chooses it. While a task is dragged, a Completed drop target still shows at the list's end. A board keeps its Completed column.
  **Why:** a list's done work belongs where it was done, and a Completed section made a sparse list look cluttered.
