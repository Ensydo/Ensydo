import EnsydoKit
import SwiftUI

/// A look back at the last seven days: what got done, and what has waited more than a week, each
/// to move or to let go (won't do, with Undo). No points, no goals.
// @feature:history.week
struct WeekBackView: View {
  @State private var page: WeekBackPage

  init(hub: ScreenHub) { _page = State(initialValue: WeekBackPage(hub)) }

  var body: some View {
    List {
      if let week = page.shown {
        WeekDone(week: week).pageRow()
        Heading(String(localized: "Still waiting"))
          .accessibilityIdentifier("week waiting")
        if week.waiting.isEmpty {
          Text("Nothing has waited longer than a week.")
            .type(Typography.body).foregroundStyle(Tone.mutedForeground)
            .padding(.horizontal, 16).padding(.vertical, 4)
            .pageRow()
        }
        ForEach(week.waiting) { WaitingRow(waiting: $0) }
        if week.hasMore {
          TextAction("Show all \(week.waitingCount)", quiet: true) { page.showAll() }
            .accessibilityIdentifier("week all")
            .padding(.horizontal, 16)
            .pageRow()
        }
      }
    }
    .page()
    .animation(.snappy, value: page.shown)
    .header(String(localized: "Your week")) {
      Glyph(.weekBack, 30).foregroundStyle(Tone.mutedForeground)
    }
    .task(id: page.all) { await page.run() }
  }
}

/// How many got done, from which day to which, and each day's bar (none when nothing did).
private struct WeekDone: View {
  let week: WeekBack
  @ScaledMetric(relativeTo: .body) private var height = 48.0

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      Group {
        if week.done > 0 {
          Text("\(week.done) things done")
        } else {
          Text("Nothing ticked off in the last seven days.")
        }
      }
      .type(Typography.listSection).foregroundStyle(Tone.foreground)
      .accessibilityAddTraits(.isHeader)
      .accessibilityIdentifier("week done")
      if let first = week.days.first, let last = week.days.last {
        Text("\(Self.day(first.date)) to \(Self.day(last.date))")
          .type(Typography.body).foregroundStyle(Tone.mutedForeground)
      }
      if week.done > 0 { bars.padding(.top, 16) }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .padding(.horizontal, 16).padding(.top, 4).padding(.bottom, 12)
  }

  private var bars: some View {
    let most = max(1, week.days.map(\.done).max() ?? 1)
    return HStack(alignment: .bottom, spacing: 8) {
      ForEach(week.days) { day in
        VStack(spacing: 6) {
          RoundedRectangle(cornerRadius: Corner.segment)
            .fill(day.done > 0 ? Tone.state.opacity(0.25) : Tone.fillQuiet)
            .frame(height: height * (day.done > 0 ? max(0.12, Double(day.done) / Double(most)) : 0.04))
            .frame(height: height, alignment: .bottom)
          Text(Words.date(day.date).formatted(.dateTime.weekday(.narrow)))
            .type(Typography.micro).foregroundStyle(Tone.mutedForeground)
        }
        .frame(maxWidth: .infinity)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(
          "\(Words.date(day.date).formatted(.dateTime.weekday(.wide))): \(day.done) done")
      }
    }
    .frame(maxWidth: 320)
  }

  private static func day(_ iso: String) -> String {
    Words.date(iso).formatted(.dateTime.day().month(.abbreviated))
  }
}

/// A waiting task: its title, how long and in which list, and what to do about it. A tap opens it.
private struct WaitingRow: View {
  let waiting: WeekBack.Waiting
  @Environment(Session.self) private var session
  @Environment(OpenCard.self) private var card
  /// One that repeats asks which: this one or the whole series.
  @State private var asking = false

  private var task: TaskRow { waiting.row }
  private var title: String { Words.name(task.name) }

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      Button { card.open(task) } label: {
        VStack(alignment: .leading, spacing: 0) {
          Text(title).type(Typography.rowTitle).foregroundStyle(Tone.foreground).lineLimit(3)
          Text(verbatim: "\(long) · \(list)")
            .type(Typography.body).foregroundStyle(Tone.mutedForeground).lineLimit(3)
        }
        .multilineTextAlignment(.leading)
        .frame(maxWidth: .infinity, alignment: .leading)
        .contentShape(.rect)
      }
      .buttonStyle(.plain)
      .accessibilityIdentifier("waiting \(task.title)")
      ViewThatFits(in: .horizontal) {
        HStack(spacing: 24) { buttons }
        VStack(alignment: .leading, spacing: 0) { buttons }
      }
    }
    .padding(.horizontal, 16).padding(.top, 8)
    .pageRow()
    .confirmationDialog("Won’t do “\(title)”?", isPresented: $asking, titleVisibility: .visible) {
      Button("Just this one") { session.wontDo([task.id]) }
      Button("Stop repeating") { session.wontDo([task.id], series: true) }
    } message: {
      Text("Skip just this one (it moves on to the next) or stop the whole series?")
    }
  }

  @ViewBuilder private var buttons: some View {
    Menu {
      Button("Today") { session.reschedule([task.id], to: .today) }
      Button("Tomorrow") { session.reschedule([task.id], to: .tomorrow) }
      Button("Next week") { session.reschedule([task.id], to: .nextWeek) }
    } label: {
      Text("Move").type(Typography.bodyMedium).foregroundStyle(Tone.mutedForeground)
        .frame(minHeight: ControlSize.control).contentShape(.rect)
    }
    .accessibilityLabel("Move “\(title)” to another day")
    .accessibilityIdentifier("week move \(task.title)")
    TextAction("Let go", quiet: true) {
      if task.when?.repeat == true { asking = true } else { session.wontDo([task.id]) }
    }
    .accessibilityLabel("Let go of \(title)")
    .accessibilityIdentifier("week let go \(task.title)")
  }

  private var long: String {
    switch waiting.unit {
    case .days: String(localized: "\(waiting.count) days")
    case .weeks: String(localized: "\(waiting.count) weeks")
    case .months: String(localized: "\(waiting.count) months")
    }
  }

  private var list: String {
    task.listMark?.inbox == true ? String(localized: "Inbox") : Words.name(task.listName)
  }
}
