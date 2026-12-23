import EnsydoKit
import SwiftUI

struct ListPage: View {
  let place: Browse.Place
  /// A tab of its own: the Inbox.
  let root: Bool
  @State private var model: ScreenModel<ListScreen>
  @State private var showDone = false

  init(place: Browse.Place, hub: ScreenHub, root: Bool = false) {
    self.place = place
    self.root = root
    _model = State(initialValue: ScreenModel(.list(place.id), hub))
  }

  private var name: String { model.shown.model?.name ?? place.name }

  var body: some View {
    List {
      let list = model.shown.model
      PageTitle(title: name, about: list?.description, top: root ? 12 : 0) {
        ListIconView(
          icon: list?.icon ?? place.icon,
          color: Tone.list(list?.color ?? place.color, inbox: list?.inbox ?? root), size: 24)
      }
      if case .missing = model.shown {
        EmptyPage(title: "This list is gone", text: "It was deleted, here or on another device.")
      } else if let list {
        if list.parts.allSatisfy({ $0.rows.isEmpty || $0.head?.kind == "completed" }) {
          EmptyPage(
            title: list.inbox ? "What’s up next?" : "No tasks or notes yet",
            text: "Tap + to add a task or note.")
        }
        ForEach(list.parts) { part in
          if part.head?.kind == "completed" {
            completed(part)
          } else {
            if let head = part.head { GroupHeading(head: head) }
            ForEach(part.rows) {
              TaskRowView(task: $0.task, depth: $0.depth, description: $0.description)
            }
          }
        }
      }
    }
    .page()
    .animation(.snappy, value: model.shown.model)
    .titled(name, root: root)
    .addButton(from: .list(place.id))
    .task { await model.run() }
  }

  /// Finished tasks, folded away.
  @ViewBuilder private func completed(_ part: ListScreen.Part) -> some View {
    if !part.rows.isEmpty {
      Button {
        withAnimation(.snappy) { showDone.toggle() }
      } label: {
        Heading(title: String(localized: "Completed"), hint: "\(part.rows.count)") {
          EmptyView()
        } end: {
          Glyph(.chevronRight, 14).foregroundStyle(Tone.mutedForeground)
            .rotationEffect(.degrees(showDone ? 90 : 0))
        }
        .contentShape(.rect)
      }
      .buttonStyle(.plain)
      .pageRow()
      if showDone { ForEach(part.rows) { TaskRowView(task: $0.task) } }
    }
  }
}

/// What a group of a list's tasks has in common.
struct GroupHeading: View {
  let head: ListScreen.Head

  var body: some View {
    let key = head.key
    switch (head.kind, key?.kind) {
    case ("pinned", _), (_, "pinned"): PinnedHeading()
    case ("section", _): Heading(head.name ?? "")
    case ("sublist", _), (_, "list"):
      if let icon = head.icon {
        Heading(list: head.name ?? "", icon: icon, color: Tone.list(head.color))
      } else {
        Heading(head.name ?? "")
      }
    case (_, "overdue"):
      Heading(
        String(localized: "Overdue"), icon: .overdue, iconColor: Tone.destructive,
        color: Tone.destructive)
    case (_, "day"):
      Heading(
        Words.dayName(key?.date ?? "", days: key?.days ?? 0),
        hint: Words.dayHint(key?.date ?? "", days: key?.days ?? 0))
    case (_, "priority"):
      let color = Tone.priority(key?.priority ?? 0)
      Heading(
        color == nil ? String(localized: "No priority") : Words.priority(key?.priority ?? 0),
        icon: .flag, iconColor: color ?? Tone.mutedForeground, color: color ?? Tone.foreground,
        filled: color == nil ? 0 : 1)
    case (_, "tag"):
      Heading(
        key?.tag ?? "", icon: .tag, iconColor: Tone.foreground.opacity(0.7), color: Tone.foreground)
    case (_, "noTag"):
      Heading(
        String(localized: "No tag"), icon: .tag, iconColor: Tone.mutedForeground,
        color: Tone.foreground)
    case (_, "later"): Heading(String(localized: "Later"))
    case (_, "noDate"): Heading(String(localized: "No date"))
    default: EmptyView()
    }
  }
}
