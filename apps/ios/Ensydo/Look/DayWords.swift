import EnsydoGlance
import SwiftUI

/// Dates as the rows say them: the core picks which word (`DayWord`), the phone's language and
/// region how it's written. Here what the Today widget says too.
enum Words {
  static func day(_ fact: DateFact) -> String {
    switch fact.word {
    case .today: String(localized: "Today")
    case .tomorrow: String(localized: "Tomorrow")
    case .yesterday: String(localized: "Yesterday")
    case .weekday: date(fact.date).formatted(.dateTime.weekday(.wide))
    case .date: date(fact.date).formatted(.dateTime.day().month(.abbreviated))
    case .dateWithYear: date(fact.date).formatted(.dateTime.day().month(.abbreviated).year())
    }
  }

  /// `14:00` as `locale` tells times.
  static func time(_ time: String, in locale: Locale) -> String {
    guard let at = clock(time) else { return time }
    return at.formatted(Date.FormatStyle(date: .omitted, time: .shortened, locale: locale))
  }

  /// The phone's, with the clock the setting says (`auto`, `12` or `24`).
  static func locale(clock: String) -> Locale {
    guard clock == "12" || clock == "24" else { return .autoupdatingCurrent }
    var parts = Locale.Components(locale: .current)
    parts.hourCycle = clock == "24" ? .zeroToTwentyThree : .oneToTwelve
    return Locale(components: parts)
  }

  static func clock(_ time: String) -> Date? {
    let parts = time.split(separator: ":").compactMap { Int($0) }
    guard parts.count == 2 else { return nil }
    return Calendar.current.date(bySettingHour: parts[0], minute: parts[1], second: 0, of: .now)
  }

  /// The day of an ISO date.
  static func date(_ iso: String) -> Date {
    let p = iso.split(separator: "-").compactMap { Int($0) }
    guard p.count == 3 else { return .now }
    return Calendar(identifier: .gregorian).date(
      from: DateComponents(year: p[0], month: p[1], day: p[2])) ?? .now
  }

  static func priority(_ level: Int) -> String {
    switch level {
    case 3: String(localized: "High")
    case 2: String(localized: "Medium")
    case 1: String(localized: "Low")
    default: String(localized: "None")
    }
  }
}
