import EnsydoKit
import SwiftUI

struct ListPage: View {
  let place: Browse.Place
  /// A tab of its own: the Inbox.
  let root: Bool
  private let hub: ScreenHub
  @State private var model: Listing<ListScreen>

  init(place: Browse.Place, hub: ScreenHub, root: Bool = false) {
    self.place = place
    self.root = root
    self.hub = hub
    _model = State(initialValue: Listing(place.id, hub, kept: Launch.looks))
  }

  @State private var filtering: FilterBy?
  /// The page after a drop, until the core has it: the row stays where it was let go.
  @State private var dropped: [ListScreen.Line]?
  @State private var picking = Picking()
  @State private var finding = false
  /// A board's section in view.
  @State private var section: String?
  /// Where the plus was let go.
  @State private var spot: AddedFrom?
  /// Put away or deleted here: back to where it was opened.
  @State private var leaving = false
  @Environment(Session.self) private var session
  @Environment(Ways.self) private var ways

  /// A section without a name of its own (what's in none) has no heading.
  private var startsWithHeading: Bool {
    if model.shown.model?.routines.isEmpty == false { return true }
    guard let list = model.shown.model, let head = (dropped ?? list.lines(folded: model.folded)).first?.head
    else { return false }
    return head.kind != "group" || head.key.map(GroupHeading.shows) ?? false
  }

  private var name: String { model.shown.model?.name ?? place.name }

  /// The user may only look at it.
  private var looks: Bool { model.shown.model?.lookOnly == true }

  /// Under the name: that it can't be changed, and its description.
  private var about: String? {
    let said = model.shown.model?.description ?? ""
    guard looks else { return said }
    let looked = String(localized: "You can look at this list, not change it")
    return said.isEmpty ? looked : "\(looked) · \(said)"
  }

  private var board: ListScreen? { model.shown.model.flatMap { $0.isBoard ? $0 : nil } }

  /// The page's headings, from top to bottom.
  private func headings(_ list: ListScreen) -> [Jump] {
    list.lines(folded: model.folded).compactMap { line -> Jump? in
      guard let head = line.head, let name = GroupHeading(head).title else { return nil }
      return Jump(id: line.id, name: name, count: line.count)
    }
  }

  private var from: AddedFrom {
    if model.shown.model?.area == true { return .area }
    // Nothing goes into it: into the Inbox.
    if looks { return .anytime }
    if board != nil, let section { return .section(section, list: place.id) }
    return .list(place.id)
  }

  // @feature:board.columns
  var body: some View {
    // Not a Group: the header is the same one for both, so its view options stay open over a change
    // of the layout.
    ZStack {
      if let board, board.area == true {
        AreaBoardView(area: board.id, page: model, hub: hub)
      } else if let board {
        BoardView(list: board, page: model, hub: hub, section: $section, spot: $spot)
      } else {
        rows
      }
    }
    .header(
      name, about: about, root: root,
      heading: board == nil && startsWithHeading && !(root && session.first.shows)
        && model.shown.model?.tour != true,
      fixed: board != nil,
      tools: model.shown.model.map {
        ListTools(page: model, list: $0, finding: $finding, close: { leaving = true }) {
          ways.open(.list($0))
        }
      },
      // An area's board has all its lists' tasks.
      below: board?.area == true
        ? nil
        : PageFilter.below(
          model.shown.model?.filters, $model.filter, open: $filtering, finding: $finding)
    ) {
      let list = model.shown.model
      if list?.area == true {
        AreaMark(icon: list?.icon ?? place.icon, color: list?.color ?? place.color, side: 30)
      } else {
        ListIconView(
          icon: list?.icon ?? place.icon,
          color: Tone.list(list?.color ?? place.color, inbox: list?.inbox ?? root), size: 30)
      }
    }
    .addButton(
      from: from, section: model.shown.model.flatMap { $0.canAddSection ? $0.id : nil },
      notes: model.shown.model?.isNotebook == true && !looks,
      // An area's board has no columns of its own.
      spot: looks || board?.area == true ? nil : $spot
    ) { model.filter.keep($0) }
    // A board's columns go sideways.
    .jumps(board == nil ? model.shown.model.map(headings) : nil, finding: finding)
    .sheet(item: $filtering) {
      FilterSheet(by: $0, offers: model.shown.model?.filters, filter: $model.filter)
    }
    .selecting(picking)
    .modifier(Leaving(now: leaving))
    .modifier(InNotebook(list: place.id, now: model.shown.model?.isNotebook == true))
    // Nothing is done to tasks that aren't shown any more.
    .onChange(of: model.filter) { picking.end() }
    .task(id: model.look) { await model.run() }
    .onAppear { if Launch.board, !root { session.setLayout(place.id, to: "board") } }
    .onChange(of: model.shown.model) { _, list in
      dropped = nil
      if let title = Launch.select, !picking.on, list?.name == Launch.list,
        let row = list?.parts.flatMap(\.rows).first(where: { $0.task.title == title })
      {
        picking.start(row.task.id)
      }
    }
    .task(id: model.shown.model?.nextDayAt) {
      // Its routines are checked in on the new day.
      if model.shown.model?.routines.isEmpty == false {
        await session.tick(at: model.shown.model?.nextDayAt)
      }
    }
    // One the core left as it was, or couldn't write.
    .task(id: dropped) {
      guard dropped != nil else { return }
      await model.written()
      if !Task.isCancelled { withAnimation(.snappy) { dropped = nil } }
    }
  }

  private var rows: some View {
    List {
      let list = model.shown.model
      PageEdge(Jump.top)
      if root { InvitationCard { joined($0) } }
      if root { GetStarted() }
      if list?.tour == true { TourEnd(list: place.id) }
      if case .missing = model.shown {
        EmptyPage(title: "This list is gone", text: "It was deleted, here or on another device.")
      } else if let list {
        let area = list.area == true
        let empty = list.parts.allSatisfy { $0.rows.isEmpty || $0.head?.kind == "completed" }
        if model.narrowed {
          // Finished ones that match are matches too.
          if list.parts.allSatisfy(\.rows.isEmpty) {
            EmptyPage(title: "No tasks match this filter.")
          }
        } else if area {
          // Its lists' names are there even while they have no tasks.
          if list.parts.allSatisfy({ $0.rows.isEmpty && $0.head == nil }) { EmptyPage(title: "No lists yet") }
        } else if empty, list.inbox, session.first.screen?.begun == false {
          FirstTask(inbox: list.id)
        } else if empty {
          EmptyPage(
            title: list.inbox
              ? "What’s up next?" : list.isNotebook ? "No notes yet" : "No tasks or notes yet",
            text: looks ? nil
              : list.isNotebook ? "Tap + to add a note." : "Tap + to add a task or note.")
        }
        ListRoutines(list: list)
        // One run of headings and rows, so a row can be dragged from section to section.
        let lines = dropped ?? list.lines(folded: model.folded)
        ForEach(lines + [.end]) { one in
          // All or none: a List lets nothing go at the place of a row that can't be moved itself.
          line(one, in: list).moveDisabled(picking.on || area || looks || !list.sorts)
        }
        .onMove { from, to in
          guard let from = from.first, let (drop, page) = list.dropping(
              from, before: min(to, lines.count), of: lines)
          else { return }
          dropped = page
          session.drop(drop, in: list.id)
        }
        // @feature:tasks.add-drag-plus
        .dropDestination(for: String.self) { items, to in
          guard !looks, items.first == AddedFrom.plus else { return }
          spot = list.adding(before: to, of: lines)
        }
        PageEdge(Jump.bottom)
      } else {
        PageLoading()
      }
    }
    .page()
    .animation(.snappy, value: model.shown.model)
    .animation(.snappy, value: model.folded)
  }

  /// An area's page has its lists' names as headings: each opens the list.
  private func inside(_ head: ListScreen.Head) -> Browse.Place? {
    guard model.shown.model?.area == true, head.kind == "sublist", let id = head.id else {
      return nil
    }
    return .init(id: id, name: head.name ?? "", icon: head.icon ?? .usual, color: head.color)
  }

  /// To what an invitation led to, once it has arrived.
  private func joined(_ at: Answering.Joined) {
    Task {
      await session.sync()
      if at.routines { return ways.tab = .routines }
      for _ in 0..<60 {
        if let place = session.browse.shown.model?.place(at.list) { return ways.open(.list(place)) }
        try? await Task.sleep(for: .milliseconds(500))
      }
    }
  }

  private func fold(_ one: ListScreen.Line) {
    // Nothing is done to tasks that aren't shown.
    guard !picking.on else { return }
    dropped = nil
    model.fold(one.part)
  }

  @ViewBuilder private func line(_ one: ListScreen.Line, in list: ListScreen) -> some View {
    if let row = one.row {
      TaskRowView(
        task: row.task, depth: row.depth, description: row.description,
        described: list.isNotebook ? 3 : 2, lines: list.options.lines, fold: row.fold
      ) {
        dropped = nil
        model.foldSubtasks(row.task.id)
      }
    } else if let head = one.head, let list = inside(head) {
      Button { ways.open(.list(list)) } label: {
        GroupHeading(head, count: one.count).overlay(alignment: .bottomTrailing) {
          Glyph(.chevronRight, 14).foregroundStyle(Tone.subtleForeground)
            .frame(minHeight: 40).padding(.trailing, 16).accessibilityHidden(true)
        }
        .contentShape(.rect)
      }
      .buttonStyle(.plain)
      .pageRow()
      .accessibilityIdentifier("list \(list.name)")
    } else if let head = one.head {
      Group {
        if head.kind == "completed" {
          Heading(String(localized: "Completed"), hint: "\(one.count)")
        } else if head.kind == "section", let id = head.id {
          Heading(title: Words.name(head.name ?? ""), mark: { EmptyView() }) {
            if !looks { SectionMenu(id: id, head: head) }
          }
        } else {
          GroupHeading(head)
        }
      }
      .overlay(alignment: .bottomTrailing) {
        if one.folded {
          HStack(spacing: 4) {
            if head.kind != "completed" {
              Text("\(one.count)").type(Typography.xs).foregroundStyle(Tone.subtleForeground)
            }
            Glyph(.chevronDown, 14).foregroundStyle(Tone.mutedForeground)
              .rotationEffect(.degrees(-90))
          }
          .frame(minHeight: 40)
          // Beside a section's menu.
          .padding(.trailing, head.kind == "section" ? 50 : 16)
          .transition(.opacity)
          .allowsHitTesting(false)
          .accessibilityHidden(true)
        }
      }
      .contentShape(.rect)
      .onTapGesture { fold(one) }
      .environment(
        \.headingState,
        one.folded
          ? String(localized: "Collapsed") + ", " + String(localized: "\(one.count) tasks")
          : String(localized: "Expanded")
      )
      .accessibilityAction(named: one.folded ? "Expand" : "Collapse") { fold(one) }
    } else {
      Color.clear.frame(height: one == .end ? 64 : 12)
        .listRowInsets(EdgeInsets()).listRowSeparator(.hidden).listRowBackground(Color.clear)
        .accessibilityHidden(true)
    }
  }
}

/// Says which notebook is on screen, for what can be done with its notes.
private struct InNotebook: ViewModifier {
  let list: String
  let now: Bool
  @Environment(OpenCard.self) private var card

  func body(content: Content) -> some View {
    content
      .onAppear { if now { card.notebook = list } }
      .onChange(of: now) {
        if now { card.notebook = list } else if card.notebook == list { card.notebook = nil }
      }
      .onDisappear { if card.notebook == list { card.notebook = nil } }
  }
}

/// Closes a page that was opened on another one. The page asks for it here and not in one of its
/// rows, where `dismiss` does nothing.
struct Leaving: ViewModifier {
  let now: Bool
  @Environment(\.dismiss) private var dismiss

  func body(content: Content) -> some View {
    content.onChange(of: now) { if now { dismiss() } }
  }
}

/// What can be done with a section, at the end of its heading.
struct SectionMenu: View {
  let id: String
  let head: ListScreen.Head
  /// A board's column: its places are left and right.
  var sideways = false
  @Environment(Session.self) private var session
  @State private var renaming = false
  @State private var name = Typed()

  var body: some View {
    Menu {
      Button {
        name = Typed(head.name ?? "")
        renaming = true
      } label: {
        Label { Text("Rename") } icon: { Icon.edit.image() }
      }
      if head.first != true {
        Button(
          sideways ? "Move left" : "Move up", systemImage: sideways ? "arrow.left" : "arrow.up"
        ) { session.moveSection(id, up: true) }
      }
      if head.last != true {
        Button(
          sideways ? "Move right" : "Move down", systemImage: sideways ? "arrow.right" : "arrow.down"
        ) { session.moveSection(id, up: false) }
      }
      Button(role: .destructive) { session.deleteSection(id) } label: {
        Label { Text("Delete section") } icon: { Icon.trash.image() }
      }
    } label: {
      Glyph(.more, 16).foregroundStyle(Tone.subtleForeground)
        .frame(width: 44, height: 40).contentShape(.rect)
    }
    .buttonStyle(.plain)
    .padding(.trailing, -14)
    .accessibilityLabel("Section menu")
    .accessibilityIdentifier("section \(head.name ?? "")")
    .unsaved(renaming)
    .alert("Rename section", isPresented: $renaming) {
      TextField("Section name", text: $name.text)
      Button("Save") {
        if let new = name.take(cleaned: Typed.trimmed) { session.renameSection(id, to: new) }
      }
      Button("Cancel", role: .cancel) {}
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
  private var count: Int?

  /// `count`: how many tasks it has, said after its name.
  init(_ head: ListScreen.Head, count: Int? = nil) {
    self.count = count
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

  /// Whether a group with this in common has one.
  static func shows(_ key: ListScreen.Key) -> Bool {
    ["pinned", "list", "overdue", "day", "priority", "tag", "noTag", "later", "noDate", "week",
      "earlier"]
      .contains(key.kind)
  }

  static func title(_ key: ListScreen.Key, list: String?) -> String? {
    GroupHeading(key, list: list).title
  }

  /// Its words; nil without a heading.
  var title: String? {
    switch (kind, key?.kind) {
    case ("completed", _): String(localized: "Completed")
    case ("pinned", _), (_, "pinned"): String(localized: "Pinned")
    case ("section", _), ("sublist", _), (_, "list"): Words.name(name ?? "")
    case (_, "overdue"): String(localized: "Overdue")
    case (_, "day"): Words.dayName(key?.date ?? "", days: key?.days ?? 0)
    case (_, "priority"):
      key?.priority ?? 0 == 0
        ? String(localized: "No priority") : Words.priority(key?.priority ?? 0)
    case (_, "tag"): key?.tag
    case (_, "noTag"): String(localized: "No tag")
    case (_, "later"): String(localized: "Later")
    case (_, "week"): String(localized: "This week")
    case (_, "earlier"): String(localized: "Earlier")
    case (_, "noDate"): String(localized: "No date")
    default: nil
    }
  }

  var body: some View {
    switch (kind, key?.kind) {
    case ("pinned", _), (_, "pinned"): PinnedHeading()
    case ("section", _): Heading(name ?? "")
    case ("sublist", _), (_, "list"):
      if let icon {
        Heading(
          list: name ?? "", icon: icon, color: color,
          hint: count.flatMap { $0 > 0 ? "\($0)" : nil })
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
    case (_, "week"): Heading(String(localized: "This week"))
    case (_, "earlier"): Heading(String(localized: "Earlier"))
    case (_, "noDate"): Heading(String(localized: "No date"))
    default: EmptyView()
    }
  }
}
