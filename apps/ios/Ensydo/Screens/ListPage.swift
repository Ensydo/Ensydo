import EnsydoKit
import SwiftUI

struct ListPage: View {
  let place: Browse.Place
  /// A tab of its own: the Inbox.
  let root: Bool
  @State private var model: Listing<ListScreen>

  init(place: Browse.Place, hub: ScreenHub, root: Bool = false) {
    self.place = place
    self.root = root
    self.hub = hub
    _model = State(initialValue: Listing(place.id, hub))
  }

  private let hub: ScreenHub
  @State private var copy: Browse.Place?
  @State private var filtering = false

  private var name: String { model.shown.model?.name ?? place.name }

  var body: some View {
    List {
      let list = model.shown.model
      PageTitle(
        title: name, about: list?.description, top: root ? 12 : 0,
        tools: list.map { AnyView(ListTools(page: model, list: $0) { copy = $0 }) }
      ) {
        ListIconView(
          icon: list?.icon ?? place.icon,
          color: Tone.list(list?.color ?? place.color, inbox: list?.inbox ?? root), size: 24)
      }
      if case .missing = model.shown {
        EmptyPage(title: "This list is gone", text: "It was deleted, here or on another device.")
      } else if let list {
        TagFilter(offers: list.filters, filter: $model.filter, open: $filtering)
        let empty = list.parts.allSatisfy { $0.rows.isEmpty || $0.head?.kind == "completed" }
        if list.filters.chosen != nil {
          // Finished ones that match are matches too.
          if list.parts.allSatisfy(\.rows.isEmpty) {
            EmptyPage(title: "No tasks match this filter.")
          }
        } else if empty {
          EmptyPage(
            title: list.inbox ? "What’s up next?" : "No tasks or notes yet",
            text: "Tap + to add a task or note.")
        }
        ForEach(list.parts) { part in
          if part.head?.kind == "completed" {
            completed(part, lines: list.options.lines)
          } else {
            if let head = part.head { GroupHeading(head) }
            ForEach(part.rows) {
              TaskRowView(
                task: $0.task, depth: $0.depth, description: $0.description,
                lines: list.options.lines)
            }
          }
        }
      }
    }
    .page()
    .animation(.snappy, value: model.shown.model)
    .titled(name, root: root)
    .addButton(from: .list(place.id)) { model.filter.keep($0) }
    .sheet(isPresented: $filtering) {
      TagFilterSheet(offers: model.shown.model?.filters, filter: $model.filter)
    }
    .navigationDestination(item: $copy) { ListPage(place: $0, hub: hub) }
    .task(id: model.look) { await model.run() }
  }

  /// Finished tasks, at the end.
  @ViewBuilder private func completed(_ part: ListScreen.Part, lines: Int) -> some View {
    if !part.rows.isEmpty {
      Heading(String(localized: "Completed"), hint: "\(part.rows.count)")
      ForEach(part.rows) { TaskRowView(task: $0.task, depth: $0.depth, lines: lines) }
    }
  }
}

/// What a group of a list's tasks has in common.
struct GroupHeading: View {
  private let kind: String
  private let key: ListScreen.Key?
  private let name: String?
  private let icon: ListIcon?
  private let color: Color

  init(_ head: ListScreen.Head) {
    kind = head.kind
    key = head.key
    name = head.name
    icon = head.icon
    color = Tone.list(head.color)
  }

  /// Of Today or Upcoming; `mark`: a list's icon and colour.
  init(_ key: ListScreen.Key, list: String? = nil, mark: ListMark? = nil) {
    kind = "group"
    self.key = key
    name = list
    icon = mark?.icon
    color = Tone.list(mark?.color, inbox: mark?.inbox == true)
  }

  var body: some View {
    switch (kind, key?.kind) {
    case ("pinned", _), (_, "pinned"): PinnedHeading()
    case ("section", _): Heading(name ?? "")
    case ("sublist", _), (_, "list"):
      if let icon {
        Heading(list: name ?? "", icon: icon, color: color)
      } else {
        Heading(name ?? "")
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
