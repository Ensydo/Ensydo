# A list's layout and view options are per device

> **Superseded in part** by [A list's view type follows the user to their other devices](a-list-s-view-type-follows-the-user.md): the view type (list, board, notebook) syncs across one person's devices; the view options stay per device.

- **Layout (list or board) and every view option of a list (grouping, sorting and its direction,
  lists inside as rows or sections, a board's Completed column, what cards show, title lines, the
  description line) are this device's choice**, kept in `localStorage` (`ensydo:list-looks`, by
  list ID; `nav.looks`, `lib/workspace/list-looks.ts`). Choosing one doesn't write the list
  record.
  **Why:** a list viewed as a list on the phone and as a board on the desktop must stay so. These
  are about what the screen shows, not about the list, like the smart views' options and filters
  (per device too). In a shared list, one member's choice would otherwise change every member's
  view.
- **The list record's `layout` and `view` are each device's starting value** until it chooses: a
  new member or device starts with them. They're set where a list is made: a template or the
  showcase. Saving a template takes the look this device shows; a duplicate looks here like the
  original does.
- **Shared:** everything on the list itself: name, colour, icon, sections and their order, the
  tasks' manual order, the description.
- **Per device, not per person** (synced across one's devices), on purpose: the phone and the
  desktop are exactly where the choices differ.
