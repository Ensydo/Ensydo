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
  /// The name of a category just made: its heading comes into sight once it's on the page.
  @State private var added: String?
  @State private var pan = DaysPan()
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
    ScrollViewReader { reader in
      list.onChange(of: categories) { old, now in
        guard let added, let new = now.last(where: { $0.name == added && !old.contains($0) })
        else { return }
        self.added = nil
        Task {
          // Once it's laid out.
          try? await Task.sleep(for: .milliseconds(300))
          withAnimation(.snappy) { reader.scrollTo(Self.place(new.id)) }
        }
      }
    }
    .unsaved(naming)
    .alert("New category", isPresented: $naming) {
      TextField("Category name", text: $category)
      Button("Add") {
        let name = category.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty else { return }
        added = name
        // Were only some categories shown, it wouldn't be there.
        switches.wrappedValue.showCategories()
        session.change(.add(name))
      }
      Button("Cancel", role: .cancel) {}
    }
  }

  /// Where a category's heading is, whatever it's called.
  private static func place(_ category: String) -> String { "category \(category)" }

  /// The categories on the page.
  private struct Named: Hashable {
    let id: String
    let name: String
    init(_ group: RoutinesPage.Group) {
      (id, name) = (group.id, group.kind.name ?? "")
    }
  }
  private var categories: [Named] {
    model.page?.groups.filter { $0.kind.type == "category" }.map(Named.init) ?? []
  }

  private var list: some View {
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
          ForEach(page.groups) { group in
            if page.headed { heading(group) }
            routines(group, page)
          }
        }
        if !page.archived.isEmpty { archived(page.archived) }
      } else {
        PageLoading()
      }
    }
    .page()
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
      PlusButton("New routine", drags: true) { adding = true } menu: {
        // The one used most is nearest the thumb.
        if files {
          newCategory
          newRoutine
        }
      }
      .accessibilityIdentifier("add routine")
    }
    .sensoryFeedback(.impact(weight: .light), trigger: adding) { _, now in now }
    .sheet(isPresented: $adding) {
      RoutineEditorSheet(session: session).says().tint(Tone.primaryText)
    }
    .sheet(isPresented: $choosing) {
      RoutineLayersSheet(layers: model.page?.layers, switches: switches)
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

  /// A new category would be seen: there are routines on the page.
  private var files: Bool {
    model.page?.groups.contains { !$0.routines.isEmpty } ?? false
  }

  private var tools: some View {
    HStack(spacing: 0) {
      if files {
        HeldMenu {
          newRoutine
          newCategory
        } label: {
          Tool(.add)
        }
        .menuOrder(.fixed)
        .buttonStyle(.plain)
        .accessibilityLabel("Add")
        .accessibilityIdentifier("add menu")
      } else {
        Button { adding = true } label: { Tool(.add) }
          .buttonStyle(.plain)
          .accessibilityLabel("New routine")
          .accessibilityIdentifier("add menu")
      }
      Button { choosing = true } label: { Tool(.view) }
        .buttonStyle(.plain)
        .accessibilityLabel("Show on the page")
        .accessibilityIdentifier("routine layers")
    }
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
  private var newCategory: some View {
    Button {
      category = ""
      naming = true
    } label: {
      Label { Text("New category") } icon: { Icon.section.image() }
    }
    .accessibilityIdentifier("new category")
  }

  private var newRoutine: some View {
    Button { adding = true } label: {
      Label { Text("New routine") } icon: { Icon.routines.image() }
    }
  }

  @ViewBuilder private func heading(_ group: RoutinesPage.Group) -> some View {
    let name =
      switch group.kind.type {
      case "shared": String(localized: "Shared with me")
      case "mine": String(localized: "Only me")
      case "people": String(localized: "Shared with people")
      case "none": String(localized: "No category")
      default: Words.name(group.kind.name ?? "")
      }
    if group.kind.type == "category", let id = group.kind.id {
      let heading = Heading(title: name, hint: "\(group.routines.count)", mark: { EmptyView() }) {
        CategoryMenu(id: id, kind: group.kind)
      }
      // A rename keeps its heading, and what's typed in its menu's alert.
      let place = Self.place(group.id)
      if group.routines.isEmpty {
        heading.takesPlus { open.add(at: .into(category: id)) }.id(place)
      } else {
        heading.id(place)
      }
    } else {
      Heading(name, hint: "\(group.routines.count)")
    }
  }

  // @feature:tasks.add-drag-plus
  @ViewBuilder private func routines(_ group: RoutinesPage.Group, _ page: RoutinesPage) -> some View {
    let ids = group.routines.map(\.id)
    let category = ["none": "", "category": group.kind.id ?? ""][group.kind.type]
    // A new one is shared with nobody yet, so none goes among those that are.
    let shared = ["shared", "people"].contains(group.kind.type)
    switch page.view {
    case .table:
      let days = fit(page.days.count)
      ForEach(group.routines) { card in
        RoutineLine(card: card, days: days, pan: pan) { open.open(card.id) }
      }
      .takesPlus(ids, category: category, off: shared) { open.add(at: $0) }
    case .compact:
      ForEach(group.routines) { card in
        RoutineBrief(card: card, today: page.today) { open.open(card.id) }
      }
      .takesPlus(ids, category: category, off: shared) { open.add(at: $0) }
    case .week, .month, .year:
      let columns = CardColumns(page.view, width: width, scale: scale)
      let rows = stride(from: 0, to: group.routines.count, by: columns.count).map {
        Array(group.routines[$0..<min($0 + columns.count, group.routines.count)])
      }
      if columns.count == 1 {
        ForEach(group.routines) { card in
          RoutineCardView(card: card, page: page, dense: columns.dense) { open.open(card.id) }
            .padding(.horizontal, 8)
            .padding(.vertical, 4)
            .pageRow()
        }
        .takesPlus(ids, category: category, off: shared) { open.add(at: $0) }
      } else {
        ForEach(rows, id: \.first?.id) { row in
          let cards = HStack(alignment: .top, spacing: 8) {
            ForEach(row) { card in
              RoutineCardView(card: card, page: page, dense: columns.dense) { open.open(card.id) }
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
          .pageRow()
        }
      }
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
      in: .rect(cornerRadius: Corner.row, style: .continuous))
    .padding(.horizontal, 8)
    .padding(.vertical, 1)
    .pageRow()
  }
}
