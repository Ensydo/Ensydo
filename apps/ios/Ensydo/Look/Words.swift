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
    guard let at = clock(time) else { return time }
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

  static func due(_ due: QuickAdd.Due, evening: Bool = false) -> String {
    let days =
      Calendar.current.dateComponents(
        [.day], from: Calendar.current.startOfDay(for: .now), to: date(due.date)
      ).day ?? 0
    let day =
      switch days {
      case 0 where evening: String(localized: "This Evening")
      case 0: String(localized: "Today")
      case 1: String(localized: "Tomorrow")
      default: date(due.date).formatted(.dateTime.weekday(.abbreviated).day().month(.abbreviated))
      }
    return [day, due.time.map(time)].compactMap { $0 }.joined(separator: ", ")
  }

  /// A day's heading: "Tomorrow", "Saturday".
  static func dayName(_ iso: String, days: Int) -> String {
    switch days {
    case 0: String(localized: "Today")
    case 1: String(localized: "Tomorrow")
    default: date(iso).formatted(.dateTime.weekday(.wide))
    }
  }

  /// Said quietly after it: "Dec 26 · in 3 days".
  static func dayHint(_ iso: String, days: Int) -> String? {
    if days <= 0 { return nil }
    let day = date(iso)
    let today = Calendar.current.date(byAdding: .day, value: -days, to: day) ?? day
    let sameYear = Calendar.current.isDate(day, equalTo: today, toGranularity: .year)
    let written = day.formatted(
      sameYear
        ? .dateTime.day().month(.abbreviated) : .dateTime.day().month(.abbreviated).year())
    // Tomorrow's heading already says how far.
    return days == 1 ? written : written + " · " + String(localized: "in \(days) days")
  }

  /// A card's start, nil without one.
  static func start(_ chip: TaskCard.WhenChip) -> String? {
    guard let start = chip.start else { return chip.someday ? String(localized: "Someday") : nil }
    var out = [day(start), start.time.map(time)].compactMap { $0 }.joined(separator: ", ")
    if let end = chip.ends.map(time) ?? chip.lastDay.map(day) { out += " – " + end }
    return out
  }

  static func deadline(_ chip: TaskCard.WhenChip) -> String? {
    guard let deadline = chip.deadline else { return nil }
    if let left = chip.left, left > 0 { return String(localized: "\(left) days left") }
    return [day(deadline), deadline.time.map(time)].compactMap { $0 }.joined(separator: " ")
  }

  /// A day of the When menu (`QuickDay.kind`).
  static func quick(_ kind: String) -> String {
    switch kind {
    case "today": String(localized: "Today")
    case "evening": String(localized: "This Evening")
    case "tomorrow": String(localized: "Tomorrow")
    case "friday": String(localized: "Friday")
    default: String(localized: "Next week")
    }
  }

  static func symbol(_ kind: String) -> String {
    switch kind {
    case "today": "sun.max"
    case "evening": "moon"
    case "tomorrow": "sunrise"
    default: "calendar"
    }
  }

  static func priority(_ level: Int) -> String {
    switch level {
    case 3: String(localized: "High")
    case 2: String(localized: "Medium")
    case 1: String(localized: "Low")
    default: String(localized: "None")
    }
  }

  /// A day as the core takes it, `2026-12-22`.
  static func iso(_ day: Date) -> String {
    let c = Calendar(identifier: .gregorian).dateComponents([.year, .month, .day], from: day)
    return String(format: "%04d-%02d-%02d", c.year ?? 0, c.month ?? 0, c.day ?? 0)
  }

  /// `18:00` as the core takes it, and back.
  static func clock(_ time: Date) -> String {
    let c = Calendar.current.dateComponents([.hour, .minute], from: time)
    return String(format: "%02d:%02d", c.hour ?? 0, c.minute ?? 0)
  }

  static func clock(_ time: String) -> Date? {
    let parts = time.split(separator: ":").compactMap { Int($0) }
    guard parts.count == 2 else { return nil }
    return Calendar.current.date(bySettingHour: parts[0], minute: parts[1], second: 0, of: .now)
  }

  /// An ISO time as the core writes it, with or without fractions of a second.
  static func moment(_ iso: String) -> Date? {
    (try? Date(iso, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true)))
      ?? (try? Date(iso, strategy: .iso8601))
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
    case "moved" where done.inbox || done.list != nil:
      String(
        localized: "\(done.count) tasks moved to \(done.list ?? String(localized: "Inbox"))")
    case "rescheduled": String(localized: "\(done.count) tasks rescheduled")
    default: nil
    }
  }

  // MARK: Notifications

  static func notice(_ notice: Notice) -> NoticeWords {
    switch notice.subject {
    case .one(let a):
      let line =
        switch a.source {
        case .deadline: String(localized: "Deadline")
        case .snooze: String(localized: "Snoozed")
        case .streak: String(localized: "Last day to keep your streak")
        case .start, .habit: String(localized: "Reminder")
        }
      return NoticeWords(
        title: titled(a.subject?.title),
        body: [line, a.subject.map(place)].compactMap { $0 }.joined(separator: " · "))
    case .routines(let all):
      return NoticeWords(
        title: String(localized: "\(all.count) routines to do"),
        body: all.map { titled($0.subject?.title) }.joined(separator: "\n"))
    case .nudge(let n): return nudge(n)
    case .event(let e):
      return NoticeWords(
        title: titled(e.title),
        body: [event(e), e.location, e.calendar].compactMap { $0 }.filter { !$0.isEmpty }
          .joined(separator: " · "))
    }
  }

  private static func titled(_ title: String?) -> String {
    if let title, !title.isEmpty { title } else { String(localized: "Untitled task") }
  }

  private static func place(_ of: Alarms.Subject) -> String {
    if of.habit { return String(localized: "Routine") }
    if let name = of.listName, !name.isEmpty, !of.inbox { return name }
    return String(localized: "Inbox")
  }

  /// "3 overdue, 1 routine behind", the tasks' titles on one line and a line per routine.
  private static func nudge(_ n: Alarms.Nudge) -> NoticeWords {
    var title: [String] = []
    var lines: [String] = []
    if n.tasks > 0 {
      title.append(String(localized: "\(n.tasks) overdue"))
      var names = n.titles.map(titled)
      let more = n.tasks - names.count
      if more > 0 { names.append(String(localized: "+\(more) more")) }
      lines.append(names.joined(separator: " · "))
    }
    if !n.routines.isEmpty {
      title.append(String(localized: "\(n.routines.count) routines behind"))
      lines += n.routines.map { r in
        let name = titled(r.name)
        return r.why == "due"
          ? String(localized: "\(name): due \(r.days) days ago")
          : String(localized: "\(name): missed \(r.days) times in a row")
      }
    }
    return NoticeWords(title: title.joined(separator: ", "), body: lines.joined(separator: "\n"))
  }

  /// "All day today", "At 14:00", "tomorrow at 00:30".
  private static func event(_ e: Alarms.Event) -> String {
    guard !e.allDay, let start = e.start.time.map(time) else {
      return String(localized: "All day \(within(e.start))")
    }
    return e.start.days == 0
      ? String(localized: "At \(start)") : String(localized: "\(day(e.start)) at \(start)")
  }

  /// A day inside a sentence.
  private static func within(_ fact: DateFact) -> String {
    switch fact.word {
    case .today: String(localized: "today")
    case .tomorrow: String(localized: "tomorrow")
    case .yesterday: String(localized: "yesterday")
    default: day(fact)
    }
  }
}
