import EnsydoKit
import SwiftUI

/// Dates as the rows say them: the core picks which word (`DayWord`), the phone's language and
/// region how it's written.
enum Words {
  static func day(_ fact: DateFact) -> String {
    switch fact.word {
    case .today: String(localized: "Today")
    case .tomorrow: String(localized: "Tomorrow")
    case .yesterday: String(localized: "Yesterday")
    case .weekday: date(fact.date).formatted(.dateTime.weekday(.abbreviated))
    case .date: date(fact.date).formatted(.dateTime.day().month(.abbreviated))
    case .dateWithYear: date(fact.date).formatted(.dateTime.day().month(.abbreviated).year())
    }
  }

  /// `14:00` as the phone tells times.
  static func time(_ time: String) -> String {
    let parts = time.split(separator: ":").compactMap { Int($0) }
    guard parts.count == 2,
      let at = Calendar.current.date(
        bySettingHour: parts[0], minute: parts[1], second: 0, of: .now)
    else { return time }
    return at.formatted(date: .omitted, time: .shortened)
  }

  static func when(_ when: RowDate) -> String {
    switch when.said {
    case .nothing: return ""
    case .time: return when.date.time.map(time) ?? ""
    case .date:
      if when.deadline, let left = when.left, left > 0 { return String(localized: "\(left) days left") }
      return [day(when.date), when.date.time.map(time)].compactMap { $0 }.joined(separator: " ")
    }
  }

  static func due(_ due: QuickAdd.Due) -> String {
    let days =
      Calendar.current.dateComponents(
        [.day], from: Calendar.current.startOfDay(for: .now), to: date(due.date)
      ).day ?? 0
    let day =
      switch days {
      case 0: String(localized: "Today")
      case 1: String(localized: "Tomorrow")
      default: date(due.date).formatted(.dateTime.weekday(.abbreviated).day().month(.abbreviated))
      }
    return [day, due.time.map(time)].compactMap { $0 }.joined(separator: " ")
  }

  /// `2026-12-22` in the phone's time zone.
  static func date(_ iso: String) -> Date {
    let p = iso.split(separator: "-").compactMap { Int($0) }
    guard p.count == 3 else { return .now }
    return Calendar(identifier: .gregorian).date(
      from: DateComponents(year: p[0], month: p[1], day: p[2])) ?? .now
  }

  static func undone(_ done: Undoable) -> String? {
    switch done.kind {
    case "done" where done.movedOn: String(localized: "Done, on to the next date")
    case "done": String(localized: "\(done.count) tasks done")
    case "trashed": String(localized: "\(done.count) tasks deleted")
    default: nil
    }
  }
}
