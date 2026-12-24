import EnsydoKit
import SwiftUI

struct TodayView: View {
  @State private var model: Listing<Today>
  @State private var picking = Picking()
  @State private var filtering = Launch.filter
  @Environment(Session.self) private var session
  @Environment(OpenCard.self) private var card
  @Environment(OpenRoutine.self) private var routine

  init(hub: ScreenHub) { _model = State(initialValue: Listing(today: hub, kept: Launch.looks)) }

  var body: some View {
    List {
      if let today = model.shown.model {
        PageTitle(
          String(localized: "Today"),
          about: Words.date(today.today).formatted(.dateTime.weekday(.wide).day().month(.wide)),
          icon: .calendarCheck, color: Tone.orange,
          tools: AnyView(
            ViewButton(page: model, open: Launch.view && Launch.list == nil).pageTools()))
        TagFilter(offers: today.filters, filter: $model.filter, open: $filtering)
        content(today)
      }
    }
    .page()
    .animation(.snappy, value: model.shown.model)
    .titled(String(localized: "Today"), root: true)
    .addButton(from: .today) { model.filter.keep($0) }
    .selecting(picking)
    // Nothing is done to tasks that aren't shown any more.
    .onChange(of: model.filter) { picking.end() }
    .sheet(isPresented: $filtering) {
      TagFilterSheet(offers: model.shown.model?.filters, filter: $model.filter)
    }
    .onChange(of: model.shown.model) { was, today in
      if let name = Launch.routine, routine.routine == nil,
        let one = today?.routines.first(where: { $0.name == name }),
        was?.routines.contains(where: { $0.id == one.id }) != true
      {
        routine.open(one.id)
      }
      // `Launch.card`, once its task is there.
      guard let title = Launch.card, card.task == nil,
        let task = today?.groups.flatMap(\.rows).first(where: { $0.title == title }),
        was?.groups.flatMap(\.rows).contains(where: { $0.id == task.id }) != true
      else { return }
      card.open(task)
    }
    .task(id: model.look) { await model.run() }
    .task(id: model.shown.model?.nextDayAt) {
      // The day turns while the app is open.
      guard let at = model.shown.model?.nextDayAt else { return }
      let wait = Double(at) / 1000 - Date.now.timeIntervalSince1970
      if wait > 0 { try? await Task.sleep(for: .seconds(wait)) }
      if !Task.isCancelled { session.tick() }
    }
  }

  @ViewBuilder private func content(_ today: Today) -> some View {
    let routines = today.filters.chosen == nil ? today.routines : []
    if today.open == 0, today.filters.chosen != nil {
      EmptyPage(title: "No tasks match this filter.")
    } else if today.open == 0, routines.isEmpty {
      EmptyPage(
        title: today.done.isEmpty ? "Nothing planned for today." : "All done for today.",
        text: "Tap + to add a task or note.")
    }
    if !today.pinned.isEmpty {
      PinnedHeading()
      rows(today.pinned, today)
    }
    if !today.options.overdueLast { overdue(today) }
    if !routines.isEmpty {
      Heading(
        String(localized: "Routines"), icon: .routines, iconColor: Tone.mutedForeground,
        color: Tone.foreground)
      ForEach(routines) { RoutineRowView(routine: $0, today: today.today) }
    }
    ForEach(today.groups) { group in
      if let list = group.list {
        Heading(list: list.name, icon: list.icon, color: Tone.list(list.color, inbox: list.inbox))
      } else {
        GroupHeading(group.key)
      }
      rows(group.rows, today)
    }
    if !today.evening.isEmpty {
      Heading(
        String(localized: "This Evening"), icon: .moon, iconColor: Tone.mutedForeground,
        color: Tone.foreground)
      rows(today.evening, today)
    }
    if today.options.overdueLast { overdue(today) }
    if today.options.doneMode == "section", !today.done.isEmpty {
      Heading(String(localized: "Completed"))
      rows(today.done, today, showList: true)
    }
  }

  @ViewBuilder private func overdue(_ today: Today) -> some View {
    if !today.overdue.isEmpty {
      Heading(title: String(localized: "Overdue"), color: Tone.destructive) {
        Glyph(.overdue, 18).foregroundStyle(Tone.destructive)
      } end: {
        // It moves every overdue task, so not while the filter hides some.
        if today.reschedule > 0, today.filters.chosen == nil { reschedule }
      }
      rows(today.overdue, today)
    }
  }

  /// Each says its list, but for Completed only where the headings don't (Android's TodayScreen).
  private func rows(_ tasks: [TaskRow], _ today: Today, showList: Bool = false) -> some View {
    ForEach(tasks) {
      TaskRowView(
        task: $0, showList: showList || today.options.group != "list", lines: today.options.lines)
    }
  }

  /// Everything overdue to another day, in one go.
  private var reschedule: some View {
    Menu {
      Button("Today") { session.reschedule(to: .today) }
      Button("Tomorrow") { session.reschedule(to: .tomorrow) }
      Button("Next week") { session.reschedule(to: .nextWeek) }
    } label: {
      HStack(spacing: 6) {
        Glyph(.calendarClock, 16)
        Text("Reschedule").type(Typography.xs)
      }
      .foregroundStyle(Tone.primaryText)
      .frame(minHeight: 44)
      .contentShape(.rect)
      .padding(.vertical, -4)
    }
    .accessibilityIdentifier("reschedule")
  }
}
