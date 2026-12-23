import EnsydoKit
import SwiftUI

/// The week day by day, then what's further away.
struct UpcomingView: View {
  @State private var model: ViewModel<Upcoming>
  @State private var filtering = false

  init(hub: ScreenHub) { _model = State(initialValue: ViewModel(upcoming: hub)) }

  var body: some View {
    List {
      PageTitle(
        String(localized: "Upcoming"), about: String(localized: "What’s coming up, day by day"),
        icon: .calendarRange, color: Tone.red)
      if let up = model.shown.model {
        TagFilter(offers: up.filters, filter: $model.filter, open: $filtering)
        if up.pinned.isEmpty, up.groups.isEmpty, up.filters.chosen != nil {
          EmptyPage(title: "No tasks match this filter.")
        } else if up.pinned.isEmpty, up.groups.isEmpty {
          EmptyPage(title: "Nothing coming up", text: "Tasks with a date show up here.")
        }
        if !up.pinned.isEmpty {
          PinnedHeading()
          rows(up.pinned)
        }
        ForEach(up.groups) { g in
          heading(g)
          rows(g.rows)
        }
        if !up.done.isEmpty {
          Heading(String(localized: "Completed"))
          rows(up.done)
        }
      }
    }
    .page()
    .animation(.snappy, value: model.shown.model)
    .titled(String(localized: "Upcoming"), root: true)
    .addButton(from: .upcoming) { model.filter.keep($0) }
    .sheet(isPresented: $filtering) {
      TagFilterSheet(offers: model.shown.model?.filters, filter: $model.filter)
    }
    .task(id: model.filter) { await model.run() }
  }

  private func rows(_ tasks: [TaskRow]) -> some View {
    ForEach(tasks) { TaskRowView(task: $0, showList: true) }
  }

  @ViewBuilder private func heading(_ g: Upcoming.Group) -> some View {
    switch g.kind {
    case .overdue:
      Heading(
        String(localized: "Overdue"), icon: .overdue, iconColor: Tone.destructive,
        color: Tone.destructive)
    case .day:
      Heading(
        Words.dayName(g.date ?? "", days: g.days ?? 0),
        hint: Words.dayHint(g.date ?? "", days: g.days ?? 0))
    case .later: Heading(String(localized: "Later"))
    case .none: Heading(String(localized: "No date"))
    }
  }
}
