# A sheet that saves each tap and stays open has Done

> **Not on the iPhone yet:** what this says of the iPhone is built and lands by itself, later (9Y3J7A58).

- **Decision (9Y3J7A58, 31 December 2026).** On Android, the iPhone and the web on a phone, a sheet
  that saves every tap and stays open has Done at the end of its title. It only closes the sheet;
  what's still in a field is written as it would be on leaving the field.

  **Why:** nothing in such a sheet said that a tap was already saved, or how to go on. Swiping it down
  or tapping beside it felt like cancelling.

- **An amount typed for a routine** counts on Done and on a tap beside the sheet, as a date typed in
  When does. Back, Escape, the dialog's X, a swipe down and Skip drop it.

  **Why:** Done and going on elsewhere mean "that's it"; the others turn back.

- **No Done** where a pick closes the sheet, on a page with a way back, in a form with its own Save or
  Add, and in a menu or card under its button.

  **Why:** two ways out side by side raise the question again which of them keeps the change. The one
  exception is When, opened from a task's ⋯ menu: Back leads to the menu, Done closes both.

- **One component per platform:** `SheetDone` (`ui/SheetMenu.kt`, `Look/PickRows.swift`,
  `components/app/SheetDone.svelte`).

- **Nothing stands between the title and Done.** Show all, Hide all and Configure, where they stood
  there (iPhone, web), are the first row under the title. Android's routines keep theirs in the line at
  the foot that says how many are hidden.

  **Why:** in German, or in large letters, the three don't fit side by side on a small phone, and the
  text shouldn't shrink for it.

- **What's typed in the tags' search field isn't added by Done.** Return or its row adds it.

  **Why:** it narrows the tags down; half a word would become a new tag.

| Sheet                         | Android                   | iPhone                 | Web on a phone             |
| ----------------------------- | ------------------------- | ---------------------- | -------------------------- |
| When, the whole sheet         | yes                       | yes                    | its own button at the foot |
| Tags of a task                | yes; not in the ⋯ menu    | yes                    | yes                        |
| Filters (types, people, tags) | yes                       | yes                    | card under its button      |
| Show in calendar              | page of a menu, with Back | yes                    | yes                        |
| Routines, Show on the page    | yes                       | yes                    | card under its button      |
| A routine's amount, any day   | yes                       | yes                    | yes                        |
| A routine's icon and colour   | in the form, with Save    | in the form, with Save | yes                        |
| A tag's colour                | yes                       | in Edit tag, with Save | yes                        |
| A calendar in Settings        | yes                       | yes (before this)      | yes                        |
| Share a list                  | yes                       | yes (before this)      | yes                        |
| Arrange                       | yes                       | yes (before this)      | yes                        |
