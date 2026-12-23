# Android: choices to pick from are connected buttons

In the native Android app, choices you pick a value from have no outlines (4dqBWOL5).

- **On one line: Android's connected buttons** (`ConnectedRow`, `ui/Connected.kt`): 2 dp apart, grey, round at the row's ends, and what's picked turns into a pill in the state ink. A repeat's unit and weekdays, a routine's weekdays, the icon picker's categories (which scroll). **Why:** it's the look Android itself moved to from the joined, outlined bar ([Google's notes](https://github.com/material-components/material-components-android/blob/master/docs/components/ButtonGroup.md)), and one look for one job: chips were outlined in one place, grey or round in others.
- **On several lines: filled chips** (`ChoiceChip`, `ui/Material.kt`), the same colours with our soft corner: reminders, a routine's units. **Why:** connected buttons are one row; round ends in the middle of a wrapped block would say nothing.
- **Drawn by us,** not material3's `ToggleButton`. **Why:** the material3 the app is on doesn't have it yet; replace it when the app moves to one that does.
- **Unchanged:** segmented controls that switch a view or a setting (`Choice`: Icons and Emoji, the theme) and filter chips. **Why:** they match the web's, and weren't part of the question.
