import Foundation
import Observation

/// Reminders: the missed ones still waiting, then the coming week by day (`RemindersScreen`).
public struct RemindersPage: Hashable, Sendable, Decodable {
  public enum Kind: String, Hashable, Sendable, Codable, CaseIterable { case task, `repeat`, habit }

  /// What a reminder is of (`reminders::Subject`).
  public struct Subject: Hashable, Sendable, Decodable {
    /// Empty: untitled.
    public let title: String
    /// A routine's own, as it's stored; a task's list's is `Reminder.mark`.
    public let icon: String?
    public let color: String?
    public let habit: Bool
    /// A task's list; empty for the Inbox.
    public let listName: String?
    public let inbox: Bool
  }

  public struct When: Hashable, Sendable, Decodable {
    public let day: DateFact?
    public let time: String?
  }

  /// What it's for, as a code (`said`) and the facts some of them carry.
  public struct Note: Hashable, Sendable, Decodable {
    public let said: String
    public let source: String?
    public let when: When?
    public let day: DateFact?
    public let time: String?
    public let count: Double?
    public let target: Double?
  }

  public struct Reminder: Hashable, Sendable, Decodable {
    /// The task's or the routine's: it can have several reminders.
    public let id: String
    /// When it fires or fired (ms).
    public let at: Double
    public let source: String
    /// Which occurrence: a task's start date, a routine's day.
    public let occ: String
    /// Nil when that isn't in the core's view.
    public let subject: Subject?
    public let kind: Kind
    public let date: String
    public let time: String
    public let mark: ListIcon?
    public let note: Note
    /// It has a box: a task's, or a routine's of today.
    public let checkable: Bool
    public let snoozable: Bool

    public var habit: Bool { subject?.habit ?? (kind == .habit) }
  }

  public struct Missed: Hashable, Sendable, Decodable, Identifiable {
    /// The newest of them.
    public let last: Reminder
    /// The days missed, oldest first.
    public let occs: [String]
    /// On some device.
    public let seen: Bool
    public let today: Bool
    public var id: String { last.id }
  }

  public struct Day: Hashable, Sendable, Decodable, Identifiable {
    public let date: String
    public let today: Bool
    public let reminders: [Reminder]
    public var id: String { date }
  }

  public struct Chip: Hashable, Sendable, Decodable, Identifiable {
    public let kind: Kind
    public let count: Int
    public let on: Bool
    public var id: Kind { kind }
  }

  public let missed: [Missed]
  public let days: [Day]
  /// Empty when there's nothing to filter.
  public let kinds: [Chip]
  /// When a row moves (ms): a tick then.
  public let nextChangeAt: Double?
}

/// The page in the kinds chosen on this device, which are kept. What's shown stays until the
/// newly chosen ones are there.
@MainActor
@Observable
public final class RemindersList {
  public private(set) var shown: RemindersPage?
  public private(set) var kinds: Set<RemindersPage.Kind>
  @ObservationIgnored private let hub: ScreenHub
  @ObservationIgnored private let kept: UserDefaults

  private static var name: String { "reminders kinds" }

  public init(_ hub: ScreenHub, kept: UserDefaults = .standard) {
    self.hub = hub
    self.kept = kept
    kinds = Set((kept.stringArray(forKey: Self.name) ?? []).compactMap(RemindersPage.Kind.init))
  }

  public func toggle(_ kind: RemindersPage.Kind) {
    kinds.formSymmetricDifference([kind])
    kept.set(kinds.map(\.rawValue).sorted(), forKey: Self.name)
  }

  /// Until it's cancelled: in a `.task(id:)` of the kinds.
  public func run() async {
    let screen = ScreenModel<RemindersPage>(.reminders(kinds), hub)
    screen.onModel = { [weak self] in self?.shown = $0 }
    await screen.run()
  }
}

extension Session {
  /// Their dots go, on every device.
  public func seen(_ missed: [RemindersPage.Missed]) {
    for m in missed {
      send("reminder", "seen", ["ids": [.string(m.last.id)], "at": .int(Int64(m.last.at))])
    }
  }

  /// Its box: the task is done, or the routine checked in for its day.
  public func done(_ reminder: RemindersPage.Reminder) {
    send("reminder", "done", ["id": .string(reminder.id), "occ": .string(reminder.occ)])
  }

  /// For a quarter of an hour, as a notification's Snooze.
  public func snooze(_ reminder: RemindersPage.Reminder) {
    send("reminder", "snooze", ["id": .string(reminder.id), "until": "short"])
  }
}
