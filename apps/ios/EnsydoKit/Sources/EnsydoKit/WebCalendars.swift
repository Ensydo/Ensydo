import Foundation

/// The calendars by link in Settings (screens/calendars.rs `CalendarsScreen`).
public struct WebCalendars: Hashable, Sendable, Decodable {
  public struct One: Hashable, Sendable, Decodable, Identifiable {
    public let id: String
    public let name: String
    public let color: String
    public let url: String
    /// Neither fetched nor shown.
    public let hidden: Bool
    /// Its events show on Today and Upcoming.
    public let inToday: Bool
    /// The last fetch's code, `upstream:404`; nil: it worked.
    public let error: String?
    public let loading: Bool
    /// The host and the end of the link, without what opens it.
    public let shortUrl: String
    /// One of the choices' values.
    public let notify: String
    public let notifyAllDay: Bool
    /// ms; nil: never.
    public let fetchedAt: Int64?
    /// Nil under a minute, or never.
    public let updatedAgo: SearchResults.Ago?
  }
  /// How trying a link goes, while its form is open.
  public struct Check: Hashable, Sendable, Decodable {
    /// The calendar whose link it's to be; nil: a new one's.
    public let id: String?
    public let checking: Bool
    public let error: String?
    public let done: Bool
  }
  public struct Choice: Hashable, Sendable, Decodable, Identifiable {
    /// `off`, `alarms`, or minutes before.
    public let value: String
    /// How long before; nil for the others and at the start.
    public let before: ReminderWord?
    public var id: String { value }
  }
  public let calendars: [One]
  public let refreshing: Bool
  /// A new calendar's colour.
  public let freshColor: String
  public let check: Check?
  public let notifyChoices: [Choice]
  /// When all-day events notify, `09:00`.
  public let allDayAt: String
}

/// An event of a calendar by link (screens/calendar_event.rs).
public struct CalendarEvent: Hashable, Sendable, Decodable {
  public enum Time: Hashable, Sendable, Decodable {
    case allDay
    /// All day, up to a later one.
    case until(day: String, days: Int, thisYear: Bool)
    /// Minutes from midnight.
    case between(Int, Int)
    case at(Int)
    /// It ends on a later day.
    case from(Int)
    /// It began on an earlier one.
    case untilTime(Int)

    private enum Key: String, CodingKey { case kind, day, days, thisYear, start, end }

    public init(from decoder: any Decoder) throws {
      let c = try decoder.container(keyedBy: Key.self)
      func minutes(_ key: Key) throws -> Int { try c.decode(Int.self, forKey: key) }
      switch try c.decode(String.self, forKey: .kind) {
      case "allDay": self = .allDay
      case "until":
        self = .until(
          day: try c.decode(String.self, forKey: .day), days: try c.decode(Int.self, forKey: .days),
          thisYear: try c.decode(Bool.self, forKey: .thisYear))
      case "between": self = .between(try minutes(.start), try minutes(.end))
      case "at": self = .at(try minutes(.start))
      case "from": self = .from(try minutes(.start))
      case "untilTime": self = .untilTime(try minutes(.end))
      case let kind:
        throw DecodingError.dataCorruptedError(
          forKey: .kind, in: c, debugDescription: "no such time: \(kind)")
      }
    }
  }
  public struct Guest: Hashable, Sendable, Decodable {
    public let name: String
    /// `mailto:…`
    public let mail: String?
    /// `yes`, `no`, `maybe`, or something else before an answer.
    public let status: String?
    public let organizer: Bool
  }
  public struct Answers: Hashable, Sendable, Decodable {
    public let yes: Int
    public let no: Int
    public let maybe: Int
  }
  public struct Part: Hashable, Sendable, Decodable {
    public let text: String
    public let href: String?
  }
  public struct Attachment: Hashable, Sendable, Decodable {
    public let name: String
    public let url: String
  }
  public let key: String
  public let title: String
  public let calendar: String
  public let color: String?
  /// The day it begins on.
  public let date: String
  /// From today.
  public let days: Int
  public let thisYear: Bool
  public let time: Time
  public let tentative: Bool
  /// The user's own.
  public let answer: String?
  public let joinUrl: String?
  /// The call's service by its name.
  public let joinService: String?
  public let location: String?
  /// On a map, or its own link.
  public let locationUrl: String?
  public let organizer: Guest?
  /// Without the organizer.
  public let guests: [Guest]
  public let answers: Answers
  public let description: [Part]
  public let attachments: [Attachment]
  public let url: String?
}

/// What's changed of a calendar by link.
public enum CalendarChange: Hashable, Sendable {
  case name(String), color(String), shown(Bool), inToday(Bool), notify(String), notifyAllDay(Bool)

  var json: JSON {
    switch self {
    case .name(let name): ["name": .string(name)]
    case .color(let color): ["color": .string(color)]
    case .shown(let shown): ["hidden": .bool(!shown)]
    case .inToday(let on): ["inToday": .bool(on)]
    case .notify(let value): ["notify": .string(value)]
    case .notifyAllDay(let on): ["notifyAllDay": .bool(on)]
    }
  }
}

extension Session {
  /// Tries the link first; `WebCalendars.check` says how that goes, and once it's done it's there.
  /// Without a name it gets the calendar's own.
  public func addCalendar(_ link: String, name: String, color: String) {
    send(
      "screens", "tryCalendar",
      ["url": .string(link), "then": "add", "name": .string(name), "color": .string(color)])
  }

  /// Another link for one, tried first too.
  public func relink(calendar id: String, _ link: String) {
    send("screens", "tryCalendar", ["url": .string(link), "then": "link", "id": .string(id)])
  }

  /// The form with a link is closed.
  public func forgetCalendarCheck() { send("screens", "forgetCalendarCheck", [:]) }

  /// One, or all that are shown.
  public func refresh(calendar id: String? = nil) {
    send("screens", "refreshCalendars", id.map { ["id": .string($0)] } ?? [:])
  }

  public func change(calendar id: String, _ change: CalendarChange) {
    send("calendar", "update", ["id": .string(id), "changes": change.json])
  }

  public func remove(calendar id: String) {
    send("calendar", "remove", ["id": .string(id)])
    say(Undoable(lost: .calendar(id)))
  }
  func restoreCalendar(_ id: String) { send("calendar", "restore", ["id": .string(id)]) }

  /// Into the Inbox, with the event's day, time and text.
  public func makeTask(ofEvent key: String, untitled: String) {
    send("calendar", "makeTask", ["key": .string(key), "untitled": .string(untitled)])
  }
}
