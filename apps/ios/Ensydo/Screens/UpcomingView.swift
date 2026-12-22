import EnsydoKit
import SwiftUI

/// The week day by day, then what's further away.
struct UpcomingView: View {
  @State private var model: ScreenModel<Upcoming>

  init(hub: ScreenHub) { _model = State(initialValue: ScreenModel(.upcoming, hub)) }

  var body: some View {
    List {
      if let up = model.shown.model {
        if !up.pinned.isEmpty { group(up.pinned, Heading(title: String(localized: "Pinned"))) }
        ForEach(up.groups) { g in group(g.rows, heading(g)) }
        if !up.done.isEmpty { group(up.done, Heading(title: String(localized: "Completed"))) }
      }
    }
    .page()
    .animation(.snappy, value: model.shown.model)
    .overlay {
      if let up = model.shown.model, up.pinned.isEmpty, up.groups.isEmpty {
        ContentUnavailableView {
          Label("Nothing coming up", systemImage: "calendar")
        } description: {
          Text("Tasks with a date show up here.")
        }
        .allowsHitTesting(false)
      }
    }
    .navigationTitle("Upcoming")
    .addButton(from: .other)
    .task { await model.run() }
  }

  @ViewBuilder private func group(_ rows: [TaskRow], _ heading: Heading) -> some View {
    heading.pageRow()
    ForEach(rows) { TaskRowView(task: $0, showList: true).pageRow() }
  }

  private func heading(_ g: Upcoming.Group) -> Heading {
    switch g.kind {
    case .overdue: Heading(title: String(localized: "Overdue"), color: Tone.destructive)
    case .day:
      Heading(title: Words.heading(g.date ?? "", days: g.days ?? 0), color: Tone.foreground)
    case .later: Heading(title: String(localized: "Later"))
    case .none: Heading(title: String(localized: "No date"))
    }
  }
}
