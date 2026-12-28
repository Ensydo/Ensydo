import EnsydoKit
import Foundation

/// Repeats and reminders in words, from the core's facts.
extension Words {
  /// What the Repeat tile says: "Weekly, 5 times left".
  static func repeats(_ r: RepeatFacts) -> String {
    let every =
      if r.interval == 1 {
        switch r.freq {
        case .daily: String(localized: "Daily")
        case .weekly: String(localized: "Weekly")
        case .monthly: String(localized: "Monthly")
        case .yearly: String(localized: "Yearly")
        }
      } else {
        Self.every(r)
      }
    let on =
      if r.workdays {
        String(localized: "Every weekday")
      } else if !r.ownDays.isEmpty {
        String(localized: "\(every) on \(r.ownDays.map { weekday($0) }.joined(separator: ", "))")
      } else if r.freq == .monthly, r.last {
        String(localized: "\(every) on the last day")
      } else {
        every
      }
    let base = r.fromDone ? String(localized: "\(on) after completion") : on
    if r.paused { return String(localized: "\(base), paused") }
    if let left = r.left { return base + ", " + String(localized: "\(left) times left") }
    if let until = r.untilDay { return String(localized: "\(base), until \(day(until))") }
    return base
  }

  /// The rule in full, as the repeat page's head says it.
  static func repeatSummary(_ r: RepeatFacts?, start: String?) -> String {
    guard let r else { return String(localized: "Doesn’t repeat") }
    let every = every(r)
    let text =
      switch r.freq {
      case _ where r.workdays: String(localized: "Every weekday")
      case .daily: every
      case .weekly:
        if r.days.count == 1, r.interval == 1 {
          String(localized: "Every \(weekday(r.days[0], full: true))")
        } else {
          every + ": "
            + r.days.map { weekday($0, full: r.days.count == 1) }.joined(separator: ", ")
        }
      case .monthly:
        r.last
          ? String(localized: "\(every) on the last day")
          : String(localized: "\(every) on day \(String(r.monthDay))")
      case .yearly: String(localized: "\(every) on \(start.map(shortDate) ?? "")")
      }
    return r.paused ? String(localized: "\(text), paused") : text
  }

  private static func every(_ r: RepeatFacts) -> String {
    switch r.freq {
    case .daily: String(localized: "Every \(r.interval) days")
    case .weekly: String(localized: "Every \(r.interval) weeks")
    case .monthly: String(localized: "Every \(r.interval) months")
    case .yearly: String(localized: "Every \(r.interval) years")
    }
  }

  /// The unit after "Every 2".
  static func step(_ r: RepeatFacts) -> String {
    switch r.freq {
    case .daily: String(localized: "\(r.interval) days")
    case .weekly: String(localized: "\(r.interval) weeks")
    case .monthly: String(localized: "\(r.interval) months")
    case .yearly: String(localized: "\(r.interval) years")
    }
  }

  static func repeatEnd(_ r: RepeatFacts) -> String {
    if let left = r.left { return String(localized: "After \(left) times") }
    if let until = r.until { return String(localized: "On \(shortDate(until))") }
    return String(localized: "Never")
  }

  /// 0 Sunday … 6 Saturday.
  static func weekday(_ day: Int, full: Bool = false) -> String {
    let all = full ? Calendar.current.standaloneWeekdaySymbols : Calendar.current.shortStandaloneWeekdaySymbols
    return all.indices.contains(day) ? all[day] : ""
  }

  static func shortWeekday(_ iso: String) -> String {
    date(iso).formatted(.dateTime.weekday(.abbreviated))
  }

  static func shortDate(_ iso: String) -> String {
    date(iso).formatted(.dateTime.day().month(.abbreviated))
  }

  /// "Fri, Dec 19", with the year when it isn't this one.
  static func longDate(_ fact: DateFact) -> String {
    let format = Date.FormatStyle.dateTime.weekday(.abbreviated).day().month(.abbreviated)
    return date(fact.date).formatted(fact.word == .dateWithYear ? format.year() : format)
  }

  /// What the Reminders row says: when the one fires, or how many are set.
  static func remindersSet(_ all: [TaskCard.Reminder]) -> String {
    guard let one = all.first else { return String(localized: "None") }
    if all.count > 1 { return String(localized: "\(all.count) set") }
    guard let fires = one.fires else { return reminder(one.word) }
    return [day(fires), fires.time.map(time)].compactMap { $0 }.joined(separator: " ")
  }

  /// "15 minutes before", "1 day before, 9:00".
  static func reminder(_ word: ReminderWord) -> String {
    let at = word.time.map(time) ?? ""
    return switch word.kind {
    case .onTime: String(localized: "When it’s due")
    case .before: String(localized: "\(amount(word)) before")
    case .after: String(localized: "\(amount(word)) after")
    case .sameDay, .at: String(localized: "On the day, \(at)")
    case .daysBefore: String(localized: "\(amount(word)) before, \(at)")
    case .daysAfter: String(localized: "\(amount(word)) after, \(at)")
    }
  }

  /// A chip, under a label that says the rest: "15 minutes", "1 day".
  static func reminderChip(_ word: ReminderWord) -> String {
    switch word.kind {
    case .onTime: String(localized: "On time")
    case .sameDay: String(localized: "On the day")
    case .at: word.time.map(time) ?? ""
    case .before, .after, .daysBefore, .daysAfter: amount(word)
    }
  }

  /// The wheel's units, in minutes.
  static func reminderUnit(_ minutes: Int) -> String {
    switch minutes {
    case 1: String(localized: "minutes")
    case 60: String(localized: "hours")
    case 1440: String(localized: "days")
    default: String(localized: "weeks")
    }
  }

  /// The wheel's days: "On the day", "3 days before".
  static func reminderDay(_ days: Int) -> String {
    let amount = String(localized: "\(days) days")
    return days == 0 ? String(localized: "On the day") : String(localized: "\(amount) before")
  }

  private static func amount(_ word: ReminderWord) -> String {
    switch word.unit {
    case .minute: String(localized: "\(word.amount) minutes")
    case .hour: String(localized: "\(word.amount) hours")
    case .day: String(localized: "\(word.amount) days")
    case .week: String(localized: "\(word.amount) weeks")
    }
  }

  /// What a date typed in words reads as, in a line.
  static func reading(_ r: WhenReading) -> String {
    if r.someday { return String(localized: "Someday") }
    let start = r.start.map { start in
      [r.evening ? String(localized: "This Evening") : day(start), start.time.map(time)]
        .compactMap { $0 }.joined(separator: ", ")
    }
    let deadline = r.deadline.map { fact in
      let at = [day(fact), fact.time.map(time)].compactMap { $0 }.joined(separator: " ")
      return String(localized: "Deadline") + " " + at
    }
    return [start, r.repeat.map(repeats), deadline].compactMap { $0 }.joined(separator: " · ")
  }
}
