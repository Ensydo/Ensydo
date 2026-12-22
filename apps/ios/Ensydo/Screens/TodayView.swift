import EnsydoKit
import SwiftUI

struct TodayView: View {
  @State private var model: ScreenModel<Today>
  @Environment(Session.self) private var session
  @Environment(OpenCard.self) private var card

  init(hub: ScreenHub) { _model = State(initialValue: ScreenModel(.today, hub)) }

  var body: some View {
    List {
      if let today = model.shown.model {
        Text(Words.date(today.today).formatted(.dateTime.weekday(.wide).day().month(.wide)))
          .font(.subheadline)
          .foregroundStyle(Tone.mutedForeground)
          .pageRow()
        content(today)
      }
    }
    .page()
    .animation(.snappy, value: model.shown.model)
    .overlay { if model.shown.model?.open == 0 { AllDone(any: model.shown.model?.done.isEmpty == false) } }
    .navigationTitle("Today")
    .addButton(from: .today)
    .onChange(of: model.shown.model) { was, today in
      // `Launch.card`, once its task is there.
      guard let title = Launch.card, card.task == nil,
        let task = today?.groups.flatMap(\.rows).first(where: { $0.title == title }),
        was?.groups.flatMap(\.rows).contains(where: { $0.id == task.id }) != true
      else { return }
      card.open(task)
    }
    .task { await model.run() }
    .task(id: model.shown.model?.nextDayAt) {
      // The day turns while the app is open.
      guard let at = model.shown.model?.nextDayAt else { return }
      let wait = Double(at) / 1000 - Date.now.timeIntervalSince1970
      if wait > 0 { try? await Task.sleep(for: .seconds(wait)) }
      if !Task.isCancelled { session.tick() }
    }
  }

  @ViewBuilder private func content(_ today: Today) -> some View {
    rows(today.pinned, heading: Heading(title: String(localized: "Pinned")), showList: true)
    rows(
      today.overdue, heading: Heading(title: String(localized: "Overdue"), color: Tone.destructive),
      showList: true)
    ForEach(today.groups) { group in
      rows(
        group.rows,
        heading: Heading(
          title: group.list?.name ?? "", icon: group.list?.icon, color: Tints.color(group.list?.color)))
    }
    rows(today.evening, heading: Heading(title: String(localized: "This Evening")), showList: true)
    rows(today.done, heading: Heading(title: String(localized: "Done today")), showList: true)
  }

  @ViewBuilder private func rows(_ tasks: [TaskRow], heading: Heading, showList: Bool = false)
    -> some View
  {
    if !tasks.isEmpty {
      heading.pageRow()
      ForEach(tasks) { TaskRowView(task: $0, showList: showList).pageRow() }
    }
  }
}

private struct AllDone: View {
  let any: Bool
  var body: some View {
    ContentUnavailableView {
      Label {
        Text(any ? "All done for today" : "Nothing for today")
      } icon: {
        Image(systemName: any ? "checkmark" : "sun.max").foregroundStyle(Tone.brand)
      }
    } description: {
      Text("Tasks with today’s date show up here.")
    }
    .allowsHitTesting(false)
  }
}
