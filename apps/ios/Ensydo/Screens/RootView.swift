import EnsydoKit
import SwiftUI

struct RootView: View {
  @Environment(Session.self) private var session
  @Environment(\.scenePhase) private var scenePhase
  @AppStorage(Theme.key) private var theme = Theme.system
  @AppStorage(Density.key) private var density = Density.normal

  var body: some View {
    Group {
      switch session.phase {
      // The page's colour, not a spinner: it takes a moment, not a wait.
      case .opening: Tone.background.ignoresSafeArea()
      // The pages go before the core does, so that what's typed in them is written.
      case .open where session.locking: Tone.background.ignoresSafeArea()
      case .welcome: StartView()
      case .open:
        // Before anything else: it's shown this once.
        if let key = session.newRecoveryKey ?? Launch.sampleKey {
          NewRecoveryKeyPage(key: key)
        } else if let tasks = session.localTasks ?? Launch.sampleTasks {
          LocalTasksPage(tasks: tasks)
        } else {
          Tabs()
        }
      case .failed(let why):
        ContentUnavailableView {
          Label("Ensydo couldn’t open your tasks", systemImage: "lock.trianglebadge.exclamationmark")
        } description: {
          if why == Session.noKey {
            Text(
              "The key to them stayed on the phone they were made on. With an account you can log in again and get them back."
            )
          } else {
            Text("They’re still on this phone. (\(why))")
          }
        } actions: {
          if why == Session.noKey { Button("Start anew") { session.startOver() } }
        }
      }
    }
    .tint(Tone.primaryText)
    .environment(\.locale, Formats.shared.locale)
    .environment(\.density, density)
    .onChange(of: pages, initial: true) { _, pages in
      if let pages { Pages.shared.follow(light: pages[0], dark: pages[1]) }
    }
    .onChange(of: session.settings.shown.model?.timeFormat, initial: true) { _, format in
      Formats.shared.time = format ?? "auto"
    }
    .onChange(of: session.settings.shown.model?.dateFormat, initial: true) { _, format in
      Formats.shared.date = format ?? "auto"
    }
    .onChange(of: session.phase, initial: true) {
      if session.phase == .welcome { LastView.forget(in: Launch.looks) }
    }
    .onChange(of: theme, initial: true) { theme.apply() }
    // At a cold start there may be no window yet when the theme is read.
    .onChange(of: scenePhase) { if scenePhase == .active { theme.apply() } }
  }

  /// The page's colour in light and in dark, once the settings are read.
  private var pages: [String]? {
    session.settings.shown.model.map { [$0.prefs.lightBackground, $0.prefs.darkBackground] }
  }
}

extension MainTab {
  /// Where a launch argument has the app open; else where it was (`LastView`).
  fileprivate static var asked: MainTab? {
    // Its sheet is Browse's.
    if Launch.settings != nil { return .browse }
    return switch Launch.tab {
    case "lists": .browse
    case "upcoming": .upcoming
    case "inbox": .inbox
    case "routines": .routines
    default: Launch.tab == nil && Launch.list == nil && Launch.tag == nil ? nil : .today
    }
  }
}

/// A page opened on a tab's own.
enum Place: Hashable {
  case list(Browse.Place), assigned, tag(String), filter(Browse.Filter)
  /// What a tab opens while it has one, for when it has none.
  case home(MainTab)
  case anytime, someday, notes, search, calendar, updates, reminders, activity, completed
  case archive, trash, drafts
  /// The places with their stars, or what else that favourite can open.
  case favourites, favourite(Choice)
}

/// Which tab is open, and the pages on each.
@Observable
final class Ways {
  var tab: MainTab {
    didSet {
      if tab != oldValue { see(tab) }
      keep()
    }
  }
  /// What the tabs before Browse open.
  let places: BarPlaces
  var pages: [MainTab: [Place]] = [:] { didSet { keep() } }
  /// The list, area or filter that was open last, until the lists are read.
  @ObservationIgnored private var returning: LastView?
  var start: Start?
  /// The plan's notice led to its page: the trial counts as started from there.
  var toTrial = false
  /// Help's "Try it": pointed at until it's tried.
  var tip: HelpTip?
  /// It came by itself, not by "Try it".
  var tipCame = false
  /// The draft to scroll to, once its page is open.
  var draft: String?
  /// The task whose card opens, over the Inbox.
  var task: String?
  /// How tall a page's own bar over the tabs is: what's said stands above it.
  var bar: CGFloat = 0

  /// Told what's opened, for Search to offer it again.
  @ObservationIgnored var recents: Recents? {
    didSet {
      for place in early { recents?.opened(place) }
      early = []
    }
  }
  /// What was opened before it was there.
  @ObservationIgnored private var early: [LastView] = []

  init() {
    let places = BarPlaces(kept: Launch.looks)
    self.places = places
    let last = MainTab.asked == nil ? LastView.kept(in: Launch.looks) : nil
    let first = MainTab.asked ?? last.map { MainTab($0) } ?? .today
    if places.has(first) {
      tab = first
    } else {
      tab = .browse
      let page = last.map { Self.page($0) } ?? .home(first)
      if let page { pages[.browse] = [page] } else { returning = last }
    }
    see(first)
  }

  /// The page `last` has over Browse; nil: a list's or a filter's, whose name and icon the core
  /// has to say first.
  private static func page(_ last: LastView) -> Place? {
    switch last {
    case .inbox: .home(.inbox)
    case .list, .filter: nil
    case .page(let page):
      switch page {
      case .today: .home(.today)
      case .upcoming: .home(.upcoming)
      case .routines: .home(.routines)
      case .anytime: .anytime
      case .someday: .someday
      case .assigned: .assigned
      case .notes: .notes
      case .calendar: .calendar
      case .reminders: .reminders
      case .updates: .updates
      case .activity: .activity
      case .completed: .completed
      case .drafts: .drafts
      case .archive: .archive
      case .trash: .trash
      }
    }
  }

  /// Back to the list, area or filter, now that `browse` has them. Not over what was opened
  /// meanwhile. One that's gone leaves the start on Today.
  func comeBack(_ browse: Browse) {
    guard let last = returning else { return }
    returning = nil
    guard tab == .browse, pages[.browse] ?? [] == [] else { return }
    let place: Place? =
      switch last {
      case .list(let id):
        browse.anyPlace(id).map(Place.list)
      case .filter(let id): browse.filters.first { $0.id == id }.map(Place.filter)
      case .inbox, .page: nil
      }
    if let place { pages[.browse] = [place] } else { go(.today) }
  }

  /// To what `to` opens: on its own tab, or over Browse where it has none. `fresh`: without what
  /// was opened on it.
  func go(_ to: MainTab, fresh: Bool = false) {
    if places.has(to) {
      if fresh { pages[to] = [] }
      tab = to
    } else {
      pages[.browse] = [.home(to)]
      tab = .browse
      see(to)
    }
  }

  /// Nothing is open over what `at` opens.
  func shows(_ at: MainTab) -> Bool {
    let open = pages[tab] ?? []
    return tab == at ? open.isEmpty : tab == .browse && open == [.home(at)]
  }

  /// The tab that's open has another place now, or its list is gone.
  func moved(_ was: [MainTab]) {
    if !places.has(tab) { tab = was.firstIndex(of: tab).map { places.tabs[$0] } ?? .browse }
  }

  /// What shows is where the next start opens. A page that isn't a view (Search, the favourites)
  /// and Browse itself leave the last one, and a tag's leaves what's under it.
  private func keep() {
    guard returning == nil else { return }
    let last = (pages[tab] ?? []).reversed().lazy.compactMap(Self.view).first
    (last ?? tab.view)?.keep(in: Launch.looks)
  }

  private static func view(_ place: Place) -> LastView? {
    switch place {
    case .list(let list): .list(list.id)
    case .filter(let filter): .filter(filter.id)
    case .assigned: .page(.assigned)
    case .anytime: .page(.anytime)
    case .someday: .page(.someday)
    case .notes: .page(.notes)
    case .calendar: .page(.calendar)
    case .updates: .page(.updates)
    case .reminders: .page(.reminders)
    case .activity: .page(.activity)
    case .completed: .page(.completed)
    case .archive: .page(.archive)
    case .trash: .page(.trash)
    case .drafts: .page(.drafts)
    case .home(let tab): tab.view
    case .tag, .search, .favourites, .favourite: nil
    }
  }

  /// On the tab that shows.
  func open(_ place: Place) {
    pages[tab, default: []].append(place)
    switch place {
    case .list(let list): see(.list(list.id))
    case .filter(let filter): see(.filter(filter.id))
    case .assigned: see(.page(.assigned))
    default: break
    }
  }

  private func see(_ tab: MainTab) {
    switch tab.view {
    case .page(.today), .page(.upcoming), .page(.routines), .page(.assigned), .inbox, .list, .filter:
      tab.view.map(see)
    default: break
    }
  }

  private func see(_ place: LastView) {
    if let recents { recents.opened(place) } else { early.append(place) }
  }

  /// What was kept of tasks gone elsewhere; `id`: that one.
  func openDrafts(at id: String? = nil) {
    draft = id
    pages[.browse] = [.drafts]
    tab = .browse
  }

  /// A task restored to the Inbox: its card, over the list it's in now.
  func openInInbox(_ id: String) {
    go(.inbox, fresh: true)
    task = id
  }

  /// Back from it, while it's still in front.
  func leave(_ place: Place) {
    if pages[tab]?.last == place { pages[tab]?.removeLast() }
  }
}

private struct PlacePage: View {
  let place: Place
  let hub: ScreenHub
  @Environment(Ways.self) private var ways

  var body: some View {
    switch place {
    case .list(let list): ListPage(place: list, hub: hub)
    case .home(let tab): TabPage(tab: tab, hub: hub)
    case .assigned: GatheredView(.assigned, hub: hub)
    case .anytime: GatheredView(.anytime, hub: hub)
    case .someday: GatheredView(.someday, hub: hub)
    case .notes: GatheredView(.notes, hub: hub)
    case .tag(let tag): GatheredView(.tag(tag), hub: hub)
    case .filter(let filter): GatheredView(.filter(filter.id), filter: filter, hub: hub)
    case .favourites: FavouritesView(hub: hub)
    case .favourite(let one): FavouritesView(changing: one, hub: hub)
    case .search: SearchView(hub: hub)
    case .calendar: CalendarView(hub: hub)
    case .updates: UpdatesPage(hub: hub, part: .forYou)
    case .reminders: UpdatesPage(hub: hub, part: .reminders)
    case .activity: ActivityView(hub: hub)
    case .completed: CompletedView(hub: hub)
    case .archive: BinView(.archive, hub: hub) { ways.open(.list($0)) }
    case .trash: BinView(.trash, hub: hub) { _ in }
    case .drafts: DraftsView()
    }
  }
}

/// What a tab opens.
private struct TabPage: View {
  let tab: MainTab
  let hub: ScreenHub
  @Environment(Session.self) private var session

  var body: some View {
    let browse = session.browse.shown.model
    switch tab {
    case .inbox:
      if let inbox = browse?.inbox { ListPage(place: inbox, hub: hub, inbox: true) } else { empty }
    case .today: TodayView(hub: hub)
    case .upcoming: UpcomingPlace(hub: hub)
    case .routines: RoutinesView(hub: hub)
    case .browse: BrowseView(hub: hub)
    case .other("search"): SearchView(hub: hub)
    case .other("calendar"): CalendarView(hub: hub)
    case .other("updates"): UpdatesPage(hub: hub, part: .forYou)
    case .other("anytime"): GatheredView(.anytime, hub: hub)
    case .other("someday"): GatheredView(.someday, hub: hub)
    case .other("assigned"): GatheredView(.assigned, hub: hub)
    case .other("notes"): GatheredView(.notes, hub: hub)
    case .other(let value):
      if let filter = browse?.filters.first(where: { "filter:" + $0.id == value }) {
        GatheredView(.filter(filter.id), filter: filter, hub: hub)
      } else if let list = browse?.anyPlace(value) {
        ListPage(place: list, hub: hub)
      } else {
        empty
      }
    }
  }

  private var empty: some View { Tone.background.ignoresSafeArea() }
}

/// A tab's own page and what's opened on it.
private struct TabStack: View {
  let tab: MainTab
  let hub: ScreenHub
  @Environment(Ways.self) private var ways
  @Environment(Session.self) private var session

  /// The first sync stopped before it brought anything: an empty page would say there's nothing.
  private var missing: Bool {
    let browse = session.browse.shown.model
    return session.firstSync != nil && browse?.inbox == nil
      && browse?.areas.contains { !$0.lists.isEmpty } != true
  }

  private var pages: Binding<[Place]> {
    Binding(get: { ways.pages[tab] ?? [] }, set: { ways.pages[tab] = $0 })
  }

  var body: some View {
    NavigationStack(path: pages) {
      Group {
        if missing, tab != .browse { FirstSyncPage() } else { TabPage(tab: tab, hub: hub) }
      }
      .environment(\.front, true)
      .navigationDestination(for: Place.self) {
        PlacePage(place: $0, hub: hub).environment(\.front, false)
      }
    }
    .tint(Tone.primaryText)
  }
}

extension Browse {
  /// The list or area with this id.
  func anyPlace(_ id: String) -> Place? {
    place(id) ?? areas.lazy.compactMap(\.place).first { $0.id == id }
  }
}

extension Updates.List {
  var place: Browse.Place { .init(id: id, name: name, icon: mark.icon, color: mark.color) }
}

private struct Tabs: View {
  @Environment(Session.self) private var session
  @Environment(\.openURL) private var openURL
  @State private var ways = Ways()
  /// `Launch.list` was opened.
  @State private var placed = false
  @State private var card = OpenCard()
  @State private var routine = OpenRoutine()
  @State private var favourites = Favourites(kept: Launch.looks)
  @State private var stack = Stack()
  @State private var icons = BarIcons()

  private struct BarAsk: Hashable {
    let stored: [String]
    let there: Bool
  }

  var body: some View {
    let hub = session.hub
    TabView(selection: $ways.tab) {
      // @feature:settings.bottom-bar
      ForEach(ways.places.tabs, id: \.self) { tab in
        Tab(value: tab) {
          TabStack(tab: tab, hub: hub)
        } label: {
          label(tab)
        }
      }
      Tab(value: MainTab.browse) {
        TabStack(tab: .browse, hub: hub)
      } label: {
        Label { Text("Browse") } icon: { Icon.menu.image() }
      }
    }
    // The bar alone: what's on the pages keeps the app's tint.
    .tint(Tone.foreground)
    .overlay {
      GuideHost(
        covered: covered, browsing: ways.tab == .browse, page: ways.pages[ways.tab]?.count ?? 0,
        show: showGuided)
    }
    .overlay { TipHost(covered: covered) }
    .onChange(of: ways.tab) { went(ways.tab) }
    // @feature:views.jump-to-recent
    .onAppear { ways.recents = session.recents }
    .onChange(of: card.task, initial: true) {
      if let id = card.task?.id { session.recents.opened(task: id) }
    }
    // Its lists are there with Browse's: before that, one of them would be taken for gone.
    .task(id: BarAsk(stored: ways.places.stored, there: session.browse.shown.model?.inbox != nil)) {
      if session.browse.shown.model?.inbox != nil { await ways.places.run(session.hub) }
    }
    .task(id: ways.places.page?.places) { await icons.draw(ways.places.page?.places ?? []) }
    .onChange(of: ways.places.tabs) { was, _ in ways.moved(was) }
    // What another app shared is a task now. It opens, unless something else is open already.
    .onChange(of: session.sharedIn, initial: true) {
      guard let id = session.sharedIn else { return }
      session.sharedIn = nil
      if !covered, stack.open.count <= 1 { card.task = .init(id: id) }
    }
    .onChange(of: ways.task) {
      guard let id = ways.task else { return }
      ways.task = nil
      card.task = .init(id: id)
    }
    .onChange(of: ways.pages[ways.tab]?.last) { _, place in
      switch place {
      case .calendar: session.guide.went()
      case .home(let tab): went(tab)
      default: break
      }
    }
    .environment(ways)
    .environment(card)
    .environment(routine)
    .environment(favourites)
    .sheet(item: $card.task) {
      TaskCardView(id: $0.id, hub: session.hub).environment(card).says(above: 72, news: true)
        .tint(Tone.primaryText)
    }
    .sheet(item: $card.held) {
      HeldTaskSheet($0, hub: session.hub).says().tint(Tone.primaryText)
    }
    .sheet(item: $card.day, onDismiss: { card.dayClosed() }) {
      DaySheet(day: $0.id, hub: session.hub) { card.chosen = $0 }.says().tint(Tone.primaryText)
    }
    .sheet(item: $card.event) {
      EventSheet(key: $0.id, hub: session.hub).says().tint(Tone.primaryText)
    }
    .sheet(item: $routine.routine) {
      RoutineSheet(id: $0.id, hub: session.hub).says().tint(Tone.primaryText)
    }
    .sheet(item: $ways.start) {
      switch $0 {
      case .settings(let page): AccountView(page: page).environment(ways).says()
      case .task(let inbox): AddSheet(from: .list(inbox), session: session) { _ in }
      }
    }
    .says(above: 72 + ways.bar, besidePlus: ways.bar == 0, news: true, ways: ways)
    .onChange(of: session.news.goal, initial: true) { openNews() }
    // After a cold start the Inbox is there a moment after the pages.
    .task(id: HomeAsk(action: HomeActions.shared.wanted, inbox: session.browse.shown.model?.inbox?.id)) {
      await openHomeAction()
    }
    .environment(stack)
    .environment(\.openURL, OpenURLAction { opened($0) })
    // @feature:feedback.crash-report
    .task(id: tellsCrash) {
      guard tellsCrash, let prefs = session.settings.shown.model?.prefs else { return }
      // Not into the start itself.
      try? await Task.sleep(for: .seconds(1))
      // The demo takes back what's said while it fills.
      await Launch.full()
      if Task.isCancelled { return }
      await session.tellCrash(
        ask: prefs.askReports, always: prefs.alwaysReports, sample: Launch.crash)
      if Launch.crashSheet, let said = session.undoable, let report = session.crashReport {
        session.forget(said)
        session.crashAsk = report
      }
    }
    // @feature:views.reopen-last
    .onChange(of: session.browse.shown.model, initial: true) { _, browse in
      if let browse { ways.comeBack(browse) }
    }
    // The demo's lists appear one by one while it fills.
    .onChange(of: session.browse.shown.model, initial: true) { _, browse in
      guard !placed, let name = Launch.list,
        let place = Self.place(name, in: browse)
      else { return }
      placed = true
      ways.tab = .browse
      ways.pages[.browse] = [place]
    }
    .onAppear {
      let places: [String: Place] = [
        "search": .search, "activity": .activity, "completed": .completed, "archive": .archive, "trash": .trash,
        "drafts": .drafts,
        "assigned": .assigned, "reminders": .reminders, "calendar": .calendar, "updates": .updates,
        "anytime": .anytime, "someday": .someday, "notes": .notes,
        "favourites": .favourites,
      ]
      guard let place = Launch.tag.map(Place.tag) ?? Launch.tab.flatMap({ places[$0] })
      else { return }
      ways.tab = .browse
      ways.pages[.browse] = [place]
    }
  }

  /// A link to one of the account's tasks or lists opens here, any other where iOS opens it.
  // @feature:tasks.task-links
  private func opened(_ url: URL) -> OpenURLAction.Result {
    // Another sheet than a card has to go first: then it's the browser's.
    guard session.ownLinks.has(url), card.day == nil, card.event == nil, card.held == nil,
      routine.routine == nil, ways.start == nil
    else { return .systemAction }
    Task {
      switch await session.target(of: url) {
      case .task(let id): card.task = .init(id: id)
      case .list(let id):
        guard let list = session.browse.shown.model?.anyPlace(id) else { return openURL(url) }
        card.task = nil
        ways.open(.list(list))
      case nil: openURL(url)
      }
    }
    return .handled
  }

  /// What was tapped on the card of news, or on its notification.
  // @feature:updates.shared-notices
  private struct HomeAsk: Equatable {
    let action: HomeActions.Action?
    let inbox: String?
  }

  /// Asked for by name, so what's open goes, unless something in it would be lost. The new task's
  /// own sheet keeps what was typed.
  private func openHomeAction() async {
    guard let action = HomeActions.shared.wanted else { return }
    let inbox = session.browse.shown.model?.inbox?.id
    if action == .newTask, inbox == nil { return }
    if session.hasUnsaved {
      guard case .task = ways.start else {
        HomeActions.shared.wanted = nil
        return
      }
    }
    let wasCovered = covered || card.event != nil
    (card.task, card.held, card.day, card.event) = (nil, nil, nil, nil)
    (routine.routine, ways.start) = (nil, nil)
    // One sheet has to be gone before the next can come.
    if wasCovered { try? await Task.sleep(for: .milliseconds(600)) }
    if Task.isCancelled { return }
    HomeActions.shared.wanted = nil
    switch action {
    case .newTask: if let inbox { ways.start = .task(inbox) }
    case .today:
      ways.go(.today, fresh: true)
    }
  }

  private func openNews() {
    guard let goal = session.news.goal else { return }
    session.news.goal = nil
    // A notification can be tapped with another sheet open: that one stays, with what's typed in it.
    guard card.day == nil, card.event == nil, card.held == nil, routine.routine == nil,
      ways.start == nil
    else { return }
    switch goal {
    case .task(let id): card.task = .init(id: id)
    case .list(let id):
      guard let list = session.browse.shown.model?.anyPlace(id) else { return }
      card.task = nil
      ways.open(.list(list))
    }
  }

  /// There's a crash to say, and nothing else is being said.
  private var tellsCrash: Bool {
    session.crash != nil && !session.saying && session.settings.shown.model != nil
  }

  private var covered: Bool {
    card.task != nil || card.held != nil || card.day != nil || routine.routine != nil
      || ways.start != nil
  }

  /// To the guide's task: its list, or its card where that list shows already.
  private func showGuided() {
    guard let task = session.guide.task else { return }
    let inbox = task.listName == nil
    let browse = session.browse.shown.model
    let lists = (browse?.areas.flatMap(\.lists) ?? []) + (browse?.areas.compactMap(\.place) ?? [])
    let list = inbox ? nil : lists.first { $0.id == task.listId }
    if inbox {
      if ways.shows(.inbox) { card.task = .init(id: task.id) } else { ways.go(.inbox, fresh: true) }
      return
    }
    let pages = list.map { [Place.list($0)] } ?? []
    if ways.tab == .browse, ways.pages[.browse] ?? [] == pages {
      card.task = .init(id: task.id)
    } else {
      ways.pages[.browse] = pages
      ways.tab = .browse
    }
  }

  /// A list, an area or a saved filter by its name.
  private static func place(_ name: String, in browse: Browse?) -> Place? {
    guard let browse else { return nil }
    let lists = browse.areas.flatMap(\.lists) + browse.areas.compactMap(\.place)
    return lists.first { $0.name == name }.map(Place.list)
      ?? browse.filters.first { $0.name == name }.map(Place.filter)
  }

  /// The guide sent the user to the routines or the calendar.
  private func went(_ tab: MainTab) {
    if tab == .routines || tab == .other("calendar") { session.guide.went() }
  }

  private func label(_ tab: MainTab) -> some View {
    // Before the core has named it: a list has no name here until then.
    let choice = ways.places.choice(tab)
    return Label {
      Text(verbatim: choice?.title ?? Choice.title(tab.value ?? "") ?? " ")
    } icon: {
      icons.image(tab, choice)
    }
  }
}

extension View {
  /// Says a write that failed, and what was just done with its Undo. On the pages and on every
  /// sheet that writes: only the one in front does, for iOS shows neither from under a sheet.
  /// `ways`: what it says can lead to another page.
  /// `news`: a card of news may come here. It leads to a task or list, so not over a sheet that
  /// would have to close for it: there it waits.
  func says(
    above bottom: CGFloat = 20, besidePlus: Bool = false, news: Bool = false, ways: Ways? = nil
  ) -> some View {
    modifier(Says(bottom: bottom, besidePlus: besidePlus, news: news, ways: ways))
  }
}

/// The bar's icons as pictures: it takes no others.
@MainActor @Observable
private final class BarIcons {
  /// Lists' icons, by name, once they're read.
  private var paths: [String: Path] = [:]

  func draw(_ places: [Choice]) async {
    for case .lucide(let name)? in places.map(\.drawn) where paths[name] == nil {
      if let path = await LucideSet.shared.path(name) { paths[name] = path }
    }
  }

  func image(_ tab: MainTab, _ choice: Choice?) -> Image {
    if let own = Choice.icon(tab.value ?? "") { return own.image() }
    switch choice?.drawn {
    case .emoji(let emoji)?: return Icon.picture(emoji)
    case .lucide(let name)?: return paths[name].map { Icon.picture($0) } ?? Icon.empty()
    case nil: return Icon.empty()
    }
  }
}

/// A window's pages and the sheets over them, the front one last.
@Observable
private final class Stack {
  var open: [UUID] = []
}

private struct Says: ViewModifier {
  @Environment(Session.self) private var session
  @Environment(Stack.self) private var stack
  let bottom: CGFloat
  /// Left of a page's plus, else in the middle.
  let besidePlus: Bool
  let news: Bool
  let ways: Ways?
  @State private var id = UUID()
  /// What a tap on a routine asks, while its sheet is open: that sheet is then the one in front.
  @State private var asked: RoutineAsk?
  @State private var crash: CrashReport?
  @State private var keySheet: KeySheet?

  private enum KeySheet: String, Identifiable {
    case check, new
    var id: String { rawValue }
  }

  private var here: Bool { stack.open.last == id }

  private var name: String {
    let place = session.stillShared.flatMap { session.browse.shown.model?.place($0.list) }
    return place.map(\.name).flatMap { $0.isEmpty ? nil : $0 } ?? String(localized: "Untitled")
  }

  func body(content: Content) -> some View {
    content
    .overlay(alignment: besidePlus ? .bottomLeading : .bottom) {
      if here {
        UndoToast().environment(ways).padding(.bottom, bottom).padding(.leading, 16)
          .padding(.trailing, besidePlus ? 96 : 16)
      }
    }
    .overlay(alignment: .top) { if here, news { NewsHost() } }
    // Again after a page above it in the same sheet went: the place in the stack stays.
    .onAppear { if !stack.open.contains(id) { stack.open.append(id) } }
    .onDisappear { stack.open.removeAll { $0 == id } }
    .onChange(of: session.routineAsk) {
      guard here, let ask = session.routineAsk else { return }
      asked = ask
      session.routineAsk = nil
    }
    .sheet(item: $asked) {
      RoutineAskSheet(ask: $0, hub: session.hub).says().tint(Tone.primaryText)
    }
    // @feature:share.routines
    .sheet(item: .init(get: { here ? session.shareAsks.first : nil }, set: { _ in })) { ask in
      InviteQuestion(question: ask.question) { session.answer(ask, $0) }
        .padding(.horizontal, 16).padding(.top, 28).padding(.bottom, 24)
        .fitted()
        .interactiveDismissDisabled()
        .tint(Tone.primaryText)
    }
    .onChange(of: session.crashAsk?.id) {
      guard here, let ask = session.crashAsk else { return }
      crash = ask
      session.crashAsk = nil
    }
    .sheet(item: $crash) { CrashSheet(report: $0).says().tint(Tone.primaryText) }
    .alert(
      "That didn’t work",
      isPresented: .init(
        get: { here && session.problem != nil }, set: { if !$0, here { session.problem = nil } })
    ) {
    } message: {
      Text(Words.problem(session.problem ?? ""))
    }
    // @feature:backup.recovery-key-check
    .alert(
      "Still have your recovery key?",
      isPresented: .init(
        get: { here && session.recoveryCheckDue },
        set: { if !$0, here { session.recoveryCheckOpened() } })
    ) {
      Button("Check it") {
        session.recoveryCheckOpened()
        keySheet = .check
      }
      Button("I can’t find it") {
        Task { await session.checkRecoveryKeyLater() }
        keySheet = .new
      }
      Button("Not now", role: .cancel) { Task { await session.checkRecoveryKeyLater() } }
    } message: {
      Text("It’s the only way back in if you forget your password.")
    }
    .sheet(item: $keySheet) { sheet in
      Group {
        switch sheet {
        case .check: CheckRecoveryKeySheet()
        case .new: RecoveryKeySheet {}
        }
      }
      .tint(Tone.primaryText)
    }
    .alert(
      "Couldn’t stop sharing “\(name)”",
      isPresented: .init(
        get: { here && session.stillShared != nil }, set: { if !$0, here { session.stillShared = nil } })
    ) {
    } message: {
      if session.stillShared?.inside == true {
        Text("It moved, but some of its people are still in a list inside it.")
      } else {
        Text("It moved, but its people still have it: the server couldn’t be reached.")
      }
    }
  }
}

extension Tone {
  /// A link on `state`.
  fileprivate static let stateLink = Color(light: 0xFF77B5FB, dark: 0xFF0A66D6)
}

private struct Touched: ViewModifier {
  let on: Bool
  func body(content: Content) -> some View { content.allowsHitTesting(on) }
}

/// "Picture edited" over the sheet a new task is written in, where the page's isn't seen.
struct EditedToast: View {
  @Environment(Session.self) private var session
  var body: some View {
    if session.undoable?.isStaged == true { UndoToast() }
  }
}

/// What was just done, with its Undo, for a few seconds.
private struct UndoToast: View {
  @Environment(Session.self) private var session
  @Environment(Ways.self) private var ways: Ways?
  @Environment(\.accessibilityVoiceOverEnabled) private var voiceOver
  @Environment(\.dynamicTypeSize) private var size
  @State private var drag = CGSize.zero

  var body: some View {
    // In large text the words have the width to themselves.
    let large = size.isAccessibilitySize
    let layout =
      large
      ? AnyLayout(VStackLayout(alignment: .leading, spacing: 8)) : AnyLayout(HStackLayout(spacing: 16))
    ZStack {
      if let done = session.undoable, let words = Words.undone(done) {
        layout {
          Text(words).foregroundStyle(Tone.stateForeground)
            // A crash's words are ours and end with what matters: nothing was lost.
            // A restore to the Inbox ends with why it went there.
            .lineLimit(
              done.kind == "crashed" ? nil : done.draft == nil && done.kind != "restoredToInbox" ? 2 : 3)
          if done.kind == "doneByYou", case .day(let id, let date, _) = done.routine {
            Button("Change") {
              session.forget(done)
              session.routineAsk = RoutineAsk(id, date, .credit)
            }
            .fontWeight(.semibold)
            .foregroundStyle(Tone.stateForeground)
          }
          if done.kind == "guideDoneAway", let ways {
            Button("open.it") {
              session.forget(done)
              ways.go(.inbox, fresh: true)
            }
            .fontWeight(.semibold)
            .foregroundStyle(Tone.stateLink)
          }
          if let draft = done.draft, let ways {
            Button("Show") {
              session.forget(done)
              ways.openDrafts(at: draft)
            }
            .fontWeight(.semibold)
            .foregroundStyle(Tone.stateLink)
            .accessibilityIdentifier("show draft")
          }
          // Its card closed as the task left its list, or it was restored in a list.
          if let task = done.restored, let ways {
            Button("Show") {
              session.forget(done)
              ways.openInInbox(task)
            }
            .fontWeight(.semibold)
            .foregroundStyle(Tone.stateLink)
            .accessibilityIdentifier("show restored")
          }
          if done.kind == "crashed", let report = session.crashReport {
            Button("Send report") {
              session.forget(done)
              session.crashAsk = report
            }
            .fontWeight(.semibold)
            .foregroundStyle(Tone.stateLink)
            .accessibilityIdentifier("offer crash report")
          }
          if done.canUndo {
            Button("Undo") { session.undo(done) }
              .fontWeight(.semibold)
              .foregroundStyle(Tone.stateLink)
              .accessibilityIdentifier("undo")
          }
        }
        .font(.subheadline)
        .padding(.horizontal, 18)
        .padding(.vertical, 12)
        .background(Tone.state, in: .rect(cornerRadius: large ? 24 : 100, style: .continuous))
        .offset(drag)
        // @feature:updates.card-swipe-away
        .gesture(
          DragGesture(minimumDistance: 12)
            .onChanged { drag = .init(width: $0.translation.width, height: max(0, $0.translation.height)) }
            .onEnded { end in
              if abs(end.translation.width) > 80 || end.translation.height > 24 {
                session.forget(done)
              } else {
                withAnimation(.snappy) { drag = .zero }
              }
            }
        )
        .onAppear { drag = .zero }
        // On its way out it passes over what lies below it: a tap there is meant for that.
        .transition(
          .move(edge: .bottom).combined(with: .opacity)
            .combined(with: .modifier(active: Touched(on: false), identity: Touched(on: true)))
        )
        .id(done)
        .task(id: done) {
          let undo = String(localized: "Undo")
          AccessibilityNotification.Announcement(done.canUndo ? "\(words). \(undo)" : words).post()
          // A picture of a made-up crash takes its time.
          let shown =
            Launch.toast ?? (voiceOver ? 20 : done.kind == "crashed" ? (Launch.crash ? 60 : 10) : 6)
          try? await Task.sleep(for: .seconds(shown))
          if !Task.isCancelled { session.forget(done) }
        }
      }
    }
    .animation(
      Launch.slowToast && session.undoable == nil ? .linear(duration: 12) : .snappy,
      value: session.undoable)
  }
}
