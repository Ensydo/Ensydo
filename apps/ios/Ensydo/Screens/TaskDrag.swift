import EnsydoKit
import SwiftUI

// A task held and dragged to another part of Today or Upcoming (Android's TodayDragState and
// UpcomingScreen): the whole part takes it, its heading and its rows. A list's own page sorts by
// hand and drags with the List (ListPage).

/// A task's drag.
@Observable
final class TaskDrag {
  struct Held: Hashable {
    let task: String
    let from: DropPart?
  }
  /// No view is told of it: the list stays as it is until the task moves.
  @ObservationIgnored private(set) var held: Held?
  /// It has left its place: held still, it shows its menu, and the page stays as it is.
  private(set) var moves = false
  private(set) var over: DropPart?
  /// Which drag it is: the end of an earlier one is told late.
  @ObservationIgnored private var drag = 0

  func takes(_ part: DropPart?) -> Bool { part != nil && held != nil && held?.from != part }

  func lift(_ task: String, from: DropPart?) -> NSItemProvider {
    drag += 1
    let mine = drag
    held = Held(task: task, from: from)
    if moves || over != nil { (moves, over) = (false, nil) }
    return Carried { [weak self] in
      Task { @MainActor [weak self] in self?.end(mine) }
    }
  }

  func enter(_ part: DropPart?) {
    guard held != nil else { return }
    if !moves { withAnimation(.snappy) { moves = true } }
    let now = takes(part) ? part : nil
    if over != now { over = now }
  }

  func leave(_ part: DropPart?) { if part != nil, over == part { over = nil } }

  /// The task let go there.
  func letGo(on part: DropPart?) -> String? {
    let task = takes(part) ? held?.task : nil
    end()
    return task
  }

  private func end(_ mine: Int) { if drag == mine, held != nil { end() } }

  /// What to do at the end of the drag under way.
  func ending() -> () -> Void {
    let mine = drag
    return { [weak self] in self?.end(mine) }
  }

  /// Held for its menu only, it can still count as held when the plus is dragged: the plus would
  /// never get to the list.
  func forget() { if held != nil { end() } }

  private func end() {
    withAnimation(.snappy) { (held, moves, over) = (nil, false, nil) }
  }
}

/// Where a row or a heading stands on a page whose tasks can be dragged to another part.
struct TaskPlace: Hashable {
  /// Nil: it takes none.
  let part: DropPart?
  /// Nil: a heading.
  var row: String?
  /// Nothing of the part comes below it.
  var last = false
}

extension View {
  /// A held task can be let go on it. On a List's row it goes under `pageRow`.
  func takesTask(_ place: TaskPlace?) -> some View { modifier(TakesTask(place: place)) }

  /// Held, the task can be dragged away from `place`.
  func lifts(task: String, from place: TaskPlace?) -> some View {
    modifier(LiftsTask(task: task, place: place))
  }
}

// @feature:tasks.drag-reorder
private struct LiftsTask: ViewModifier {
  let task: String
  let place: TaskPlace?
  @Environment(TaskDrag.self) private var drag: TaskDrag?

  func body(content: Content) -> some View {
    if let place, let drag {
      content
        .contentShape(.dragPreview, .rect(cornerRadius: Corner.row, style: .continuous))
        .onDrag { drag.lift(task, from: place.part) }
    } else {
      content
    }
  }
}

private struct TakesTask: ViewModifier {
  let place: TaskPlace?
  @Environment(TaskDrag.self) private var drag: TaskDrag?
  @Environment(Session.self) private var session

  func body(content: Content) -> some View {
    if let place, let drag {
      let lit = place.part != nil && drag.over == place.part
      content
        .background { if lit { fill(place) } }
        .overlay {
          // Hit only while a task is held: else it would keep the plus from the list.
          RowDrop(
            carried: Carried.type, hit: { drag.held != nil }, refuses: { !drag.takes(place.part) }
          ) { at in
            if at != nil { drag.enter(place.part) } else { drag.leave(place.part) }
          } letGo: { _ in
            guard let part = place.part, let task = drag.letGo(on: part) else { return }
            session.drop(task, on: part)
          } ending: {
            drag.ending()
          } other: {
            drag.forget()
          }
          .accessibilityHidden(true)
        }
    } else {
      content
    }
  }

  /// One surface under the part's heading and all its rows.
  private func fill(_ place: TaskPlace) -> some View {
    let top = place.row == nil ? Corner.row : 0
    let bottom = place.last ? Corner.row : 0
    return Tone.accent
      .clipShape(
        .rect(
          topLeadingRadius: top, bottomLeadingRadius: bottom, bottomTrailingRadius: bottom,
          topTrailingRadius: top, style: .continuous)
      )
      // A heading has room above it.
      .padding(.top, place.row == nil ? 32 : 0)
      .padding(.horizontal, 8)
  }
}
