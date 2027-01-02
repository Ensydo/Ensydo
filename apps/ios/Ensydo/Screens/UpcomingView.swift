import EnsydoKit
import SwiftUI

/// The week day by day, then what's further away.
struct UpcomingView: View {
  @State private var model: Listing<Upcoming>
  @State private var picking = Picking()
  @State private var finding = false
  /// Where the plus was let go.
  @State private var spot: AddedFrom?
  @State private var filtering: FilterBy?
  /// The day tapped in the week, until the list is moved by hand.
  @State private var picked: String?
  /// Whether nothing is on it, so that it has a heading only while it's picked.
  @State private var bare = false
  /// The days whose headings are at the page's top or past it.
  @State private var passed: Set<String> = []
  /// Where a day's heading is once the list went to it.
  @State private var line: CGFloat = 0
  @State private var goal: Goal?
  @Environment(Session.self) private var session
  @Environment(TaskDrag.self) private var drag
  private let hub: ScreenHub
  private let tabs: AnyView

  /// Where the list goes; each tap is another.
  private struct Goal: Equatable {
    let place: String
    let id = UUID()
  }

  init(hub: ScreenHub, tabs: AnyView) {
    self.hub = hub
    self.tabs = tabs
    _model = State(initialValue: Listing(upcoming: hub, kept: Launch.looks))
  }

  var body: some View {
    ScrollViewReader { reader in
      page.onChange(of: goal) { _, goal in
        guard let goal else { return }
        withAnimation { reader.scrollTo(goal.place, anchor: .top) }
      }
    }
  }

  private var page: some View {
    // One header for both, as on a list's page.
    ZStack {
      if model.isBoard {
        SmartBoardView(page: model, nothing: nothing, from: .upcoming, spot: $spot)
      } else {
        rows
      }
    }
    .task { await Launch.asBoard(model, session) }
    .onScrollGeometryChange(for: CGFloat.self) { $0.contentInsets.top + 16 } action: { line = $1 }
    .header(
      Words.month(of: day), about: String(day.prefix(4)), root: true,
      heading: !model.isBoard
        && model.shown.model.map { up in
          !up.pinned.isEmpty || !up.parts.isEmpty || !up.events.days.isEmpty
            || up.groups.contains { !$0.rows.isEmpty }
        } ?? false,
      fixed: model.isBoard,
      tools: HStack(spacing: 0) {
        // There from the first frame, so that the header stays as it is from one view to the next.
        TodayButton(
          there: model.isBoard || model.shown.model.map { selected($0) == $0.today } ?? true
        ) {
          bare = false
          picked = nil
          goal = Goal(place: Jump.top)
        }
        PageMenu(
          page: model, finding: $finding,
          selects: model.shown.model.map { !headings($0).isEmpty } ?? false)
      },
      staying: AnyView(
        VStack(spacing: 0) {
          tabs
          // It goes to a day of the rows.
          if !model.isBoard, let up = model.shown.model {
            WeekStrip(hub: hub, today: up.today, selected: selected(up)) { pick($0, up) }
              // Seven to a line: larger ones don't fit.
              .dynamicTypeSize(...DynamicTypeSize.accessibility1)
              .padding(.top, 4)
          }
        }
      ),
      below: PageFilter.below(
        model.shown.model?.filters, $model.filter, open: $filtering, finding: $finding)
    ) { Glyph(.calendarRange, 30).foregroundStyle(Tone.view("upcoming")) }
    .addButton(from: .upcoming, spot: $spot, below: { model.shown.model?.adding(below: $0) }) { model.filter.keep($0) }
    .jumps(model.isBoard ? nil : model.shown.model.map(headings), finding: finding)
    .selecting(picking)
    .sensoryFeedback(.selection, trigger: drag.over) { $1 != nil }
    .onScrollPhaseChange { if $1 == .interacting { picked = nil } }
    // Nothing is done to tasks that aren't shown any more.
    .onChange(of: model.filter) { picking.end() }
    .sheet(item: $filtering) {
      FilterSheet(by: $0, offers: model.shown.model?.filters, filter: $model.filter).escapes()
    }
    .task(id: model.look) { await model.run() }
    // An event ends.
    .task(id: model.shown.model?.events.nextChangeAt) {
      await session.tick(at: model.shown.model?.events.nextChangeAt)
    }
  }

  private var nothing: LocalizedStringResource {
    model.narrowed ? "No tasks match this filter." : "Nothing coming up"
  }

  private var rows: some View {
    List {
      if let up = model.shown.model {
        let groups = up.groups.filter { shows($0, up) }
        let schedule = !up.events.byDay && !up.events.days.isEmpty
        PageEdge(Jump.top)
        if up.pinned.isEmpty, groups.isEmpty, up.parts.isEmpty, model.narrowed {
          EmptyPage(title: "No tasks match this filter.")
        } else if up.pinned.isEmpty, groups.isEmpty, up.parts.isEmpty, !schedule {
          EmptyPage(title: "Nothing coming up", text: "Tasks with a date show up here.")
        }
        if !up.pinned.isEmpty {
          PinnedHeading().id("pinned")
          rows(up.pinned, up, in: .pinned)
        }
        ForEach(groups) { g in
          empties(up, before: g)
          // One with nothing on it has a heading while it's the day tapped.
          if g.id == groups.first(where: { ($0.date ?? "9") > empty(up) ?? "9" })?.id {
            emptyHeading(up)
          }
          heading(g)
          if let day = up.events.under(g.date) { events(day, of: g) }
          rows(g.rows, up, in: .init(g), part: g.part)
        }
        empties(up, before: nil)
        if !groups.contains(where: { ($0.date ?? "9") > empty(up) ?? "9" }) { emptyHeading(up) }
        ForEach(up.parts) { part in
          GroupHeading(part.key, list: part.listName, mark: part.rows.first?.listMark)
            .id(part.key.place)
          rows(part.rows, up, in: .init(part.key))
        }
        if schedule {
          ScheduleHeading().id("schedule")
          ForEach(up.events.days) { day in
            ScheduleDay(day: day)
          }
        }
        if up.options.doneMode == "section", !up.done.isEmpty {
          Heading(String(localized: "Completed")).id("done")
          rows(up.done, up, in: nil, showList: true)
        }
        PageEdge(Jump.bottom)
      } else {
        PageLoading()
      }
    }
    .page()
    .animation(.snappy, value: model.shown.model)
  }

  /// The page's headings, from top to bottom.
  private func headings(_ up: Upcoming) -> [Jump] {
    var all: [Jump] = []
    if !up.pinned.isEmpty { all.append(Jump("pinned", String(localized: "Pinned"), up.pinned)) }
    all += up.groups.filter { shows($0, up) }.map { g -> Jump in
      let name =
        switch g.kind {
        case .overdue: String(localized: "Overdue")
        case .day: Words.dayName(g.date ?? "", days: g.days ?? 0)
        case .later: String(localized: "Later")
        case .none: String(localized: "No date")
        }
      return Jump(g.id, name, g.rows)
    }
    all += up.parts.compactMap { part -> Jump? in
      GroupHeading.title(part.key, list: part.listName).map { Jump(part.key.place, $0, part.rows) }
    }
    if !up.events.byDay, !up.events.days.isEmpty {
      all.append(Jump("schedule", String(localized: "Schedule")))
    }
    if up.options.doneMode == "section", !up.done.isEmpty {
      all.append(Jump("done", String(localized: "Completed"), up.done))
    }
    return all
  }

  /// A day with only events comes as a group without rows.
  private func shows(_ g: Upcoming.Group, _ up: Upcoming) -> Bool {
    !g.rows.isEmpty || up.events.under(g.date) != nil
  }

  /// The days without tasks: while one is dragged it can go there.
  @ViewBuilder private func empties(_ up: Upcoming, before group: Upcoming.Group?) -> some View {
    if drag.moves {
      ForEach(up.empties(before: group)) { heading($0.group, alone: true) }
    }
  }

  private func events(_ day: WeekEvents.Day, of g: Upcoming.Group) -> some View {
    EventRows(
      chips: day.chips, rows: day.rows, today: day.days == 0, part: g.part, last: g.rows.isEmpty)
  }

  // MARK: - The week's days

  /// The day tapped, else the one the list is at.
  private var day: String { model.shown.model.map { selected($0) } ?? Words.iso(.now) }

  private func selected(_ up: Upcoming) -> String {
    picked ?? up.groups.last { passed.contains($0.date ?? "") }?.date ?? up.today
  }

  /// The day tapped, when nothing is on it.
  private func empty(_ up: Upcoming) -> String? {
    guard bare, !drag.moves, let picked, up.options.group == "due",
      !up.groups.contains(where: { $0.date == picked && shows($0, up) })
    else { return nil }
    return picked
  }

  @ViewBuilder private func emptyHeading(_ up: Upcoming) -> some View {
    if let day = empty(up) {
      let days = Words.days(from: up.today, to: day)
      Heading(Words.dayName(day, days: days), hint: Words.dayHint(day, days: days)).id(day).pageRow()
    }
  }

  private func pick(_ day: Week.Day, _ up: Upcoming) {
    bare = false
    if day.date == up.today {
      goal = Goal(place: Jump.top)
    } else if up.groups.contains(where: { $0.date == day.date && shows($0, up) }) {
      goal = Goal(place: day.date)
    } else if day.date > up.today, up.options.group == "due" {
      // Beyond the week ahead, its tasks are under Later.
      goal = Goal(place: day.listed ? Upcoming.Group.Kind.later.rawValue : day.date)
      bare = !day.listed
    } else {
      // Nowhere on the page.
      return
    }
    picked = day.date
  }

  private func rows(
    _ tasks: [TaskRow], _ up: Upcoming, in group: AddGroup?, part: DropPart? = nil,
    showList: Bool = false
  ) -> some View {
    ForEach(tasks) {
      TaskRowView(
        task: $0, showList: showList || up.options.group != "list", lines: up.options.lines,
        // Not the finished ones.
        place: group == nil || !up.takesDrops
          ? nil : TaskPlace(part: part, row: $0.id, last: $0.id == tasks.last?.id))
    }
    .takesPlus(tasks, in: group, of: .upcoming, at: $spot)
  }

  /// `alone`: no tasks are under it. `pageRow` again: a row loses its insets under
  /// `onGeometryChange`.
  private func heading(_ g: Upcoming.Group, alone: Bool = false) -> some View {
    title(g).takesTask(.init(part: g.part, last: alone)).pageRow().id(g.id)
  }

  @ViewBuilder private func title(_ g: Upcoming.Group) -> some View {
    switch g.kind {
    case .overdue:
      Heading(
        String(localized: "Overdue"), icon: .overdue, iconColor: Tone.destructive,
        color: Tone.destructive
      )
    case .day:
      Heading(
        Words.dayName(g.date ?? "", days: g.days ?? 0),
        hint: Words.dayHint(g.date ?? "", days: g.days ?? 0)
      )
      .onGeometryChange(for: Bool.self) { [line] in
        $0.frame(in: .global).minY < line - 8
      } action: { past in
        if past { passed.insert(g.id) } else { passed.remove(g.id) }
      }
    case .later: Heading(String(localized: "Later"))
    case .none: Heading(String(localized: "No date"))
    }
  }
}
