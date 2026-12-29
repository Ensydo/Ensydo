import EnsydoKit
import SwiftUI

/// A list's columns beside each other (Android's BoardView): a swipe goes to the next one, a held
/// card is dragged to another place or column.
struct BoardView: View {
  let list: ListScreen
  let page: Listing<ListScreen>
  /// The section in view: + adds to it.
  @Binding var section: String?
  @Environment(Session.self) private var session
  @Environment(Picking.self) private var picking: Picking?
  @State private var model: BoardModel
  @State private var at: String?
  /// The card a dragged one would land above; a column's name: at its end.
  @State private var over: String?
  @State private var adding = false
  @State private var name = ""

  init(list: ListScreen, page: Listing<ListScreen>, hub: ScreenHub, section: Binding<String?>) {
    self.list = list
    self.page = page
    _section = section
    _model = State(initialValue: BoardModel(list.id, hub))
  }

  var body: some View {
    ScrollView(.horizontal) {
      HStack(alignment: .top, spacing: 12) {
        if let board = model.shown {
          ForEach(board.columns) { column in
            self.column(Self.name(column.key)) {
              heading(column, board)
            } cards: {
              cards(column, board)
            }
          }
          if page.showsDone, !board.done.isEmpty {
            column("done") {
              Heading(String(localized: "Completed"), hint: "\(board.done.count)")
            } cards: {
              ForEach(board.done) { task in
                ground(board) {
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
    // One column a swipe, however fast (XGaGiSrD).
    .scrollTargetBehavior(.viewAligned(limitBehavior: .alwaysByOne))
    .scrollPosition(id: $at)
    .background(Tone.background)
    .animation(.snappy, value: model.shown)
    .task(id: page.look) { await model.run(page.look) }
    .onChange(of: at) { place() }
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

  /// Until it's swiped, the first column is the one in view.
  private func place() {
    let columns = model.shown?.columns ?? []
    let column = columns.first { Self.name($0.key) == at } ?? (at == nil ? columns.first : nil)
    section = column?.key.kind == "section" ? column?.key.id : nil
  }

  private func column(
    _ id: String, @ViewBuilder heading: () -> some View, @ViewBuilder cards: () -> some View
  ) -> some View {
    let framed = model.shown?.options.cards == true
    return VStack(spacing: 0) {
      // A heading on a page has room above it that it doesn't need here.
      heading().padding(.top, -32)
      ScrollView {
        LazyVStack(spacing: framed ? 6 : 0) { cards() }
          .padding(.horizontal, framed ? 9 : 0)
          .padding(.bottom, 96)
      }
      .scrollIndicators(.hidden)
    }
    .containerRelativeFrame(.horizontal) { width, _ in width * 0.85 }
    .background(
      framed ? Tone.cardsColumn : .clear, in: .rect(cornerRadius: 12, style: .continuous)
    )
    .id(id)
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("column \(id)")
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

  @ViewBuilder private func cards(_ column: Board.Column, _ board: Board) -> some View {
    let end = Self.name(column.key)
    ForEach(column.cards) { card in
      ground(board) {
        VStack(spacing: 0) {
          ForEach(card.rows) { row in
            TaskRowView(
              task: row.task, depth: row.depth, description: row.description,
              lines: board.options.lines, fold: row.fold,
              // Its own, not the card's: that's about the task it's under.
              menu: row.depth > 0
            ) { page.foldSubtasks(row.task.id) }
          }
        }
      }
      .overlay(alignment: .top) { if over == card.id { Self.mark } }
      .contentShape(.dragPreview, .rect(cornerRadius: 8, style: .continuous))
      .modifier(Holding(task: picking?.on == true ? nil : card.rows.first?.task))
      .modifier(Dragged(id: picking?.on == true || column.key.kind == "group" ? nil : card.id))
      .dropDestination(for: String.self) { ids, _ in
        drop(ids, column, board, before: card.id)
      } isTargeted: {
        target(card.id, $0)
      }
    }
    // The room under the last card, also of a column without any.
    Color.clear.frame(minHeight: 240)
      .overlay(alignment: .top) { if over == end { Self.mark } }
      .contentShape(.rect)
      .dropDestination(for: String.self) { ids, _ in
        drop(ids, column, board, before: nil)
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

  private func drop(_ ids: [String], _ column: Board.Column, _ board: Board, before: String?) -> Bool {
    over = nil
    guard let id = ids.first, let drop = board.dropping(id, in: column, before: before) else {
      return false
    }
    session.drop(drop, in: list.id)
    return true
  }

  @ViewBuilder private func ground(_ board: Board, @ViewBuilder _ card: () -> some View) -> some View {
    if board.options.cards {
      card().padding(.horizontal, -4)
        .background(Tone.cardsCard, in: .rect(cornerRadius: 8, style: .continuous))
    } else {
      card()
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
    .containerRelativeFrame(.horizontal) { width, _ in width * 0.85 }
    .id("add")
    .accessibilityIdentifier("add column")
  }

  /// Held, it can be dragged; nil: it can't.
  private struct Dragged: ViewModifier {
    let id: String?

    func body(content: Content) -> some View {
      if let id { content.draggable(id) } else { content }
    }
  }
}
