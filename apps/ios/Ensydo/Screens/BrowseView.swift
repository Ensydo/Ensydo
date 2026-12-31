import EnsydoKit
import SwiftUI

private struct AreaAsk {
  let id: String
  let name: String
  let inside: String
  let delete: Bool
}

/// The account's sheet, or right on a page of its settings.
private struct AccountSheet: Identifiable {
  let page: SettingsPage?
  var id: String { page?.rawValue ?? "" }
}

/// Every place there is: the account, the pages and the lists in their areas.
struct BrowseView: View {
  @Environment(Session.self) private var session
  @State private var adding = Launch.newList
  @State private var addingArea = false
  /// The list or area just made: it opens once its sheet is gone, as iOS drops a page pushed under
  /// one.
  @State private var made: Browse.Place?
  @State private var addingFilter = Launch.newFilter
  /// The filter just made, which opens as a list does.
  @State private var madeFilter: String?
  @State private var arranging = false
  @State private var editing: Browse.Place?
  @State private var sharing: Browse.Place?
  /// Whether an area's lists go along: asked before it's archived or deleted.
  @State private var asked: AreaAsk?
  @State private var asking = false
  @State private var account = Launch.settings.map { AccountSheet(page: SettingsPage(rawValue: $0)) }
  @State private var tiles: ScreenModel<Tiles>
  @State private var progress: ScreenModel<ListProgress>
  @AppStorage(NotesPlace.key) private var notes = true
  @Environment(Ways.self) private var ways
  @Environment(\.dynamicTypeSize) private var textSize
  @Environment(Favourites.self) private var favourites
  @Environment(\.paper) private var paper
  private let hub: ScreenHub

  init(hub: ScreenHub) {
    self.hub = hub
    _tiles = State(initialValue: ScreenModel(.tiles, hub))
    _progress = State(initialValue: ScreenModel(.listProgress, hub))
  }

  private func openMade() {
    if let made { ways.choose(.list(made)) }
    if let filter = session.browse.shown.model?.filters.first(where: { $0.id == madeFilter }) {
      ways.choose(.filter(filter))
    }
    (made, madeFilter) = (nil, nil)
  }

  var body: some View {
    List {
      if let browse = session.browse.shown.model {
        places
        if let cells = favourites.shown { FavouritesRow(cells: cells).pageRow() }
        if let inbox = browse.inbox {
          row(inbox.name, count: inbox.count, on: ways.shows(.inbox)) {
            ListIconView(icon: inbox.icon, color: Tone.inbox, size: 20)
          } action: {
            ways.choose(tab: .inbox)
          }
          .padding(.top, 8)
          .pageRow()
        }
        ForEach(browse.smart) { smart in
          if let (at, title, icon) = Self.page(smart.view) {
            row(title, count: smart.count, on: ways.shows(at)) {
              Glyph(icon, 20).foregroundStyle(Tone.view(smart.view))
            } action: {
              ways.choose(tab: at)
            }
            .pageRow()
          }
        }
        // @feature:settings.notes-view
        if notes {
          row(String(localized: "Notes"), on: ways.shows(.notes)) {
            Glyph(.description, 20).foregroundStyle(Tone.view("notes"))
          } action: {
            ways.choose(.notes)
          }
          .modifier(FavouriteHold(value: "notes"))
          .accessibilityIdentifier("notes")
          .pageRow()
        }
        if let mine = browse.smart.first(where: { $0.view == "assigned" }) {
          row(String(localized: "Assigned to me"), count: mine.count, on: ways.shows(.assigned)) {
            Glyph(.assigned, 20).foregroundStyle(Tone.view("assigned"))
          } action: {
            ways.choose(.assigned)
          }
          .modifier(FavouriteHold(value: "assigned"))
          .accessibilityIdentifier("assigned")
          .pageRow()
        }
        if !browse.filters.isEmpty { filters(browse.filters) }
        ForEach(Array(browse.areas.enumerated()), id: \.offset) { _, area in
          let named = browse.headings || area.shared
          if named { heading(area) }
          ForEach(area.lists) { list(under: named, $0) }
        }
        row(String(localized: "New list")) {
          Glyph(.add, 20).foregroundStyle(Tone.mutedForeground)
        } action: {
          adding = true
        }
        .accessibilityIdentifier("new list")
        .padding(.top, 14)
        .pageRow()
        row(String(localized: "New area")) {
          Glyph(.area, 20).foregroundStyle(Tone.mutedForeground)
        } action: {
          addingArea = true
        }
        .accessibilityIdentifier("new area")
        .pageRow()
        // @feature:views.saved-filters
        row(String(localized: "New filter")) {
          Glyph(.filter, 20).foregroundStyle(Tone.mutedForeground)
        } action: {
          addingFilter = true
        }
        .accessibilityIdentifier("new filter")
        .pageRow()
        if browse.areas.contains(where: { !$0.lists.isEmpty }) {
          row(String(localized: "Arrange lists")) {
            Glyph(.arrange, 20).foregroundStyle(Tone.mutedForeground)
          } action: {
            arranging = true
          }
          .accessibilityIdentifier("arrange")
          .pageRow()
        }
        past(String(localized: "Activity"), .activity, .activity)
        // Once this phone kept some.
        if session.drafts.shown.model?.drafts.isEmpty == false {
          past(String(localized: "Drafts"), .drafts, .drafts)
        }
        past(String(localized: "Completed"), .completed, .completed)
        past(String(localized: "Archived lists"), .archive, .archive)
        past(String(localized: "Trash"), .trash, .trash).padding(.bottom, 24)
      }
    }
    .page()
    .animation(.snappy, value: session.browse.shown.model)
    .animation(.snappy, value: favourites.shown)
    .header(
      String(localized: "Browse"), root: true, finds: false, tools: tools, below: AnyView(search)
    ) {}
    .sheet(item: $account) { AccountView(page: $0.page).says() }
    .task { await tiles.run() }
    // @feature:lists.progress
    .task(id: pies) { if pies { await progress.run() } }
    .task(id: tiles.shown.model?.nextChangeAt) {
      guard let at = tiles.shown.model?.nextChangeAt else { return }
      try? await Task.sleep(for: .seconds(max(1, at / 1000 - Date.now.timeIntervalSince1970)))
      if !Task.isCancelled { session.tick() }
    }
    .task(id: favourites.stored) { await favourites.run(hub) }
    .sheet(isPresented: $adding, onDismiss: openMade) {
      ListForm(new: session.browse.shown.model?.freshColor) { made = $0 }.says()
    }
    .sheet(isPresented: $addingArea, onDismiss: openMade) {
      ListForm(new: nil, area: true) { made = $0 }.says()
    }
    .sheet(isPresented: $addingFilter, onDismiss: openMade) {
      FilterForm(session: session) { madeFilter = $0 }.says().tint(Tone.primaryText)
    }
    .sheet(item: $editing) { ListForm(area: $0).says() }
    .onChange(of: session.browse.shown.model?.areas.count, initial: true) {
      guard let name = Launch.areaShare, sharing == nil else { return }
      sharing = session.browse.shown.model?.areas.compactMap(\.place).first { $0.name == name }
    }
    .sheet(item: $sharing) {
      ShareSheet(list: $0.id, name: $0.name, area: true, session: session) {}.says()
        .tint(Tone.primaryText)
    }
    .sheet(isPresented: $arranging) { ArrangeSheet().says().tint(Tone.primaryText) }
    .alert(
      asked?.delete == true
        ? "Delete “\(askedName)”?" : "Archive “\(askedName)”?",
      isPresented: $asking, presenting: asked
    ) { ask in
      Button("Keep them") { put(ask, withLists: false) }
      if ask.delete {
        Button("Delete them too", role: .destructive) { put(ask, withLists: true) }
      } else {
        Button("Archive them too") { put(ask, withLists: true) }
      }
      Button("Cancel", role: .cancel) {}
    } message: { ask in
      if ask.delete {
        Text(
          "Lists inside: \(ask.inside). Delete them too, or keep them? Kept lists move to your first area."
        )
      } else {
        Text(
          "Lists inside: \(ask.inside). Archive them too, or keep them? Kept lists move to your first area."
        )
      }
    }
  }

  private var askedName: String { asked?.name ?? "" }

  /// The tab a smart view has here; one without a page on iOS yet isn't offered.
  private static func page(_ view: String) -> (MainTab, String, Icon)? {
    switch view {
    case "today": (.today, String(localized: "Today"), .calendarCheck)
    case "upcoming": (.upcoming, String(localized: "Upcoming"), .calendarRange)
    default: nil
    }
  }

  /// What's done or put away, quiet at the end.
  private func past(_ name: String, _ icon: Icon, _ place: Place) -> some View {
    row(name, quiet: true, on: ways.shows(place)) {
      Glyph(icon, 20).foregroundStyle(Tone.mutedForeground)
    } action: {
      ways.choose(place)
    }
    .accessibilityIdentifier("place \(icon)")
    .pageRow()
  }

  private var tools: some View {
    HStack(spacing: 0) {
      Button { ways.choose(.updates) } label: { Tool(.bell) }
        .accessibilityLabel("Updates")
        .accessibilityIdentifier("updates")
      Button { account = .init(page: .all) } label: { Tool(.settings) }
        .accessibilityLabel("Settings")
        .accessibilityIdentifier("open settings")
      Button { account = .init(page: nil) } label: {
        OwnFace(size: 28)
          .overlay(alignment: .topTrailing) {
            Group {
              if session.syncTrouble {
                Circle().fill(Tone.destructive).frame(width: 8, height: 8)
                  .accessibilityLabel("Not everything syncs")
              } else if !session.feedback.unread.isEmpty {
                NewReply()
              }
            }
            .offset(x: 2, y: -2)
          }
          .frame(width: 44, height: 44)
          .contentShape(.rect)
          .accessibilityElement(children: .combine)
          .accessibilityLabel(Text(verbatim: name))
          .accessibilityValue(news)
      }
      .accessibilityIdentifier("account")
    }
    .buttonStyle(.plain)
  }

  /// What the dot on the account says.
  private var news: Text {
    if session.syncTrouble { return Text("Not everything syncs") }
    return session.feedback.unread.isEmpty ? Text(verbatim: "") : Text("New reply")
  }

  /// An address without its server.
  private var name: String {
    if session.server == nil { return String(localized: "On this phone only") }
    return session.email?.split(separator: "@").first.map(String.init) ?? String(localized: "Account")
  }

  /// Routines and Calendar side by side, or below each other where large text would cut their lines.
  private var places: some View {
    let layout =
      textSize.isAccessibilitySize
      ? AnyLayout(VStackLayout(spacing: 8)) : AnyLayout(HStackLayout(spacing: 8))
    let next = tiles.shown.model?.next
    return layout {
      tile(
        String(localized: "Routines"), .routines, line: tiles.shown.model.map(Self.today) ?? " ",
        on: ways.shows(.routines)
      ) {
        // Open already, it doesn't come on screen anew.
        if ways.shows(.routines) { session.guide.went() }
        ways.choose(tab: .routines)
      }
      .accessibilityIdentifier("routines")
      // In one column it's the tab bar's.
      .guideMark(.routines, used: paper == nil)
      tile(
        String(localized: "Calendar"), .calendar, line: Self.next(tiles.shown.model),
        after: next.map { ", " + Words.time($0.time) }, on: ways.shows(.calendar)
      ) {
        if ways.shows(.calendar) { session.guide.went() }
        ways.choose(.calendar)
      }
      .accessibilityIdentifier("calendar")
      .guideMark(.calendar)
    }
    .fixedSize(horizontal: false, vertical: true)
    .padding(.horizontal, 16)
    .pageRow()
  }

  /// `line` keeps its room until the core has answered; nil: only the name. `after` is the line's
  /// end, which a long one never pushes out.
  private func tile(
    _ name: String, _ icon: Icon, line: String?, after: String? = nil, on: Bool,
    action: @escaping () -> Void
  ) -> some View {
    let glyph = Glyph(icon, 22).foregroundStyle(Tone.foreground)
    let title = Text(name).type(Typography.rowMedium).foregroundStyle(Tone.foreground)
    let says = line.map { line in
      HStack(spacing: 0) {
        Text(line)
        if let after { Text(after).fixedSize() }
      }
      .type(Typography.meta).foregroundStyle(Tone.mutedForeground).lineLimit(1)
    }
    return Button(action: action) {
      Group {
        if paper == nil {
          HStack(spacing: 10) {
            glyph
            VStack(alignment: .leading, spacing: 0) {
              title
              says
            }
            Spacer(minLength: 0)
          }
          .padding(.horizontal, 12)
        } else {
          // In the narrow column beside the pages the line has the whole tile.
          VStack(alignment: .leading, spacing: 2) {
            HStack(spacing: 8) {
              glyph
              title.lineLimit(1)
            }
            says.minimumScaleFactor(0.85)
          }
          .padding(.horizontal, 10)
        }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
      .padding(.vertical, 6)
      .frame(minHeight: 54, maxHeight: .infinity)
      .background(
        paper == nil ? Tone.chip : Tone.fillQuiet, in: .rect(cornerRadius: 20, style: .continuous))
      .marked(on, corner: 20)
      .contentShape(.rect)
    }
    .buttonStyle(.plain)
    .accessibilityAddTraits(on ? .isSelected : [])
  }

  /// The next event's name, or that nothing more comes; without a calendar nothing.
  private static func next(_ tiles: Tiles?) -> String? {
    guard let tiles else { return " " }
    if let next = tiles.next {
      return next.title.isEmpty ? String(localized: "Untitled") : next.title
    }
    return tiles.calendars ? String(localized: "Nothing more today") : nil
  }

  private static func today(_ tiles: Tiles) -> String {
    if tiles.routines == 0 { return String(localized: "Start your first") }
    if tiles.due == 0 { return String(localized: "Nothing due today") }
    if tiles.done >= tiles.due { return String(localized: "All done today") }
    return String(localized: "\(tiles.done) of \(tiles.due) today")
  }

  /// Looks like a field and opens the page that has it.
  private var search: some View {
    Button { ways.choose(.search) } label: {
      HStack(spacing: 8) {
        Glyph(.search, 18)
        Text("Search").type(Typography.row)
        Spacer(minLength: 0)
      }
      .foregroundStyle(Tone.mutedForeground)
      .padding(.horizontal, 12)
      .frame(minHeight: 44)
      .background(Tone.fillQuiet, in: .capsule)
      .contentShape(.rect)
    }
    .buttonStyle(.plain)
    .accessibilityIdentifier("search")
    .padding(.horizontal, 16)
    .padding(.top, 8)
    .padding(.bottom, 6)
  }

  /// The saved filters, a page each.
  @ViewBuilder private func filters(_ all: [Browse.Filter]) -> some View {
    Text("Filters").type(Typography.label).foregroundStyle(Tone.mutedForeground)
      .frame(maxWidth: .infinity, alignment: .leading)
      .accessibilityAddTraits(.isHeader)
      .padding(.horizontal, 22).padding(.top, 14).padding(.bottom, 4)
      .pageRow()
    ForEach(all) { filter in
      row(Self.named(filter.name), on: ways.shows(.filter(filter))) {
        ListIconView(icon: filter.icon, color: Tone.mutedForeground, size: 20)
      } action: {
        ways.choose(.filter(filter))
      }
      .modifier(FavouriteHold(value: "filter:\(filter.id)"))
      .accessibilityIdentifier("filter \(filter.name)")
      .pageRow()
    }
  }

  private static func named(_ name: String) -> String {
    name.isEmpty ? String(localized: "Untitled") : name
  }

  @ViewBuilder private func heading(_ area: Browse.Area) -> some View {
    let name = HStack(spacing: 12) {
      if area.legacy, let place = area.place {
        ListIconView(icon: place.icon, color: Tone.list(place.color), size: 18)
      } else {
        AreaMark(icon: area.icon, color: area.color)
      }
      Text(
        area.name.map(Self.named)
          ?? String(localized: area.shared ? "Shared with you" : "Personal")
      )
      .type(Typography.rowSemibold).foregroundStyle(Tone.foreground).lineLimit(1)
      if area.id != nil {
        Glyph(.chevronRight, 14).foregroundStyle(Tone.subtleForeground).accessibilityHidden(true)
      }
      Spacer(minLength: 0)
    }
    .frame(minHeight: 44)
    .contentShape(.rect)
    .accessibilityElement(children: .combine)
    .accessibilityAddTraits(.isHeader)
    HStack(spacing: 0) {
      if let place = area.place {
        Button { ways.choose(.list(place)) } label: { name }
          .buttonStyle(.plain)
          .accessibilityIdentifier("area \(place.name)")
        HeldMenu { items(area, place) } label: {
          Glyph(.more, 16).foregroundStyle(Tone.subtleForeground)
            .frame(width: 44, height: 44).contentShape(.rect)
        }
        .buttonStyle(.plain)
        .padding(.trailing, -14)
        .accessibilityLabel("Area menu")
        .accessibilityIdentifier("area menu \(place.name)")
      } else {
        name
      }
    }
    .padding(.top, 10)
    .padding(.horizontal, 22)
    .pageRow()
  }

  @ViewBuilder private func items(_ area: Browse.Area, _ place: Browse.Place) -> some View {
    Button { editing = place } label: { Label { Text(area.legacy ? "Edit list" : "Edit area") } icon: { Icon.edit.image() } }
    // Without an account there's nobody to share it with.
    // @feature:share.area
    if session.server != nil {
      Button { sharing = place } label: { Label { Text("Share") } icon: { Icon.share.image() } }
        .accessibilityIdentifier("share area")
    }
    FavouriteButton(value: place.id)
    if let at = area.movable {
      if at.at > 0 {
        Button("Move up", systemImage: "arrow.up") { session.moveArea(place.id, to: at.at - 1) }
      }
      if !at.last {
        Button("Move down", systemImage: "arrow.down") { session.moveArea(place.id, to: at.at + 1) }
      }
    }
    if area.mine == true {
      Button { put(area, place, delete: false) } label: {
        Label { Text("Archive") } icon: { Icon.archive.image() }
      }
      Button(role: .destructive) { put(area, place, delete: true) } label: {
        Label { Text("Delete") } icon: { Icon.trash.image() }
      }
    }
  }

  /// At once when it's empty; its lists go along only when the user says so.
  private func put(_ area: Browse.Area, _ place: Browse.Place, delete: Bool) {
    let inside = (area.inside ?? []).map(Self.named)
    let ask = AreaAsk(
      id: place.id, name: Self.named(place.name), inside: inside.joined(separator: ", "),
      delete: delete)
    if inside.isEmpty { return put(ask, withLists: false) }
    asked = ask
    asking = true
  }

  private func put(_ ask: AreaAsk, withLists: Bool) {
    if ask.delete {
      session.trashList(ask.id, withLists: withLists)
    } else {
      session.archiveList(ask.id, withLists: withLists)
    }
  }

  private func list(under area: Bool, _ place: Browse.Place) -> some View {
    row(
      place.name, count: place.count, indent: area ? 32 : 0,
      pie: pies ? progress.shown.model?.lists[place.id] : nil, ink: Tone.list(place.color),
      on: ways.shows(.list(place))
    ) {
      ListIconView(icon: place.icon, color: Tone.list(place.color), size: 20)
    } action: {
      ways.choose(.list(place))
    }
    .modifier(FavouriteHold(value: place.id))
    .accessibilityIdentifier("list \(place.name)")
    .pageRow()
  }

  /// Counts can be switched off in Settings.
  private var counts: Bool { session.settings.shown.model?.prefs.showCounts ?? true }
  /// How far the lists are, off until switched on there.
  private var pies: Bool { session.settings.shown.model?.prefs.showProgress ?? false }

  private func row(
    _ name: String, count: Browse.Count? = nil, indent: CGFloat = 0, quiet: Bool = false,
    pie: Int? = nil, ink: Color = Tone.mutedForeground, on: Bool = false,
    @ViewBuilder mark: () -> some View, action: @escaping () -> Void
  ) -> some View {
    let mark = mark()
    return Button(action: action) {
      HStack(spacing: 12) {
        mark
        Text(name).type(Typography.row)
          .foregroundStyle(quiet ? Tone.mutedForeground : Tone.foreground).lineLimit(1)
        Spacer(minLength: 0)
        if counts, let count, count.late > 0 {
          Text("\(count.late)").type(Typography.countLate).foregroundStyle(Tone.destructive)
            .accessibilityLabel("\(count.late) overdue")
        }
        if counts, let count, count.today > 0 {
          Text("\(count.today)").type(Typography.count).foregroundStyle(Tone.mutedForeground)
            .accessibilityLabel("\(count.today) today")
        }
        if let pie { ListPie(percent: pie, ink: ink) }
      }
      .padding(.leading, 12 + indent)
      .padding(.trailing, 12)
      .frame(minHeight: 44)
      .contentShape(.rect)
    }
    .buttonStyle(PlaceStyle(on: on))
    .accessibilityAddTraits(on ? .isSelected : [])
    .padding(.horizontal, 10)
  }

  /// Lit while it's pressed.
  /// A thin ring that fills as a wedge from the top.
  private struct ListPie: View {
    let percent: Int
    let ink: Color
    @ScaledMetric(relativeTo: .body) private var side = 14.0

    var body: some View {
      Canvas { context, size in
        let unit = size.width / 14
        let middle = CGPoint(x: size.width / 2, y: size.height / 2)
        context.stroke(
          Path(ellipseIn: CGRect(origin: .zero, size: size).insetBy(dx: 0.75 * unit, dy: 0.75 * unit)),
          with: .color(ink.opacity(0.55)), lineWidth: 1.25 * unit)
        guard percent > 0 else { return }
        var wedge = Path()
        wedge.move(to: middle)
        wedge.addArc(
          center: middle, radius: 3.75 * unit, startAngle: .degrees(-90),
          endAngle: .degrees(-90 + 3.6 * Double(percent)), clockwise: false)
        context.fill(wedge, with: .color(ink))
      }
      .frame(width: side, height: side)
      .accessibilityElement()
      .accessibilityLabel("\(percent)% done")
    }
  }

  private struct PlaceStyle: ButtonStyle {
    /// It shows beside Browse.
    let on: Bool
    func makeBody(configuration: Configuration) -> some View {
      configuration.label.marked(configuration.isPressed || on, corner: Corner.item)
    }
  }
}

extension View {
  /// What shows beside Browse: the same grey over whatever it stands on, a row or a tile.
  fileprivate func marked(_ on: Bool, corner: CGFloat) -> some View {
    background(on ? Tone.fillQuiet : .clear, in: .rect(cornerRadius: corner, style: .continuous))
  }
}
