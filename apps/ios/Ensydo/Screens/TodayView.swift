import EnsydoKit
import SwiftUI

struct TodayView: View {
  @State private var model: Listing<Today>
  @State private var picking = Picking()
  @State private var finding = false
  /// Where the plus was let go.
  @State private var spot: AddedFrom?
  @State private var filtering: FilterBy? = Launch.filter ? .tags : nil
  @Environment(Session.self) private var session
  @Environment(OpenCard.self) private var card
  @Environment(OpenRoutine.self) private var routine
  @Environment(TaskDrag.self) private var drag

  init(hub: ScreenHub) { _model = State(initialValue: Listing(today: hub, kept: Launch.looks)) }

  var body: some View {
    // One header for both, as on a list's page.
    ZStack {
      if model.isBoard {
        SmartBoardView(page: model, nothing: nothing, from: .today, spot: $spot)
      } else {
        rows
      }
    }
    .task { await Launch.asBoard(model, session) }
    .header(
      String(localized: "Today"),
      about: model.shown.model.map {
        Words.date($0.today).formatted(.dateTime.weekday(.wide).day().month(.wide))
      },
      root: true,
      heading: !model.isBoard && !session.first.shows
        && model.shown.model.map(startsWithHeading) ?? false,
      fixed: model.isBoard,
      tools: PageMenu(
        page: model, finding: $finding, selects: (model.shown.model?.open ?? 0) > 0,
        viewing: Launch.view && Launch.list == nil),
      below: PageFilter.below(
        model.shown.model?.filters, $model.filter, open: $filtering, finding: $finding)
    ) { Glyph(.calendarCheck, 30).foregroundStyle(Tone.view("today")) }
    .addButton(from: .today, spot: $spot, below: { model.shown.model?.adding(below: $0) }) { model.filter.keep($0) }
    .jumps(model.isBoard ? nil : model.shown.model.map(headings), finding: finding)
    .selecting(picking)
    .sensoryFeedback(.selection, trigger: drag.over) { $1 != nil }
    // Nothing is done to tasks that aren't shown any more.
    .onChange(of: model.filter) { picking.end() }
    .sheet(item: $filtering) {
      FilterSheet(by: $0, offers: model.shown.model?.filters, filter: $model.filter).escapes()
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

  private var nothing: LocalizedStringResource {
    model.narrowed ? "No tasks match this filter." : "Nothing planned for today."
  }

  private var rows: some View {
    List {
      PageEdge(Jump.top)
      GetStarted()
      if let today = model.shown.model {
        content(today)
        PageEdge(Jump.bottom)
      } else {
        PageLoading()
      }
    }
    .page()
    .animation(.snappy, value: model.shown.model)
  }

  /// The page's headings, from top to bottom.
  private func headings(_ today: Today) -> [Jump] {
    var all: [Jump] = []
    func add(_ id: String, _ name: String, _ tasks: [TaskRow]) {
      if !tasks.isEmpty { all.append(Jump(id, name, tasks)) }
    }
    func overdue(_ at: OverduePlace) {
      if today.options.overdue == at {
        add("overdue", String(localized: "Overdue"), today.overdue)
      }
    }
    if !today.events.isEmpty { all.append(Jump("schedule", String(localized: "Schedule"))) }
    add("pinned", String(localized: "Pinned"), today.pinned)
    overdue(.top)
    overdue(.default)
    for group in today.groups {
      let name = GroupHeading.title(group.key, list: group.list?.name)
      if let name { add(group.key.place, name, group.rows) }
    }
    add("evening", String(localized: "This Evening"), today.evening)
    overdue(.bottom)
    if today.options.doneMode == "section" {
      add("done", String(localized: "Completed"), today.done)
    }
    return all
  }

  /// The circles' too, but not the one that says there are none: it may stay away.
  private func startsWithHeading(_ today: Today) -> Bool {
    startsAbove(today)
      || !model.narrowed && !today.routines.isEmpty
      || (today.options.overdue == .default && !today.overdue.isEmpty)
      || today.groups.first.map { $0.list != nil || GroupHeading.shows($0.key) } ?? false
  }

  /// Something comes above the routines.
  private func startsAbove(_ today: Today) -> Bool {
    !today.events.isEmpty || !today.pinned.isEmpty
      || (today.options.overdue == .top && !today.overdue.isEmpty)
  }

  @ViewBuilder private func content(_ today: Today) -> some View {
    let routines = !model.narrowed ? today.routines : []
    if today.open == 0, model.narrowed {
      EmptyPage(title: "No tasks match this filter.")
    }
    if !today.events.isEmpty {
      ScheduleHeading().id("schedule")
      EventRows(
        chips: today.events.chips, rows: today.events.rows, today: true)
    }
    if !today.pinned.isEmpty {
      PinnedHeading().id("pinned")
      rows(today.pinned, today, in: .pinned)
    }
    if today.options.overdue == .top { overdue(today) }
    if !routines.isEmpty {
      RoutineCircles(routines: routines, today: today.today)
    } else if !model.narrowed {
      NoneDue(hub: session.hub, spaced: startsWithHeading(today))
    }
    if today.options.overdue == .default { overdue(today) }
    if today.open == 0, !model.narrowed {
      EmptyPage(
        title: today.done.isEmpty ? "Nothing planned for today." : "All done for today.",
        text: "Tap + to add a task or note.")
    }
    ForEach(today.groups) { group in
      empties(today, before: group)
      if let list = group.list {
        heading(list, .init(part: group.part)).id(group.key.place)
      } else {
        GroupHeading(group.key).id(group.key.place)
      }
      rows(group.rows, today, in: .init(group.key), part: group.part)
    }
    empties(today, before: nil)
    if !today.evening.isEmpty {
      evening(.init(part: .evening)).id("evening")
      rows(today.evening, today, in: .evening, part: .evening)
    }
    if today.options.overdue == .bottom { overdue(today) }
    if today.options.doneMode == "section", !today.done.isEmpty {
      Heading(String(localized: "Completed")).id("done")
      rows(today.done, today, in: nil, showList: true)
    }
  }

  /// The lists without tasks today, and This Evening: while a task is dragged it can go there.
  @ViewBuilder private func empties(_ today: Today, before group: Today.Group?) -> some View {
    if drag.moves {
      ForEach(today.empties(before: group)) { one in
        let place = TaskPlace(part: one.part, last: true)
        if let list = one.list { heading(list, place) } else { evening(place) }
      }
    }
  }

  private func heading(_ list: Today.Group.List, _ place: TaskPlace) -> some View {
    Heading(list: list.name, icon: list.icon, color: Tone.list(list.color, inbox: list.inbox))
      .takesTask(place).pageRow()
  }

  private func evening(_ place: TaskPlace) -> some View {
    Heading(
      String(localized: "This Evening"), icon: .moon, iconColor: Tone.mutedForeground,
      color: Tone.foreground
    )
    .takesTask(place).pageRow()
  }

  @ViewBuilder private func overdue(_ today: Today) -> some View {
    if !today.overdue.isEmpty {
      Heading(title: String(localized: "Overdue"), color: Tone.destructive) {
        Glyph(.overdue, 18).foregroundStyle(Tone.destructive)
      } end: {
        // It moves every overdue task, so not while the filter hides some.
        if today.reschedule > 0, !model.narrowed { reschedule }
      }
      .id("overdue")
      rows(today.overdue, today, in: .overdue)
    }
  }

  /// Each says its list, but for Completed only where the headings don't (Android's TodayScreen).
  private func rows(
    _ tasks: [TaskRow], _ today: Today, in group: AddGroup?, part: DropPart? = nil,
    showList: Bool = false
  ) -> some View {
    ForEach(tasks) {
      TaskRowView(
        task: $0, showList: showList || today.options.group != "list", lines: today.options.lines,
        // Not the finished ones.
        place: group == nil || !today.takesDrops
          ? nil : TaskPlace(part: part, row: $0.id, last: $0.id == tasks.last?.id))
    }
    .takesPlus(tasks, in: group, of: .today, at: $spot)
  }

  /// Everything overdue to another day, in one go.
  private var reschedule: some View {
    HeldMenu {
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
