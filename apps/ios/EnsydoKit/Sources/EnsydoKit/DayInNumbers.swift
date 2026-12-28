import Foundation

/// A day in numbers as Settings says for every device (`Settings.dateFormat`): `dmy` 15.10.2026,
/// `mdy` 10/15/2026, `ymd` 2026-10-15, else as `locale` writes it.
// @feature:settings.formats
public func dayInNumbers(
  _ day: Date, _ order: String, locale: Locale = .autoupdatingCurrent, zone: TimeZone = .autoupdatingCurrent
) -> String {
  var calendar = Calendar(identifier: .gregorian)
  calendar.timeZone = zone
  let parts = calendar.dateComponents([.year, .month, .day], from: day)
  let two = { (n: Int?) in String(format: "%02d", n ?? 0) }
  let (y, m, d) = (String(parts.year ?? 0), two(parts.month), two(parts.day))
  switch order {
  case "dmy": return "\(d).\(m).\(y)"
  case "mdy": return "\(m)/\(d)/\(y)"
  case "ymd": return "\(y)-\(m)-\(d)"
  default:
    var style = Date.FormatStyle(date: .numeric, time: .omitted, locale: locale)
    style.timeZone = zone
    return day.formatted(style)
  }
}
