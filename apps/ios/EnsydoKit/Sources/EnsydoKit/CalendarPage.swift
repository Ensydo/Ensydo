import Foundation

/// The calendar's month as the core has it (screens/calendar_page.rs).
public struct CalendarMonth: Hashable, Sendable, Decodable {
  public enum Kind: String, Sendable, Decodable {
    case event, task, deadline
    /// A repeating task's later day.
    case ghost
  }
  public struct Item: Hashable, Sendable, Decodable, Identifiable {
    public let key: String
    public let kind: Kind
    public let taskId: String?
    public let listId: String?
    public let title: String
    public let color: String?
    /// An event that leaves the time free.
    public let free: Bool
    public let done: Bool
    public let due: Bool
    /// Its list is the user's to look at only; nil: no.
    public let lookOnly: Bool?
    public var id: String { key }
  }
  /// One over several days of a week.
  public struct Bar: Hashable, Sendable, Decodable, Identifiable {
    public let key: String
    /// The first and last of the week's days, from 0.
    public let start: Int
    public let end: Int
    /// Which line under the date.
    public let line: Int
    /// It goes on in the week before or after.
    public let cutStart: Bool
    public let cutEnd: Bool
    public let taskId: String?
    public let listId: String?
    public let title: String
    public let color: String?
    public let free: Bool
    /// Its list is the user's to look at only; nil: no.
    public let lookOnly: Bool?
    public var id: String { key }
  }
  public struct Day: Hashable, Sendable, Decodable, Identifiable {
    public let date: String
    public let day: Int
    public let inMonth: Bool
    public let today: Bool
    /// The lines its bars take.
    public let barLines: [Int]
    public let items: [Item]
    /// Those beyond the items sent.
    public let more: Int
    public var id: String { date }

    /// What fits in `lines` lines: the items with the line each is on, between the bars; and how
    /// many don't, which take the last line ("+3").
    public func fit(_ lines: Int) -> (items: [(line: Int, item: Item)], more: Int) {
      let taken = Set(barLines)
      let free = (0..<max(lines, 0)).filter { !taken.contains($0) }
      let hidden = barLines.count { $0 >= lines }
      let all = items.count + more + hidden
      if hidden == 0, more == 0, items.count <= free.count {
        return (Array(zip(free, items)).map { (line: $0, item: $1) }, 0)
      }
      let shown = Array(zip(free.dropLast(), items)).map { (line: $0, item: $1) }
      return (shown, all - shown.count)
    }
  }
  public struct Week: Hashable, Sendable, Decodable, Identifiable {
    public let days: [Day]
    public let bars: [Bar]
    public var id: String { days.first?.date ?? "" }
  }
  /// `2026-12`
  public let month: String
  public let prev: String
  public let next: String
  public let thisMonth: String
  public let today: String
  /// When the next day starts, ms.
  public let nextDayAt: Int64?
  /// Sunday is 0.
  public let weekdays: [Int]
  public let weeks: [Week]
}

/// Days in a row as the core has them (screens/calendar_days.rs).
public struct CalendarDays: Hashable, Sendable, Decodable {
  /// Something at a time of its day.
  public struct Block: Hashable, Sendable, Decodable, Identifiable {
    public let item: CalendarMonth.Item
    /// Minutes from midnight; the same twice for a time without a length.
    public let start: Int
    public let end: Int
    /// A time without a length.
    public let point: Bool
    /// Its column among those it overlaps, from 0, and how many they share.
    public let column: Int
    public let columns: Int
    public var id: String { item.key }

    /// `09:30`; midnight at the day's end is `00:00`.
    public static func clock(_ minutes: Int) -> String {
      String(format: "%02d:%02d", minutes / 60 % 24, minutes % 60)
    }
    public var from: String { Self.clock(start) }
    public var to: String? { end > start ? Self.clock(end) : nil }
  }
  public struct Day: Hashable, Sendable, Decodable, Identifiable {
    public let date: String
    public let day: Int
    public let weekday: Int
    public let today: Bool
    /// What covers it whole.
    public let spans: [CalendarMonth.Item]
    public let untimed: [CalendarMonth.Item]
    /// By start.
    public let blocks: [Block]
    /// Nil after today, and when no routine shows.
    public let ring: DayRing?
    /// Nil before today.
    public let plan: DayPlan?
    public var id: String { date }
    public var empty: Bool { spans.isEmpty && untimed.isEmpty && blocks.isEmpty }
  }
  public let from: String
  public let prev: String
  public let next: String
  public let today: String
  /// When the next day starts, ms.
  public let nextDayAt: Int64?
  /// When today's free stretches are others, ms: only while what's to schedule is shown.
  public let planMovesAt: Int64?
  /// When dates are to be told anew.
  public var changesAt: Int64? { [nextDayAt, planMovesAt].compactMap { $0 }.min() }
  /// Those over several days, on the lines above the untimed ones.
  public let bars: [CalendarMonth.Bar]
  public let days: [Day]
  /// Those the days' rings count, in their order.
  public var routines: [DayRing.Routine] { counted ?? [] }
  private let counted: [DayRing.Routine]?

  private enum CodingKeys: String, CodingKey {
    case from, prev, next, today, nextDayAt, planMovesAt, bars, days
    case counted = "routines"
  }
}
