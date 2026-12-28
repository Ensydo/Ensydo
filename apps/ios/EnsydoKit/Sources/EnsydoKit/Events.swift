import Foundation

/// A calendar's event as a day among the tasks shows it (the core's `EventRow`).
public struct EventRow: Hashable, Sendable, Decodable, Identifiable {
  /// When, seen from its day; minutes from midnight.
  public enum Time: Hashable, Sendable, Decodable {
    case allDay
    /// All day, up to and with this one: how many days after its first, and whether in its year.
    case until(day: String, days: Int, thisYear: Bool)
    case untilTime(Int)
    case between(Int, Int)
    case at(Int)
    /// On into a later day.
    case from(Int)

    private enum Keys: CodingKey { case kind, day, days, thisYear, start, end }

    public init(from decoder: any Decoder) throws {
      let c = try decoder.container(keyedBy: Keys.self)
      switch try c.decode(String.self, forKey: .kind) {
      case "until":
        self = .until(
          day: try c.decode(String.self, forKey: .day), days: try c.decode(Int.self, forKey: .days),
          thisYear: try c.decode(Bool.self, forKey: .thisYear))
      case "untilTime": self = .untilTime(try c.decode(Int.self, forKey: .end))
      case "between":
        self = .between(try c.decode(Int.self, forKey: .start), try c.decode(Int.self, forKey: .end))
      case "at": self = .at(try c.decode(Int.self, forKey: .start))
      case "from": self = .from(try c.decode(Int.self, forKey: .start))
      default: self = .allDay
      }
    }
  }
  public let key: String
  public let title: String
  public let color: String
  /// It leaves the time free.
  public let free: Bool
  /// A video call's link.
  public let joinUrl: String?
  public let startMs: Int64
  /// It has ended.
  public let past: Bool
  public let time: Time
  public var id: String { key }
}

/// Today's events (the core's `TodayEvents`).
public struct DayEvents: Hashable, Sendable, Decodable {
  /// Those over the whole day, or begun before it.
  public let chips: [EventRow]
  /// The rest, by start.
  public let rows: [EventRow]
  /// When one ends (ms): the core wants a `tick` then.
  public let nextChangeAt: Int64?
  public var isEmpty: Bool { chips.isEmpty && rows.isEmpty }
}

/// Upcoming's events, by day (the core's `UpcomingEvents`).
public struct WeekEvents: Hashable, Sendable, Decodable {
  public struct Day: Hashable, Sendable, Decodable, Identifiable {
    public let date: String
    /// Its distance from today.
    public let days: Int
    public let chips: [EventRow]
    public let rows: [EventRow]
    public var id: String { date }
  }
  public let days: [Day]
  public let nextChangeAt: Int64?
  /// Each day's go under that day's heading, not after all the tasks.
  public let byDay: Bool

  /// Those to show under a day's heading.
  public func under(_ date: String?) -> Day? {
    byDay ? days.first { $0.date == date } : nil
  }
}

extension [EventRow] {
  /// The first that starts after `now` (ms): the line for the time goes above it.
  public func next(after now: Int64) -> EventRow.ID? { first { $0.startMs > now }?.id }
}
