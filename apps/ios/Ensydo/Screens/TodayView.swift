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
      GetStarted()
      if let today = model.shown.model {
        content(today)
      }
    }
    .page()
    .animation(.snappy, value: model.shown.model)
    .header(
      String(localized: "Today"),
      about: model.shown.model.map {
        Words.date($0.today).formatted(.dateTime.weekday(.wide).day().month(.wide))
      },
      root: true,
      heading: !session.first.shows && model.shown.model.map(startsWithHeading) ?? false,
      tools: ViewButton(page: model, open: Launch.view && Launch.list == nil),
      below: TagFilter.below(model.shown.model?.filters, $model.filter, open: $filtering)
    ) { Glyph(.calendarCheck, 30).foregroundStyle(Tints.color("amber")) }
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
      // `Launch.event` too.
      let events = (today?.events.chips ?? []) + (today?.events.rows ?? [])
      if let title = Launch.event, card.event == nil,
        let event = events.first(where: { $0.title == title }),
        was?.events.chips.contains(where: { $0.key == event.key }) != true,
        was?.events.rows.contains(where: { $0.key == event.key }) != true
      {
        card.event = .init(id: event.key)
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
      await session.tick(at: model.shown.model?.nextDayAt)
    }
    // An event ends.
    .task(id: model.shown.model?.events.nextChangeAt) {
      await session.tick(at: model.shown.model?.events.nextChangeAt)
    }
  }

  /// The circles' too, but not the one that says there are none: it may stay away.
  private func startsWithHeading(_ today: Today) -> Bool {
    startsAbove(today)
      || today.filters.chosen == nil && !today.routines.isEmpty
      || (today.options.overdue == .default && !today.overdue.isEmpty)
      || today.groups.first.map { $0.list != nil || GroupHeading.shows($0.key) } ?? false
  }

  /// Something comes above the routines.
  private func startsAbove(_ today: Today) -> Bool {
    !today.events.isEmpty || !today.pinned.isEmpty
      || (today.options.overdue == .top && !today.overdue.isEmpty)
  }

  @ViewBuilder private func content(_ today: Today) -> some View {
    let routines = today.filters.chosen == nil ? today.routines : []
    if today.open == 0, today.filters.chosen != nil {
      EmptyPage(title: "No tasks match this filter.")
    }
    if !today.events.isEmpty {
      ScheduleHeading()
      EventRows(
        chips: today.events.chips, rows: today.events.rows, today: true)
    }
    if !today.pinned.isEmpty {
      PinnedHeading()
      rows(today.pinned, today)
    }
    if today.options.overdue == .top { overdue(today) }
    if !routines.isEmpty {
      RoutineCircles(routines: routines, today: today.today)
    } else if today.filters.chosen == nil {
      NoneDue(hub: session.hub, first: !startsAbove(today))
    }
    if today.options.overdue == .default { overdue(today) }
    if today.open == 0, today.filters.chosen == nil {
      EmptyPage(
        title: today.done.isEmpty ? "Nothing planned for today." : "All done for today.",
        text: "Tap + to add a task or note.")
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
    if today.options.overdue == .bottom { overdue(today) }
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
