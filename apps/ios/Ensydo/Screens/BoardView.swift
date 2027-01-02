import EnsydoKit
import SwiftUI

/// A list's columns beside each other (Android's BoardView): a swipe goes to the next one, a held
/// card is dragged to another place or column.
struct BoardView: View {
  let list: ListScreen
  let page: Listing<ListScreen>
  /// The section in view: + adds to it.
  @Binding var section: String?
  /// Where the plus was let go.
  @Binding var spot: AddedFrom?
  @Environment(Session.self) private var session
  @State private var model: BoardModel<Board>
  @State private var at: String?
  /// The card a dragged one would land above; a column's name: at its end.
  @State private var over: String?
  @State private var adding = false
  @State private var name = ""
  /// Where it's scrolled to, which changes with each frame of a swipe: nothing is drawn from it.
  @State private var sight = Sight()

  private final class Sight {
    /// The board's middle, from its first column's edge.
    var middle: CGFloat = 0
    var width: CGFloat = 0
  }
  private static let gap: CGFloat = 12

  init(
    list: ListScreen, page: Listing<ListScreen>, hub: ScreenHub, section: Binding<String?>,
    spot: Binding<AddedFrom?>
  ) {
    self.list = list
    self.page = page
    _section = section
    _spot = spot
    _model = State(initialValue: BoardModel(list: list.id, hub))
  }

  var body: some View {
    ScrollView(.horizontal) {
      HStack(alignment: .top, spacing: Self.gap) {
        if let board = model.shown {
          if !board.routines.isEmpty {
            BoardRoutines(
              routines: board.routines, today: list.today, framed: board.options.cards,
              spot: { RoutineSpot(before: $0, of: board.routines.map(\.id)) })
          }
          ForEach(board.columns) { column in
            BoardColumn(id: Self.name(column.key), framed: board.options.cards) {
              heading(column, board)
            } cards: {
              cards(column, board)
            }
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: {
              sight.width = $0
              place()
            }
          }
          if page.showsDone, !board.done.isEmpty {
            BoardColumn(id: "done", framed: board.options.cards) {
              Heading(String(localized: "Completed"), hint: "\(board.done.count)")
            } cards: {
              ForEach(board.done) { task in
                BoardCard(framed: board.options.cards) {
                  TaskRowView(task: task, showList: false, lines: board.options.lines)
                }
              }
            }
          }
          if list.canAddSection, board.options.group == "section" { addSection }
        }
      }
      .scrollTargetLayout()
    }
    .scrollIndicators(.hidden)
    .contentMargins(.horizontal, 12, for: .scrollContent)
    .scrollTargetBehavior(.viewAligned)
    .scrollPosition(id: $at)
    .background(Tone.background)
    .columns(of: page, model.shown?.options)
    .jumps(columns: jumps, to: $at)
    .animation(.snappy, value: model.shown)
    .addsBelow { [model] in model.shown?.adding(below: $0) }
    .task(id: page.look) { await model.run(page.look) }
    .onScrollGeometryChange(for: CGFloat.self) { $0.visibleRect.midX } action: { _, middle in
      sight.middle = middle
      place()
    }
    .onChange(of: model.shown?.columns.map(\.key)) { place() }
    .unsaved(adding)
    .alert("New section", isPresented: $adding) {
      TextField("Section name", text: $name)
      Button("Add") {
        let name = name.trimmingCharacters(in: .whitespacesAndNewlines)
        if !name.isEmpty { session.addSection(to: list.id, name: name) }
      }
      Button("Cancel", role: .cancel) {}
    }
  }

  private static func name(_ key: Board.Column.Key) -> String {
    var parts: [String?] = [key.kind, key.id]
    if let group = key.group {
      parts += [group.kind, group.date, group.tag, group.priority.map(String.init)]
    }
    return parts.compactMap(\.self).joined(separator: " ")
  }

  private var jumps: [Jump] {
    guard let board = model.shown else { return [] }
    return board.columns.map { column in
      let name =
        if let head = board.head(column) {
          Words.name(head.name ?? "")
        } else if let key = column.key.group {
          GroupHeading(key).title ?? String(localized: "Others")
        } else {
          board.hasSections ? String(localized: "No section") : Words.name(board.name)
        }
      return Jump(id: Self.name(column.key), name: name, count: column.count)
    }
  }

  private func place() {
    let now = model.shown?.section(at: sight.middle, width: sight.width, gap: Self.gap)
    if section != now { section = now }
  }

  @ViewBuilder private func heading(_ column: Board.Column, _ board: Board) -> some View {
    if let head = board.head(column) {
      Heading(title: Words.name(head.name ?? ""), hint: "\(column.count)", mark: { EmptyView() }) {
        SectionMenu(id: head.id ?? "", head: head, sideways: true)
      }
    } else if let key = column.key.group {
      if GroupHeading.shows(key) { GroupHeading(key) } else { Color.clear.frame(height: 72) }
    } else {
      Heading(
        board.hasSections ? String(localized: "No section") : Words.name(board.name),
        hint: "\(column.count)")
    }
  }

  private func cards(_ column: Board.Column, _ board: Board) -> some View {
    BoardCards(
      cards: column.cards, options: board.options, end: Self.name(column.key), over: $over,
      drags: column.key.kind != "group", fold: page.foldSubtasks,
      add: { spot = board.adding(in: column, before: $0) }
    ) { id, before in
      guard let drop = board.dropping(id, in: column, before: before) else { return false }
      session.drop(drop, in: list.id)
      return true
    }
  }

  private var addSection: some View {
    Button {
      name = ""
      adding = true
    } label: {
      HStack(spacing: 8) {
        Glyph(.add, 18)
        Text("Add section").type(Typography.row)
        Spacer(minLength: 0)
      }
      .foregroundStyle(Tone.mutedForeground)
      .padding(.horizontal, 16)
      .frame(minHeight: 44)
      .contentShape(.rect)
    }
    .buttonStyle(.plain)
    .modifier(ColumnWidth())
    .id("add")
    .accessibilityIdentifier("add column")
  }
}

extension EnvironmentValues {
  /// A board's columns' chosen width; nil: a phone's.
  @Entry fileprivate var columnWidth: CGFloat?
}

extension View {
  /// The columns of `page`'s board in it are as wide as chosen, where there's room for several.
  func columns(of page: Listing<some Viewed>, _ options: ListOptions?) -> some View {
    modifier(ChosenColumns(page: page, options: options))
  }
}

// @feature:board.column-width
private struct ChosenColumns<Model: Viewed>: ViewModifier {
  let page: Listing<Model>
  let options: ListOptions?
  @Environment(\.horizontalSizeClass) private var room

  func body(content: Content) -> some View {
    content.environment(
      \.columnWidth,
      room == .regular ? options.map { CGFloat(page.columnWidth($0)) } : nil)
  }
}

/// As wide as a board's columns are: with the next one's edge in view.
private struct ColumnWidth: ViewModifier {
  @Environment(\.columnWidth) private var chosen

  func body(content: Content) -> some View {
    content.containerRelativeFrame(.horizontal) { width, _ in
      min(chosen ?? .infinity, width * 0.85)
    }
  }
}

/// One of a board's columns, which scrolls on its own.
struct BoardColumn<Head: View, Cards: View>: View {
  let id: String
  /// Its tasks are cards on a ground of its own.
  let framed: Bool
  @ViewBuilder let heading: Head
  @ViewBuilder let cards: Cards

  var body: some View {
    VStack(spacing: 0) {
      // A heading on a page has room above it that it doesn't need here.
      heading.padding(.top, -32)
      ScrollView {
        LazyVStack(spacing: framed ? 6 : 0) { cards }
          .padding(.horizontal, framed ? 9 : 0)
          .padding(.bottom, 96)
      }
      .scrollIndicators(.hidden)
    }
    .modifier(ColumnWidth())
    .background(
      framed ? Tone.cardsColumn : .clear, in: .rect(cornerRadius: 12, style: .continuous)
    )
    .id(id)
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("column \(id)")
  }
}

// @feature:board.habits-column
/// The routines' column, before the tasks'.
struct BoardRoutines: View {
  let routines: [RoutineRow]
  let today: String
  let framed: Bool
  /// Where the plus makes a new one, let go before the one at this place, or after the last; nil:
  /// it can't be let go here.
  let spot: ((Int) -> RoutineSpot?)?
  @Environment(OpenRoutine.self) private var open
  /// Before which one the plus is.
  @State private var over: Int?

  var body: some View {
    BoardColumn(id: "routines", framed: framed) {
      Heading(
        String(localized: "Routines"), icon: .routines, iconColor: Tone.mutedForeground,
        color: Tone.foreground, hint: "\(routines.count)")
    } cards: {
      ForEach(Array(routines.enumerated()), id: \.element.id) { at, routine in
        let card = BoardCard(framed: framed) { ListRoutineRow(routine: routine, today: today) }
        if spot == nil { card } else { taking(card, at) }
      }
      if spot != nil {
        taking(Color.clear.frame(height: 88).contentShape(.rect), routines.count)
          .accessibilityHidden(true)
      }
    }
  }

  // @feature:tasks.add-drag-plus
  private func taking(_ content: some View, _ at: Int) -> some View {
    content
      .overlay(alignment: .top) {
        if over == at { Capsule().fill(Tone.primary).frame(height: 3).padding(.horizontal, 12) }
      }
      .dropDestination(for: String.self) { items, _ in
        over = nil
        guard items.first == AddedFrom.plus else { return false }
        open.add(at: spot?(at))
        return true
      } isTargeted: {
        if $0 { over = at } else if over == at { over = nil }
      }
  }
}

/// What a task is on in a column.
struct BoardCard<Rows: View>: View {
  let framed: Bool
  @ViewBuilder let rows: Rows

  var body: some View {
    if framed {
      rows.padding(.horizontal, -4)
        .background(Tone.cardsCard, in: .rect(cornerRadius: 8, style: .continuous))
    } else {
      rows
    }
  }
}

/// A task on its card, with its subtasks under it.
struct BoardTask: View {
  let card: Board.Card
  let options: ListOptions
  var showList = false
  var fold: (String) -> Void = { _ in }

  var body: some View {
    BoardCard(framed: options.cards) {
      VStack(spacing: 0) {
        ForEach(card.rows) { row in
          TaskRowView(
            task: row.task, showList: showList && row.depth == 0, depth: row.depth,
            description: row.description, lines: options.lines, fold: row.fold,
            // Its own, not the card's: that's about the task it's under.
            menu: row.depth > 0
          ) { fold(row.task.id) }
        }
      }
    }
  }
}

/// A column's tasks, each with its subtasks, and the room under them.
struct BoardCards: View {
  let cards: [Board.Card]
  let options: ListOptions
  var showList = false
  /// Its day's, above them. They stay where they are; let go on them, a card goes to the top.
  var events: WeekEvents.Day?
  /// Its column.
  let end: String
  /// The card a dragged one would land above; a column's name: at its end.
  @Binding var over: String?
  /// They can be dragged.
  let drags: Bool
  let fold: (String) -> Void
  /// The plus let go, above a card or below them all.
  let add: (String?) -> Void
  /// The card let go, above another one; whether it goes there.
  let drop: (String, String?) -> Bool
  @Environment(Picking.self) private var picking: Picking?

  var body: some View {
    if let events {
      let first = cards.first?.id
      VStack(spacing: options.cards ? 6 : 0) {
        EventRows(
          chips: events.chips, rows: events.rows, today: events.days == 0, framed: options.cards)
      }
      .dropDestination(for: String.self) { ids, _ in
        letGo(ids, before: first)
      } isTargeted: {
        target(first ?? end, $0)
      }
    }
    ForEach(cards) { card in
      BoardTask(card: card, options: options, showList: showList, fold: fold)
        .overlay(alignment: .top) { if over == card.id { Self.mark } }
        .contentShape(.dragPreview, .rect(cornerRadius: 8, style: .continuous))
        .modifier(Dragged(id: picking?.on == true || !drags ? nil : card.id))
        // Around the drag, not under it: the other way round, its menu can miss a tap.
        .modifier(Holding(task: picking?.on == true ? nil : card.rows.first?.task))
        .dropDestination(for: String.self) { ids, _ in
          letGo(ids, before: card.id)
        } isTargeted: {
          target(card.id, $0)
        }
    }
    // The room under the last card, also of a column without any.
    Color.clear.frame(minHeight: 240)
      .overlay(alignment: .top) { if over == end { Self.mark } }
      .contentShape(.rect)
      .dropDestination(for: String.self) { ids, _ in
        letGo(ids, before: nil)
      } isTargeted: {
        target(end, $0)
      }
      .accessibilityHidden(true)
  }

  /// Where a dragged card would land.
  private static var mark: some View {
    Capsule().fill(Tone.primary).frame(height: 3).padding(.horizontal, 12)
  }

  private func target(_ id: String, _ on: Bool) {
    if on { over = id } else if over == id { over = nil }
  }

  private func letGo(_ ids: [String], before: String?) -> Bool {
    over = nil
    if ids.first == AddedFrom.plus {
      add(before)
      return true
    }
    return ids.first.map { drop($0, before) } ?? false
  }

  /// Held, it can be dragged; nil: it can't.
  private struct Dragged: ViewModifier {
    let id: String?

    func body(content: Content) -> some View {
      if let id { content.draggable(id) } else { content }
    }
  }
}
