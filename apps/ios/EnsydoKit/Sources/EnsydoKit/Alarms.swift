/// The reminders this phone fires itself, from 12 h back (those still waiting) to 35 days ahead
/// (the core's `alarms::Alarms`). The core works out every time; the phone only schedules them.
public struct Alarms: Hashable, Sendable, Decodable {
  /// What a reminder is of (`reminders::Subject`).
  public struct Subject: Hashable, Sendable, Codable {
    /// Empty: untitled.
    public let title: String
    /// It's a routine.
    public let habit: Bool
    public let listName: String?
    public let inbox: Bool
  }

  public enum Source: String, Hashable, Sendable, Codable {
    case start, deadline, snooze, habit, streak
  }

  public struct Alarm: Hashable, Sendable, Codable {
    /// The task's or the routine's id.
    public let id: String
    /// When it fires (ms).
    public let at: Double
    public let source: Source
    /// Which occurrence: a task's start date (empty without one), a routine's day.
    public let occ: String
    /// Its wall-clock time (`2026-12-22T18:00`) when it goes by that; a snooze doesn't.
    public let local: String?
    /// Nil when that isn't in the core's view.
    public let subject: Subject?
    /// Its task keeps asking until it's done or put off; nil: it comes once.
    public var asked: Asked? = nil
  }

  /// Where a reminder that keeps asking stands (`alarms::Asked`); its times are `HH:MM`.
  // @feature:reminders.ask-until-done
  public struct Asked: Hashable, Sendable, Codable {
    /// How many times it asked, this one included: 1 is the reminder itself.
    public let times: Int
    public let first: String
    public let now: String
    /// Nil: this is the last time.
    public let next: String?
    /// How long after this one it asks again (ms).
    let nextIn: Double?
  }

  /// A morning's word on what's overdue then.
  public struct Nudge: Hashable, Sendable, Codable {
    public struct Routine: Hashable, Sendable, Codable {
      public let name: String
      /// `due` (days past due) or `missed` (due days missed in a row).
      public let why: String
      public let days: Int
    }
    public let at: Double
    public let date: String
    public let local: String
    public let tasks: Int
    /// The first few; empty: untitled.
    public let titles: [String]
    public let routines: [Routine]
  }

  /// A calendar event's reminder.
  public struct Event: Hashable, Sendable, Decodable {
    public let id: String
    public let at: Double
    /// An all-day event's; a timed one is at an instant.
    public let local: String?
    public let occ: String
    public let title: String
    public let calendar: String
    public let location: String?
    public let allDay: Bool
    /// When it starts, seen from the reminder's day.
    public let start: DateFact
  }

  public let reminders: [Alarm]
  public let nudges: [Nudge]
  public let events: [Event]
}
