import EnsydoKit
import SwiftUI

/// All routines: a card each with its days, a table of the last ones, or a line each.
struct RoutinesView: View {
  @State private var model: RoutinesModel
  /// The one the page has shown.
  @State private var drawn: RoutinesPage.Look?
  @AppStorage("routines-view", store: Launch.looks) private var look = Launch.routinesView
  @AppStorage("routines-switches", store: Launch.looks) private var kept = Data()
  @State private var choosing = Launch.layers
  @State private var width: CGFloat = 0
  @State private var archive = false
  @State private var naming = false
  @State private var category = ""
  @State private var pan = DaysPan()
  @State private var filing = RoutineFiling()
  /// The page with a routine where it was let go, until the core has it.
  @State private var dropped: [RoutinesPage.Line]?
  @State private var adding = Launch.newRoutine
  @Environment(Session.self) private var session
  @Environment(OpenRoutine.self) private var open
  @ScaledMetric(relativeTo: .body) private var scale = 1.0

  private static let nameRoom: CGFloat = 176

  init(hub: ScreenHub) { _model = State(initialValue: RoutinesModel(hub)) }

  /// How many days stand beside the names.
  private func fit(_ days: Int) -> Int {
    min(days, 14, max(5, Int((width - Self.nameRoom) / DaysPan.column)))
  }

  var body: some View {
    List {
      if let page = model.page {
        if page.allHidden {
          EmptyPage(title: "All routines are hidden")
        } else if page.groups.allSatisfy(\.routines.isEmpty) {
          EmptyPage(
            title: "No routines yet",
            text:
              "Routines are things you want to do regularly: you check them off here or in Today, and see your streaks."
          )
        } else if width > 0 {
          if page.view == .table {
            header(page.days).onChange(of: page.days.count - fit(page.days.count), initial: true) {
              pan.reach($1)
            }
          }
          let columns = CardColumns(page.view, width: width, scale: scale)
          if !page.view.isCards || columns.count == 1 {
            run(page, dense: columns.dense)
          } else {
            ForEach(page.groups) { group in
              if page.headed, shows(group) { headingAbove(group).takesRoutine(group.key) }
              cards(group, page, columns)
            }
            addCategory
          }
        }
        if !page.archived.isEmpty { archived(page.archived) }
      } else {
        PageLoading()
      }
    }
    .page()
    .environment(filing)
    .onChange(of: model.page, initial: true) {
      filing.page = $1
      dropped = nil
    }
    // One that stays, that the core left as it was, or couldn't write.
    .task(id: dropped) {
      guard dropped != nil else { return }
      await model.written()
      if !Task.isCancelled { withAnimation(.snappy) { dropped = nil } }
    }
    .sensoryFeedback(.selection, trigger: filing.over?.group) { $1 != nil }
    .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
    // Another view is there at once; what changes in one moves.
    .animation(drawn == model.page?.view ? .snappy : nil, value: model.page)
    .onChange(of: model.page?.view) { drawn = $1 }
    .header(
      String(localized: "Routines"), about: about, root: true, tools: tools,
      below: AnyView(
        ViewTabs(
          choices: RoutinesPage.Look.allCases.map { ($0, Words.look($0)) },
          chosen: $look))
    ) { Glyph(.routines, 30).foregroundStyle(Tone.mutedForeground) }
    .safeAreaInset(edge: .bottom, alignment: .trailing) {
      PlusButton("New routine", drags: true) { adding = true } menu: { EmptyView() }
        .accessibilityIdentifier("add routine")
    }
    .sensoryFeedback(.impact(weight: .light), trigger: adding) { _, now in now }
    .sheet(isPresented: $adding) {
      RoutineEditorSheet(session: session).says().tint(Tone.primaryText)
    }
    .sheet(isPresented: $choosing) {
      RoutineLayersSheet(layers: model.page?.layers, switches: switches).escapes()
    }
    .task(id: asked) { [asked] in await model.run(asked.look, asked.switches) }
  }

  private struct Asked: Hashable {
    let look: RoutinesPage.Look
    var switches: RoutineSwitches
  }
  private var asked: Asked {
    var asked = Asked(look: look, switches: .init(stored: kept))
    // The sheet's own.
    asked.switches.folded = []
    return asked
  }

  // @feature:habits.sidebar
  private var switches: Binding<RoutineSwitches> {
    .init(get: { .init(stored: kept) }, set: { kept = $0.stored })
  }

  private var about: String {
    guard let page = model.page, page.shownCount < page.totalCount else {
      return String(localized: "All your routines in one view")
    }
    let all = String(localized: "\(page.totalCount) routines")
    return String(localized: "\(page.shownCount) of \(all)")
  }

  private var tools: some View {
    Button { choosing = true } label: { Tool(.view) }
      .buttonStyle(.plain)
      .accessibilityLabel("Show on the page")
      .accessibilityIdentifier("routine layers")
  }

  private func header(_ days: [RoutinesPage.Day]) -> some View {
    HStack(spacing: 0) {
      Spacer(minLength: 0)
      DaysWindow(pan: pan, days: days.count, shown: fit(days.count)) { back, _ in
        let day = days[days.count - 1 - back]
        VStack(spacing: 0) {
          Text(Words.weekdayLetter(day.weekday)).type(Typography.micro)
          Text(verbatim: "\(day.day)").type(Typography.micro)
            .fontWeight(day.today ? .bold : .regular)
            .foregroundStyle(day.today ? Tone.foreground : Tone.mutedForeground)
        }
      }
    }
    .foregroundStyle(Tone.mutedForeground)
    .padding(.horizontal, 14)
    .accessibilityHidden(true)
    .pageRow()
  }

  // @feature:habits.categories
  private var addCategory: some View {
    Button {
      category = ""
      naming = true
    } label: {
      HStack(spacing: 8) {
        Glyph(.add, 18)
        Text("Add category").type(Typography.row)
        Spacer(minLength: 0)
      }
      .foregroundStyle(Tone.mutedForeground)
      .frame(minHeight: 44)
      .contentShape(.rect)
    }
    .buttonStyle(.plain)
    .padding(.horizontal, 16)
    .padding(.top, 12)
    .pageRow()
    .accessibilityIdentifier("add category")
    .unsaved(naming)
    .alert("New category", isPresented: $naming) {
      TextField("Category name", text: $category)
      Button("Add") {
        let name = category.trimmingCharacters(in: .whitespacesAndNewlines)
        if !name.isEmpty { session.change(.add(name)) }
      }
      Button("Cancel", role: .cancel) {}
    }
  }

  /// A category always, the others with something in them, or while what's held can go there.
  private func shows(_ group: RoutinesPage.Group) -> Bool {
    group.kind.type == "category" || !group.routines.isEmpty
      || (group.kind.type != "none" && filing.takes(group.key))
  }

  /// One run of headings and routines, a row each: the List itself drags one from group to group,
  /// and opens a gap for the plus.
  // @feature:tasks.add-drag-plus
  private func run(_ page: RoutinesPage, dense: Bool) -> some View {
    let lines = dropped ?? page.lines + [.end]
    return ForEach(lines) { one in
      if one == .end {
        addCategory
      } else if let card = one.card {
        routine(card, page, dense: dense)
      } else {
        heading(one.kind, count: one.count)
      }
    }
    // All of them: a List lets nothing go at the place of a row that can't be moved itself.
    .onMove { from, to in
      guard let from = from.first else { return }
      let (filed, after) = page.letGo(from, before: to, of: lines)
      dropped = after
      if let (card, way) = filed { session.file(routine: card.id, in: way.category) }
    }
    .dropDestination(for: String.self) { items, to in
      guard items.first == AddedFrom.plus else { return }
      open.add(at: page.adding(before: to, of: lines.filter { $0 != .end }))
    }
  }

  @ViewBuilder private func routine(_ card: RoutineCard, _ page: RoutinesPage, dense: Bool) -> some View {
    switch page.view {
    case .table:
      RoutineLine(card: card, days: fit(page.days.count), pan: pan) { open.open(card.id) }
    case .compact:
      RoutineBrief(card: card, today: page.today) { open.open(card.id) }
    case .week, .month, .year:
      RoutineCardView(card: card, page: page, dense: dense) { open.open(card.id) }
        .padding(.horizontal, 8)
        .padding(.vertical, 4)
        .pageRow()
    }
  }

  /// Over cards side by side; an empty category's takes the plus itself.
  @ViewBuilder private func headingAbove(_ group: RoutinesPage.Group) -> some View {
    let heading = heading(group.kind, count: group.routines.count)
    if group.kind.type == "category", let id = group.kind.id, group.routines.isEmpty {
      heading.takesPlus { open.add(at: .into(category: id)) }
    } else {
      heading
    }
  }

  @ViewBuilder private func heading(_ kind: RoutinesPage.Group.Kind, count: Int) -> some View {
    let name =
      switch kind.type {
      case "shared": String(localized: "Shared with me")
      case "mine": String(localized: "Only me")
      case "people": String(localized: "Shared with people")
      case "none": String(localized: "No category")
      default: Words.name(kind.name ?? "")
      }
    if kind.type == "category", let id = kind.id {
      Heading(title: name, hint: "\(count)", mark: { EmptyView() }) {
        CategoryMenu(id: id, kind: kind)
      }
    } else {
      Heading(name, hint: "\(count)")
    }
  }

  /// Cards side by side, which a List can't drag one of: `RoutineFiling` does.
  private func cards(
    _ group: RoutinesPage.Group, _ page: RoutinesPage, _ columns: CardColumns
  ) -> some View {
    let category = ["none": "", "category": group.kind.id ?? ""][group.kind.type]
    // A new one is shared with nobody yet, so none goes among those that are.
    let shared = ["shared", "people"].contains(group.kind.type)
    let rows = stride(from: 0, to: group.routines.count, by: columns.count).map {
      Array(group.routines[$0..<min($0 + columns.count, group.routines.count)])
    }
    return ForEach(rows, id: \.first?.id) { row in
      let cards = HStack(alignment: .top, spacing: 8) {
        ForEach(row) { card in
          RoutineCardView(card: card, page: page, dense: columns.dense, beside: true) {
            open.open(card.id)
          }
        }
        ForEach(row.count..<columns.count, id: \.self) { _ in
          Color.clear.frame(maxWidth: .infinity, maxHeight: 1)
        }
      }
      Group {
        if shared {
          cards
        } else {
          cards.takesPlus(
            between: row.count, pitch: (width - 8) / CGFloat(columns.count), gap: 8
          ) { at in
            open.add(at: .init(before: at, of: row.map(\.id), category: category))
          }
        }
      }
      .padding(.horizontal, 8)
      .padding(.vertical, 4)
      .takesRoutine(group.key, row: row.first?.id, last: row.last?.id == group.routines.last?.id)
      .pageRow()
    }
  }

  @ViewBuilder private func archived(_ all: [RoutinesPage.Archived]) -> some View {
    Button { withAnimation(.snappy) { archive.toggle() } } label: {
      HStack(spacing: 6) {
        Text("Archived").type(Typography.listSection)
        Text(verbatim: "\(all.count)").type(Typography.xs)
        Glyph(.chevronDown, 14).rotationEffect(.degrees(archive ? 0 : -90))
        Spacer(minLength: 0)
      }
      .foregroundStyle(Tone.mutedForeground)
      .frame(minHeight: 44)
      .contentShape(.rect)
    }
    .buttonStyle(.plain)
    .accessibilityValue(archive ? "Expanded" : "Collapsed")
    .padding(.horizontal, 16)
    .padding(.top, 28)
    .pageRow()
    if archive {
      ForEach(all) { one in
        HStack(spacing: 10) {
          ListIconView(icon: .init(stored: one.icon), color: RoutineInk(one.color).icon, size: 18)
          Text(Words.name(one.name)).type(Typography.body).foregroundStyle(Tone.mutedForeground)
            .lineLimit(1)
            .frame(maxWidth: .infinity, alignment: .leading)
            .contentShape(.rect)
            .onTapGesture { open.open(one.id) }
            .accessibilityAddTraits(.isButton)
          Button { session.archiveRoutine(one.id, false) } label: {
            Glyph(.unarchive, 18).foregroundStyle(Tone.mutedForeground)
              .frame(width: 44, height: 44).contentShape(.rect)
          }
          .buttonStyle(.plain)
          .accessibilityLabel("Take out of the archive")
        }
        .padding(.leading, 16)
        .padding(.trailing, 4)
        .pageRow()
      }
    }
  }
}

/// What can be done with a category, at the end of its heading.
private struct CategoryMenu: View {
  let id: String
  let kind: RoutinesPage.Group.Kind
  @Environment(Session.self) private var session
  @State private var renaming = false
  @State private var name = ""

  var body: some View {
    HeldMenu {
      Button {
        name = kind.name ?? ""
        renaming = true
      } label: {
        Label { Text("Rename") } icon: { Icon.edit.image() }
      }
      if kind.up == true {
        Button("Move up", systemImage: "arrow.up") { session.change(.move(id, up: true)) }
      }
      if kind.down == true {
        Button("Move down", systemImage: "arrow.down") { session.change(.move(id, up: false)) }
      }
      Button(role: .destructive) { session.change(.delete(id)) } label: {
        Label { Text("Delete category") } icon: { Icon.trash.image() }
      }
    } label: {
      Glyph(.more, 16).foregroundStyle(Tone.subtleForeground)
        .frame(width: 44, height: 40).contentShape(.rect)
    }
    .buttonStyle(.plain)
    .padding(.trailing, -14)
    .accessibilityLabel("Category menu")
    .accessibilityIdentifier("category \(kind.name ?? "")")
    .unsaved(renaming)
    .alert("Rename category", isPresented: $renaming) {
      TextField("Category name", text: $name)
      Button("Save") { session.change(.rename(id, to: name)) }
      Button("Cancel", role: .cancel) {}
    }
  }
}

/// A routine and its last days on a wash of its colour.
// @feature:habits.table-swipe-days
private struct RoutineLine: View {
  @Environment(Session.self) private var session
  @Environment(\.colorScheme) private var scheme
  let card: RoutineCard
  /// How many fit.
  let days: Int
  let pan: DaysPan
  let show: () -> Void

  var body: some View {
    let ink = RoutineInk(card.color)
    let name = Words.name(card.name)
    HStack(spacing: 0) {
      HStack(spacing: 8) {
        ListIconView(icon: .init(stored: card.icon), color: ink.icon, size: 18)
        Text(name).type(Typography.body).foregroundStyle(Tone.foreground).lineLimit(1)
        Streak(card: card)
      }
      .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
      .contentShape(.rect)
      .onTapGesture(perform: show)
      .accessibilityElement(children: .combine)
      .accessibilityAddTraits(.isButton)
      .accessibilityActions {
        if pan.canEarlier {
          Button("Earlier days") { pan.by(DaysPan.column * CGFloat(days)) }
        }
        if pan.canLater { Button("Later days") { pan.by(-DaysPan.column * CGFloat(days)) } }
      }
      .accessibilityIdentifier("open \(card.name)")
      .files(card)
      // Over the days that wait beside the window.
      .zIndex(1)
      let recent = card.recent ?? []
      DaysWindow(pan: pan, days: recent.count, shown: min(days, recent.count)) { back, inView in
        let day = recent[recent.count - 1 - back]
        Button {
          if card.takesPart { session.tap(routine: card.id, on: day.date, .tableDay) }
        } label: {
          DayMark(
            state: day.state, pie: day.pie, today: back == 0, tick: card.kind != .avoid, ink: ink
          ) {}
          .frame(width: 28, height: 28)
          .frame(width: DaysPan.column, height: 44)
          .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .allowsHitTesting(card.takesPart)
        .accessibilityRemoveTraits(card.takesPart ? [] : .isButton)
        .sensoryFeedback(.selection, trigger: day.state)
        .accessibilityLabel(
          "\(name), \(Words.routineDay(day.date, days: -back, thisYear: true)): \(Words.routineState(day.state))")
        .accessibilityIdentifier("\(card.name) \(day.date)")
        .accessibilityHidden(!inView)
      }
    }
    .padding(.leading, 8)
    .padding(.trailing, 4)
    .background(
      scheme == .dark ? .clear : ink.mark.opacity(0.05),
      in: .rect(cornerRadius: Corner.row, style: .continuous)
    )
    .padding(.horizontal, 8)
    .padding(.vertical, 1)
    .pageRow()
  }
}
