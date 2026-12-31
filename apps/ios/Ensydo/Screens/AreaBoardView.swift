import EnsydoKit
import SwiftUI

// @feature:areas.board
/// An area's lists as columns beside each other, each with its sections (Android's AreaBoard). Its
/// cards aren't dragged: into another column would be into another list.
struct AreaBoardView: View {
  let page: Listing<ListScreen>
  @Environment(Ways.self) private var ways
  @State private var model: BoardModel<AreaBoard>

  init(area: String, page: Listing<ListScreen>, hub: ScreenHub) {
    self.page = page
    _model = State(initialValue: BoardModel(area: area, hub))
  }

  var body: some View {
    ZStack(alignment: .top) {
      Tone.background.ignoresSafeArea()
      if let board = model.shown {
        if board.columns.isEmpty, board.routines.isEmpty {
          EmptyPage(title: "No lists yet")
        } else {
          columns(board)
        }
      }
    }
    .animation(.snappy, value: model.shown)
    .task(id: page.look) { await model.run(page.look) }
  }

  private func columns(_ board: AreaBoard) -> some View {
    ScrollView(.horizontal) {
      HStack(alignment: .top, spacing: 12) {
        if !board.routines.isEmpty {
          BoardRoutines(
            routines: board.routines, today: board.today, framed: board.options.cards)
        }
        ForEach(board.columns) { column in
          BoardColumn(id: column.id, framed: board.options.cards) {
            heading(column)
          } cards: {
            ForEach(column.parts) { part in
              if part.hasHeading { heading(part, first: part == column.parts.first) }
              ForEach(part.cards) { AreaCard(card: $0, options: board.options) }
            }
            if column.more > 0 {
              Button("Show \(column.more) more") { open(column) }
                .buttonStyle(.plain)
                .type(Typography.row)
                .foregroundStyle(Tone.mutedForeground)
                .frame(maxWidth: .infinity, minHeight: 44)
            }
          }
        }
      }
      .scrollTargetLayout()
    }
    .scrollIndicators(.hidden)
    .contentMargins(.horizontal, 12, for: .scrollContent)
    .scrollTargetBehavior(.viewAligned)
  }

  private func heading(_ column: AreaBoard.Column) -> some View {
    Button { open(column) } label: {
      Heading(
        list: Words.name(column.name), icon: column.icon, color: Tone.list(column.color),
        hint: column.open > 0 ? "\(column.open)" : nil
      )
      .overlay(alignment: .bottomTrailing) {
        Glyph(.chevronRight, 14).foregroundStyle(Tone.subtleForeground)
          .frame(minHeight: 40).padding(.trailing, 16).accessibilityHidden(true)
      }
      .contentShape(.rect)
    }
    .buttonStyle(.plain)
    .accessibilityIdentifier("open column \(column.name)")
  }

  private func heading(_ part: AreaBoard.Part, first: Bool) -> some View {
    Heading(
      part.name.map { Words.name($0) } ?? String(localized: "No section"),
      hint: part.count > 0 ? "\(part.count)" : nil
    )
    // The list's own heading is right above the first.
    .padding(.top, first ? -32 : -16)
  }

  private func open(_ column: AreaBoard.Column) {
    ways.open(
      .list(.init(id: column.id, name: column.name, icon: column.icon, color: column.color)))
  }
}

/// A task on it: held, it has its menu.
private struct AreaCard: View {
  let card: Board.Card
  let options: ListOptions
  @Environment(Picking.self) private var picking: Picking?

  var body: some View {
    BoardTask(card: card, options: options)
      .modifier(Holding(
          task: picking?.on == true ? nil : card.rows.first?.task,
          own: card.rows.first?.task.lookOnly != true))
  }
}
