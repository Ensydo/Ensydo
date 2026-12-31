import EnsydoKit
import SwiftUI

/// What swiping a task can do (the core's `swipeOptions`). One this version doesn't know does
/// nothing.
enum TaskSwipe: String {
  case select, complete, delete, today, tomorrow, date, menu, none

  init(_ key: String?) { self = key.flatMap(TaskSwipe.init(rawValue:)) ?? .none }

  /// Among Settings' choices.
  var name: String {
    switch self {
    case .select: String(localized: "Select")
    case .complete: String(localized: "Mark as done")
    case .delete: String(localized: "Delete")
    case .today: String(localized: "Today")
    case .tomorrow: String(localized: "Tomorrow")
    case .date: String(localized: "Pick date…")
    // iOS opens a row's menu only when it's held: the card has everything the menu has.
    case .menu: String(localized: "open.it")
    case .none: String(localized: "Nothing")
    }
  }

  fileprivate var symbol: String {
    switch self {
    case .select: "checkmark.circle"
    case .complete: "checkmark"
    case .delete: "trash"
    case .today: "sun.max"
    case .tomorrow: "sunrise"
    case .date: "calendar"
    case .menu: "ellipsis"
    case .none: ""
    }
  }

  fileprivate var tint: Color {
    switch self {
    case .complete: Tone.success
    case .delete: Tone.destructive
    case .today, .date: Tone.info
    case .tomorrow: Tone.warning
    case .select, .menu, .none: Tone.state
    }
  }
}

/// A row's swipes, as the user chose them: all the way does the chosen one. To the left, Select and
/// Delete stay a tap away, as Mail keeps its own beside the one chosen.
// @feature:tasks.swipe-actions
struct TaskSwipes: ViewModifier {
  let task: TaskRow
  let done: Bool
  /// Ticks it or takes the tick away.
  let toggle: () -> Void
  @Environment(Session.self) private var session
  @Environment(OpenCard.self) private var card
  @Environment(Picking.self) private var picking: Picking?

  func body(content: Content) -> some View {
    let chosen = session.settings.shown.model?.swipes[task.isNote ? "note" : "task"]
    let right = able(TaskSwipe(chosen?.right))
    let left = able(TaskSwipe(chosen?.left))
    let selecting = picking?.on == true
    content
      .swipeActions(edge: .leading, allowsFullSwipe: true) {
        if !selecting, right != .none { button(right) }
      }
      .swipeActions(edge: .trailing, allowsFullSwipe: true) {
        if !selecting, left != .none {
          button(left)
          ForEach([TaskSwipe.select, .delete].filter { able($0) != .none && $0 != left && $0 != right }, id: \.self) {
            button($0)
          }
        }
      }
  }

  /// Where nothing can be selected, that isn't offered; of a task the user only looks at, nothing
  /// that changes it.
  private func able(_ swipe: TaskSwipe) -> TaskSwipe {
    if task.lookOnly == true { return swipe == .menu ? .menu : .none }
    return swipe == .select && picking == nil ? .none : swipe
  }

  private func button(_ swipe: TaskSwipe) -> some View {
    let undoes = swipe == .complete && done
    let name = undoes ? String(localized: "Reopen") : swipe == .complete ? String(localized: "Complete") : swipe.name
    // Delete without the role of one: with it the List takes the row away by itself, before the core
    // has, and ends the app when the two don't agree.
    return Button { act(swipe) } label: {
      Label { Text(verbatim: name) } icon: {
        Image(systemName: undoes ? "arrow.uturn.left" : swipe.symbol)
      }
    }
    .tint(swipe.tint)
  }

  private func act(_ swipe: TaskSwipe) {
    session.tips.learned(.swipe)
    switch swipe {
    case .select: picking?.start(task.id)
    case .complete: toggle()
    case .delete: session.trash([task.id])
    case .today: session.start([task.id], in: 0)
    case .tomorrow: session.start([task.id], in: 1)
    case .date: card.held = .init(id: task.id, does: .when)
    case .menu: card.open(task)
    case .none: break
    }
  }
}
