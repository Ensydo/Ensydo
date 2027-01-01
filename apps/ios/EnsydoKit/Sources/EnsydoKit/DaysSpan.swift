import Foundation

/// The days from one to another (`2026-12-28`) as `locale` writes a span of them: "4.–10. Jan.",
/// "28 Dec – 3 Jan". Never with a year, also over the new year: there the formatter adds both years
/// by itself, so each day is written on its own, joined as a span over two months is.
// @feature:calendar.views
public func daysSpan(_ from: String, _ to: String, locale: Locale) -> String {
  let key = "\(locale.identifier) \(from) \(to)" as NSString
  if let said = said.object(forKey: key) { return said as String }
  let words = written(from, to, locale)
  said.setObject(words as NSString, forKey: key)
  return words
}

/// A page asks each time it's drawn, as often as a pinch moves, and the formatters are slow to make.
/// (`NSCache` is safe from any thread.)
private nonisolated(unsafe) let said = NSCache<NSString, NSString>()

private func written(_ from: String, _ to: String, _ locale: Locale) -> String {
  var calendar = Calendar(identifier: .gregorian)
  calendar.timeZone = .gmt
  // Noon: an end at midnight can count as the day before.
  func day(_ iso: String) -> Date? {
    let p = iso.split(separator: "-").compactMap { Int($0) }
    guard p.count == 3 else { return nil }
    return calendar.date(from: DateComponents(year: p[0], month: p[1], day: p[2], hour: 12))
  }
  guard let first = day(from), let last = day(to) else { return "" }

  let spans = DateIntervalFormatter()
  spans.locale = locale
  spans.calendar = calendar
  spans.timeZone = .gmt
  spans.dateTemplate = "dMMM"
  if from.prefix(4) == to.prefix(4) { return spans.string(from: first, to: last) }

  let days = DateFormatter()
  days.locale = locale
  days.calendar = calendar
  days.timeZone = .gmt
  days.setLocalizedDateFormatFromTemplate("dMMM")
  var dash = " – "
  if let january = day("2027-01-29"), let february = day("2027-02-04") {
    let (span, start, end) = (
      spans.string(from: january, to: february), days.string(from: january),
      days.string(from: february)
    )
    if span.hasPrefix(start), span.hasSuffix(end), span.count > start.count + end.count {
      dash = String(span.dropFirst(start.count).dropLast(end.count))
    }
  }
  return days.string(from: first) + dash + days.string(from: last)
}
