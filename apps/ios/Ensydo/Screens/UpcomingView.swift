import EnsydoKit
import SwiftUI

/// The week day by day, then what's further away.
struct UpcomingView: View {
  @State private var model: Listing<Upcoming>
  @State private var picking = Picking()
  @State private var filtering = false

  init(hub: ScreenHub) { _model = State(initialValue: Listing(upcoming: hub, kept: Launch.looks)) }

  var body: some View {
    List {
      if let up = model.shown.model {
        // A day with only events comes as a group without rows; iOS draws no events yet.
        let groups = up.groups.filter { !$0.rows.isEmpty }
        if up.pinned.isEmpty, groups.isEmpty, up.parts.isEmpty, up.filters.chosen != nil {
          EmptyPage(title: "No tasks match this filter.")
        } else if up.pinned.isEmpty, groups.isEmpty, up.parts.isEmpty {
          EmptyPage(title: "Nothing coming up", text: "Tasks with a date show up here.")
        }
        if !up.pinned.isEmpty {
          PinnedHeading()
          rows(up.pinned, up)
        }
        ForEach(groups) { g in
          heading(g)
          rows(g.rows, up)
        }
        ForEach(up.parts) { part in
          GroupHeading(part.key, list: part.listName, mark: part.rows.first?.listMark)
          rows(part.rows, up)
        }
        if up.options.doneMode == "section", !up.done.isEmpty {
          Heading(String(localized: "Completed"))
          rows(up.done, up, showList: true)
        }
      }
    }
    .page()
    .animation(.snappy, value: model.shown.model)
    .header(
      String(localized: "Upcoming"), about: String(localized: "What’s coming up, day by day"),
      root: true, heading: model.shown.model.map {
        !$0.pinned.isEmpty || !$0.parts.isEmpty || $0.groups.contains { !$0.rows.isEmpty }
      } ?? false,
      tools: ViewButton(page: model),
      below: TagFilter.below(model.shown.model?.filters, $model.filter, open: $filtering)
    ) { Glyph(.calendarRange, 24).foregroundStyle(Tone.red) }
    .addButton(from: .upcoming) { model.filter.keep($0) }
    .selecting(picking)
    // Nothing is done to tasks that aren't shown any more.
    .onChange(of: model.filter) { picking.end() }
    .sheet(isPresented: $filtering) {
      TagFilterSheet(offers: model.shown.model?.filters, filter: $model.filter)
    }
    .task(id: model.look) { await model.run() }
  }

  private func rows(_ tasks: [TaskRow], _ up: Upcoming, showList: Bool = false) -> some View {
    ForEach(tasks) {
      TaskRowView(
        task: $0, showList: showList || up.options.group != "list", lines: up.options.lines)
    }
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
