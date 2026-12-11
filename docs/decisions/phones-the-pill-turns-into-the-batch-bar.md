# Phones: the pill turns into the batch bar

- **The pill is the action surface for whatever the screen is about.** Nothing open: navigation
  and +. Tasks selected: the selection's actions. One task open: the card has them (the pill steps
  aside). **Why:** a second bar over the pill is a different look (its own border, corners and
  shadow) for the same place on the screen. Desktops keep their bar over the list pane (it looks
  more like a desktop app's).
- **One surface:** MobileNav stays while tasks are picked and shows the batch bar's buttons in its
  row, its own buttons hidden. The pill's surface morphs to the bar's shape (`morphClip`,
  `MOTION.morph`, `EASE.inOut`) and its old buttons fade out over the new ones (`fadeCopy`), both
  ways: as tasks get picked and as the selection goes (X, Back, an action that ends it). A menu
  open as tasks get picked just goes.
- **Undo while picking:** the pill is the bar, so Undo is the dock (UndoDock).
- e2e `batch-pill.spec.ts`; motion scenario `phone-batch-bar`.
