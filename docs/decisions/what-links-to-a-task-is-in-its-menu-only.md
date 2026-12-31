# What links to a task is in its ⋯ menu only

- **Decision (dWSuNya2, 31 December 2026).** The tasks and notes that link to a task or note are a
  list behind one entry of its ⋯ menu, **Mentioned in (n)** under More (on the iPhone, whose menu
  has no More, after Copy link). Nothing about them is on
  the task itself, in rows or in the notes list.

  **Why:** the owner's words: "could we hide 8 behind a 3-dot menu more item? i don't want it front
  and center". It's looked up now and then, not part of reading a task.

- **When nothing links to it, there is no entry.**

  **Why:** that's most tasks, and an entry that opens an empty list is one more line to read for
  nothing. On Android, where the number comes a frame after the menu, it's the last entry of More, so it
  moves nothing else.

- **It's worked out on the device, from what the device has** (`ensydo_kernel::mentions`): titles,
  descriptions, checklists and comments of the tasks it can decrypt. What's in the trash is left
  out, the done ones come last.

  **Why:** the server can't read links, and it needs no rule of its own for who may see what: a
  mention in a list someone isn't in isn't on their device. It isn't told that there's more, either.

- **No record is kept of a link.** The index (which task's text names which link) is in memory,
  read once in small steps after the start and then per changed task.

  **Why:** a stored back-link could disagree with the text it came from, and would sync something
  every device can work out itself.
