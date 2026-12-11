# Bottom sheets, the phone keyboard and the tag icon

- **Our own bottom sheet (`BottomSheet.svelte`) instead of a library's snap points.** Half open or full screen; a flick goes on to the next place in its direction, a slow drag to the nearest, and closing wins from 30% of the way down. Focusing something to type in makes the sheet full screen. `data-sheet-no-drag` opts out of dragging.
  **Why:** swiping down was unreliable with vaul-svelte (fast and slow drags snapped back), a pre-release whose snap-point handling isn't ours to fix; the gesture rules are now explicit and tested.
- **The page resizes for the keyboard (`interactive-widget=resizes-content`), and the task sheet turns the keyboard overlay off while open.**
  **Why:** Brave reports the keyboard 48 px too high while it overlays the page (its hidden bottom toolbar counted in), which left a gap above the keyboard; its own resize is correct.
- **Tags use the tag icon, not `#`,** everywhere in the UI (`#` stays as typing syntax in quick add and search).
