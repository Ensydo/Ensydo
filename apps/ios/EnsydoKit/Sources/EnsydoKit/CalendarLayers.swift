import Foundation

/// What the calendar shows (screens/calendar_layers.rs): lists with the deadlines, routines and
/// calendars by link, each shown until it's hidden. What a tap changes comes with it and is sent
/// back as it is.
public struct CalendarLayers: Hashable, Sendable, Decodable {
  public struct Changes: Hashable, Sendable, Codable {
    public let show: [String]
    public let hide: [String]
    public init(show: [String] = [], hide: [String] = []) {
      self.show = show
      self.hide = hide
    }
  }
  public enum Mark: Hashable, Sendable, Decodable {
    case list(ListIcon, color: String?, inbox: Bool)
    /// `legacy`: a plain list heads the group. "Shared with you" has no icon.
    case area(ListIcon?, color: String?, shared: Bool, legacy: Bool)
    case deadlines
    case routine(ListIcon, color: String?)
    case calendar(color: String?)
    /// One of a newer core.
    case other

    private enum Keys: String, CodingKey { case kind, icon, color, inbox, shared, legacy }
    public init(from decoder: any Decoder) throws {
      let c = try decoder.container(keyedBy: Keys.self)
      let color = try c.decodeIfPresent(String.self, forKey: .color)
      switch try c.decode(String.self, forKey: .kind) {
      case "list":
        self = .list(
          try c.decode(ListIcon.self, forKey: .icon), color: color,
          inbox: try c.decode(Bool.self, forKey: .inbox))
      case "area":
        self = .area(
          try c.decodeIfPresent(ListIcon.self, forKey: .icon), color: color,
          shared: try c.decode(Bool.self, forKey: .shared),
          legacy: try c.decodeIfPresent(Bool.self, forKey: .legacy) ?? false)
      case "deadlines": self = .deadlines
      case "habit":
        self = .routine(ListIcon(stored: try c.decode(String?.self, forKey: .icon)), color: color)
      case "calendar": self = .calendar(color: color)
      default: self = .other
      }
    }
  }
  public struct Row: Hashable, Sendable, Decodable, Identifiable {
    public let key: String
    /// Nil: the app words it (the Inbox, Deadlines, an area without one); empty: untitled.
    public let name: String?
    public let mark: Mark
    public let shown: Bool
    /// Under an area's heading.
    public let nested: Bool
    /// What a tap changes.
    public let toggle: Changes
    /// It shows, the rest of its group doesn't; nil for an area.
    public let only: Changes?
    public var id: String { key }
  }
  public struct Group: Hashable, Sendable, Decodable, Identifiable {
    /// `lists`, `habits` or `calendars`.
    public let id: String
    public let heading: Bool
    public let rows: [Row]
    public let allHidden: Bool
    /// What the eye at its heading changes; nil: it has none.
    public let eye: Changes?
    public let showAll: Changes
    public let hideAll: Changes
  }
  /// How fetching the calendars shown goes.
  public struct Feeds: Hashable, Sendable, Decodable {
    public let refreshing: Bool
    /// Nil under a minute.
    public let updatedAgo: SearchResults.Ago?
    /// The names of those that couldn't be fetched.
    public let failed: [String]
  }
  public let groups: [Group]
  /// How many are hidden.
  public let hidden: Int
  public let showEverything: Changes
  public let hideEverything: Changes
  /// Done tasks, and events the user declined.
  public let completed: Bool
  public let declined: Bool
  public let feeds: Feeds?

  /// One of the two switched over: `completed` or `declined`.
  public func turned(_ key: String) -> Changes {
    (key == "completed" ? completed : declined) ? .init(hide: [key]) : .init(show: [key])
  }
}

extension Session {
  // @feature:calendar.layers
  public func changeLayers(_ changes: CalendarLayers.Changes) {
    send(
      "calendar", "layers",
      ["changes": [
        "show": .array(changes.show.map { .string($0) }),
        "hide": .array(changes.hide.map { .string($0) }),
      ]])
  }
}
