import EnsydoKit
import SwiftUI

// @feature:views.smart-board
/// Today, Upcoming or tasks gathered from every list as columns beside each other (Android's
/// SmartBoardPage), before them the events (by date they're in their days' columns) and Today's
/// routines.
struct SmartBoardView<Model: Viewed>: View {
  let page: Listing<Model>
  /// Said when there's nothing.
  let nothing: LocalizedStringResource
  /// The page, as the plus adds to it.
  let from: AddedFrom
  /// Where the plus was let go.
  @Binding var spot: AddedFrom?
  @Environment(Session.self) private var session
  /// The card a dragged one would land above; a column's name: at its end.
  @State private var over: String?
  @State private var at: String?

  var body: some View {
    // The page is there without its columns for a moment.
    ZStack {
      Tone.background.ignoresSafeArea()
      if let board = page.board {
        if board.columns.isEmpty, board.routines.isEmpty, board.schedule == nil {
          VStack(spacing: 0) {
            EmptyPage(title: nothing)
            Spacer(minLength: 0)
          }
        } else {
          columns(board)
        }
      } else {
        VStack(spacing: 0) {
          PageLoading()
          Spacer(minLength: 0)
        }
      }
    }
    .animation(.snappy, value: page.board)
    .addsBelow { [page, from] in page.board?.adding(below: $0, of: from) }
  }

  private func columns(_ board: SmartBoard) -> some View {
    ScrollView(.horizontal) {
      HStack(alignment: .top, spacing: 12) {
        if let days = board.schedule {
          BoardSchedule(days: days, framed: board.options.cards)
        }
        if !board.routines.isEmpty {
          BoardRoutines(
            routines: board.routines, today: board.today, framed: board.options.cards,
            spot: { RoutineSpot.today(before: $0, of: board.routines)?.spot })
        }
        ForEach(board.columns) { column in
          let name = Self.name(column)
          BoardColumn(id: name, framed: board.options.cards) {
            heading(column)
          } cards: {
            BoardCards(
              cards: column.cards, options: board.options,
              showList: board.options.group != "list" || column.group?.kind != "list",
              events: column.events, end: name, over: $over, drags: true, fold: { _ in },
              add: { spot = board.adding(in: column, before: $0, of: from) }
            ) { id, before in
              guard let of = page.boards, let drop = board.dropping(id, in: column, before: before)
              else { return false }
              session.drop(drop, on: of)
              return true
            }
          }
        }
      }
      .scrollTargetLayout()
    }
    .columns(of: page, board.options)
    .scrollIndicators(.hidden)
    .contentMargins(.horizontal, 12, for: .scrollContent)
    .scrollTargetBehavior(.viewAligned)
    .scrollPosition(id: $at)
    .jumps(columns: board.columns.map(Self.jump), to: $at)
  }

  private static func jump(_ column: SmartBoard.Column) -> Jump {
    let title =
      if let key = column.group {
        GroupHeading(key, list: column.listName).title ?? String(localized: "Others")
      } else {
        String(localized: "This Evening")
      }
    return Jump(id: name(column), name: title, count: column.cards.flatMap(\.rows).count)
  }

  private static func name(_ column: SmartBoard.Column) -> String {
    column.group?.place ?? "evening"
  }

  @ViewBuilder private func heading(_ column: SmartBoard.Column) -> some View {
    if let key = column.group {
      if GroupHeading.shows(key) {
        GroupHeading(
          key, list: column.listName, mark: column.cards.first?.rows.first?.task.listMark)
      } else {
        Color.clear.frame(height: 72)
      }
    } else {
      Heading(
        String(localized: "This Evening"), icon: .moon, iconColor: Tone.mutedForeground,
        color: Tone.foreground)
    }
  }
}

// @feature:calendars.events-in-today
/// The events' column, before the others: today's, or the week's under each day's name. Nothing
/// is let go in it.
private struct BoardSchedule: View {
  let days: [WeekEvents.Day]
  let framed: Bool

  var body: some View {
    BoardColumn(id: "schedule", framed: framed) {
      let count = days.reduce(0) { $0 + $1.chips.count + $1.rows.count }
      Heading(
        String(localized: "Schedule"), icon: .calendar, iconColor: Tone.mutedForeground,
        color: Tone.foreground, hint: "\(count)")
    } cards: {
      // Today's page says itself which day it is.
      let named = days.count > 1 || days.contains { $0.days != 0 }
      ForEach(days) { ScheduleDay(day: $0, named: named, framed: framed) }
    }
  }
}

/// A day of the schedule: its name and its events.
struct ScheduleDay: View {
  let day: WeekEvents.Day
  var named = true
  var framed = false

  var body: some View {
    if named {
      Text(Words.dayName(day.date, days: day.days)).type(Typography.xs)
        .foregroundStyle(Tone.mutedForeground)
        .accessibilityAddTraits(.isHeader)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, framed ? 4 : 16).padding(.top, 8).padding(.bottom, 2)
        .pageRow()
    }
    EventRows(chips: day.chips, rows: day.rows, today: day.days == 0, framed: framed)
  }
}
