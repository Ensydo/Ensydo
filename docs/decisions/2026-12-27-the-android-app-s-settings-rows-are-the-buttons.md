# The Android app's Settings rows are the buttons, with Android's ripple

In the native Android app's Settings (B5TGSvA3, option A of its mock-up), a row that does something
is pressed anywhere across its width, instead of holding a small button at its end:

- **A row is the button:** an action is its words in the action's colour (red when it takes something
  away), a row about a thing (a device, a key) says what a tap does at its end, a choice from a few
  shows its value on a second line and opens a sheet. Rows are at least 56 dp tall, 64 dp with a
  second line (`ActionItem`, `WordRow`, `SelectRow`; `ui/SettingsGroup.kt`).
- **The one main button of a group** (Export, Import) is a filled button in the card's full width.
- **A press ripples** (`LocalRipples`, on Settings' pages and their sheets only). The rest of the app
  keeps its own pressed look.
- **What can't be taken back asks in a sheet** (`ConfirmSheet`), not in a dialog.
- **Switchers** (light, dark, system) stay the connected buttons they were
  ([decision](android-choices-are-connected-buttons.md)). One that stands alone, as Theme does, sits
  on the page under its label, without a card (`BareGroup`).

**Why:** the owner's pick. A page of settings is a page of controls: the small buttons were hard to
hit, looked unlike the settings of an Android phone, and gave no sign of where a press landed. A card
round a single switcher is a box round a box.

The web's Settings stay as they are ([decision](settings-are-grouped-cards.md)).
