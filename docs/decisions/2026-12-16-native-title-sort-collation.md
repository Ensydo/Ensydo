# Native sorting by title folds case and accents only

The Rust core's list screen sorts by title (View options › Title) by comparing titles with case and accents folded away (Unicode NFD without combining marks, lower-cased), then by code unit; titles equal that way fall back to the manual order. The web sorts with `localeCompare(…, { sensitivity: 'base' })`, the browser's ICU collation.

- **Where they agree:** titles of letters, digits and spaces in any case and with accents (`Écrire`, `apple`, `Banana`), which the vectors (`crates/ensydo-core/fixtures/arrange.fixture.json`) check.
- **Where they can differ:** titles starting with emoji or punctuation (ICU puts them before letters), letters ICU treats as others (`ß` as `ss`, `ø`, `æ`, `ł` as their base letters), and the order among punctuation.
- **Why:** a collator (ICU4X `icu_collator` and its data) would add a large dependency to the native core for an edge of one sorting; the difference moves a few rows, it loses nothing. If users notice, take the collator then and add such titles to the vectors.
