import Foundation
import Observation

/// What can be done with the tasks selected (the core's selection screen).
public struct Selection: Hashable, Sendable, Decodable {
  /// Those still there, in the order they were selected.
  public let ids: [String]
  /// Their list, when they're all in one.
  public let listId: String?
  /// How many are open.
  public let open: Int
  /// Every one is.
  public let pinned: Bool
  /// Some can turn into notes, some into tasks.
  public let toNote: Bool
  public let toTask: Bool
  /// The When sheet's for all of them: nothing set.
  public let picker: TaskCard.Picker
}

/// What the When sheet shows: a task's dates, or none for a selection's.
public struct Dates: Hashable, Sendable {
  public let chip: TaskCard.WhenChip?
  public let picker: TaskCard.Picker
  public let reminders: [TaskCard.Reminder]
  public let deadlineReminders: [TaskCard.Reminder]
  /// A selection sets no reminders: they count from each task's own dates.
  public let reminderChoices: TaskCard.ReminderChoices?
  public let deadlineReminderChoices: TaskCard.ReminderChoices?
  /// How often the reminders ask until it's done, in minutes; nil: they come once.
  public let askEvery: Int?
  public let askChoices: [TaskCard.AskChoice]
  /// Of several tasks, whose own dates may differ.
  public let many: Bool

  public init(_ card: TaskCard) {
    chip = card.when.chip
    picker = card.picker
    reminders = card.reminders
    deadlineReminders = card.deadlineReminders
    reminderChoices = card.reminderChoices
    deadlineReminderChoices = card.deadlineReminderChoices
    (askEvery, askChoices) = (card.askEvery, card.askChoices)
    many = false
  }

  public init(_ selection: Selection) {
    chip = nil
    picker = selection.picker
    (reminders, deadlineReminders) = ([], [])
    (reminderChoices, deadlineReminderChoices) = (nil, nil)
    (askEvery, askChoices) = (nil, [])
    many = true
  }
}

/// The tasks selected on a page, to do something with all of them.
@MainActor
@Observable
public final class Picking {
  /// The page is being selected on.
  public private(set) var on = false
  /// In the order they were tapped.
  public private(set) var ids: [String] = []
  /// Of the ones selected; those selected before until the core has said.
  public private(set) var model: Selection?

  public init() {}

  public func start(_ id: String? = nil) {
    on = true
    if let id, !ids.contains(id) { ids.append(id) }
  }

  public func toggle(_ id: String) {
    if let at = ids.firstIndex(of: id) { ids.remove(at: at) } else { ids.append(id) }
  }

  public func end() {
    on = false
    ids = []
    model = nil
  }

  /// Until it's cancelled: in a `.task(id:)` of `ids`.
  public func run(_ hub: ScreenHub) async {
    let asked = ids
    guard on, !asked.isEmpty else { return model = nil }
    let screen = ScreenModel<Selection>(.selection(asked), hub)
    screen.onModel = { [weak self] in
      guard let self, self.on, self.ids == asked else { return }
      self.model = $0
      // Deleted meanwhile, here or on another device.
      if $0.ids.isEmpty { self.end() } else if $0.ids.count < asked.count { self.ids = $0.ids }
    }
    await screen.run()
  }
}
