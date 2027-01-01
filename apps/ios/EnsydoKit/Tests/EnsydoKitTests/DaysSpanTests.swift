import Foundation
import Testing

@testable import EnsydoKit

/// The same spans as Android's DaysSpanTest: the title over several days reads alike on every app.
// @feature:calendar.views
@Test(arguments: [
  // Over the new year, never with a year.
  ("de_DE", "2026-12-28", "2027-01-03", "28. Dez. – 3. Jan."),
  ("en_GB", "2026-12-28", "2027-01-03", "28 Dec – 3 Jan"),
  ("en_US", "2026-12-28", "2027-01-03", "Dec 28 – Jan 3"),
  ("de_DE", "2026-12-31", "2027-01-02", "31. Dez. – 2. Jan."),
  // Over a month's end.
  ("de_DE", "2027-01-29", "2027-02-04", "29. Jan. – 4. Feb."),
  ("en_GB", "2027-01-29", "2027-02-04", "29 Jan – 4 Feb"),
  ("de_DE", "2028-02-27", "2028-03-04", "27. Feb. – 4. März"),
  ("de_DE", "2028-02-27", "2028-02-29", "27.–29. Feb."),
  // Within a month.
  ("de_DE", "2027-01-01", "2027-01-03", "1.–3. Jan."),
  ("en_GB", "2027-01-01", "2027-01-03", "1–3 Jan"),
  ("en_US", "2027-01-01", "2027-01-03", "Jan 1 – 3"),
  // One day.
  ("de_DE", "2027-01-04", "2027-01-04", "4. Jan."),
  ("en_GB", "2027-01-04", "2027-01-04", "4 Jan"),
  ("en_US", "2027-01-04", "2027-01-04", "Jan 4"),
])
func daysAreNamedByThemselves(_ locale: String, from: String, to: String, said: String) {
  // Unicode's data changed the spaces around the dash from one version to the next.
  func bare(_ text: String) -> String {
    text.replacing(/\s*–\s*/, with: "–").replacing(/\s/, with: " ")
  }
  #expect(bare(daysSpan(from, to, locale: Locale(identifier: locale))) == bare(said))
}
