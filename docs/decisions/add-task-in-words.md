# + Task in the header, and the add row is one line

- **The header's + says what it adds** (desktop): a split button "+ Task" in the same place on every list, view and board. One click opens the new task's card where you are, in Today with today's date; the arrow holds what else the view takes (Note, Routine, Section). Where only notes go it is "+ Note": in the Notes view without an arrow, in a notebook with the rest behind it.
  **Why:** in Today nothing on the page said how to add a task; the small grey + opened a menu first.
- **The title goes first:** where the pane is too narrow for the title and the words, the header has the plain + with everything in its menu. Phones keep their blue +.
- **The add row is one line as wide as a task,** "+ Add a task to Today", and all of it adds the task; Note and Routine sit at its end, where the view takes them. Its room is always kept, and its last pixels lie over the gap above the next heading, so nothing moves as it comes and goes. A group whose name isn't a place (Later, No date, Pinned) goes unnamed on it.
  **Why:** it should look like the next empty row, and a small target at its start was easy to miss.
- Both are built from `components/ui` (`SplitButton`, `AddLine`, `AddButton`).
