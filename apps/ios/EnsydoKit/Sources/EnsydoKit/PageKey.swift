import Foundation
import Observation

/// The screens about people, what's new and the calendar (`ScreenKey.page`).
public enum PageKey: Hashable, Sendable {
  /// A list's people, its link, and the lists others offer.
  case members(String)
  case shareLink(String)
  /// The groups a list or an area is shared with, and those it could be.
  case shareGroups(String)
  case invitations
  /// The user's groups, for Settings.
  case groups
  /// What's new since it was `opened` (ms); the most changes, nil for the core's.
  case updates(opened: Int64, limit: Int? = nil)
  /// Everything that happened, or what happened to one task; the most changes.
  case activity(Activity.Filter, limit: Int)
  /// What links to a task or note.
  case mentions(String)
  /// `2026-12`, nil for this one.
  case calendar(month: String?)
  /// So many days from this one, nil for today.
  case calendarDays(from: String?, count: Int)
  /// Which lists, routines and calendars it shows.
  case calendarLayers
  /// What Plan mode has to schedule.
  case calendarPlan
  /// The calendars by link, for Settings; an event of one.
  case calendars
  case calendarEvent(String)

  /// As the core writes the key: nothing for what's not there.
  var json: JSON {
    switch self {
    case .members(let list): ["screen": "members", "list": .string(list)]
    case .shareLink(let list): ["screen": "shareLink", "list": .string(list)]
    case .shareGroups(let list): ["screen": "shareGroups", "list": .string(list)]
    case .invitations: ["screen": "invitations"]
    case .groups: ["screen": "groups"]
    case .updates(let opened, let limit):
      limit.map { ["screen": "updates", "opened": .int(opened), "limit": .int(Int64($0))] }
        ?? ["screen": "updates", "opened": .int(opened)]
    case .activity(let filter, let limit):
      .object(
        filter.json.merging(["screen": "activity", "limit": .int(Int64(limit))]) { $1 })
    case .mentions(let task): ["screen": "mentions", "task": .string(task)]
    case .calendar(let month):
      month.map { ["screen": "calendar", "month": .string($0)] } ?? ["screen": "calendar"]
    case .calendarDays(let from, let count):
      from.map { ["screen": "calendarDays", "from": .string($0), "count": .int(Int64(count))] }
        ?? ["screen": "calendarDays", "count": .int(Int64(count))]
    case .calendarLayers: ["screen": "calendarLayers"]
    case .calendarPlan: ["screen": "calendarPlan"]
    case .calendars: ["screen": "calendars"]
    case .calendarEvent(let key): ["screen": "calendarEvent", "key": .string(key)]
    }
  }
}

/// A page whose key changes (another month, more changes): what's shown stays until the new one is
/// there, so turning a page never blanks it.
@MainActor
@Observable
public final class Turning<Model: Decodable & Sendable> {
  public private(set) var shown: Model?
  @ObservationIgnored private let hub: ScreenHub
  @ObservationIgnored private weak var screen: ScreenModel<Model>?

  public init(_ hub: ScreenHub) { self.hub = hub }

  /// As a screen's `written`.
  public func written() async { await screen?.written() }

  /// Until it's cancelled: in a `.task(id:)` of the key.
  public func run(_ key: PageKey) async {
    let screen = ScreenModel<Model>(.page(key), hub)
    self.screen = screen
    screen.onModel = { [weak self] in self?.shown = $0 }
    await screen.run()
  }
}
