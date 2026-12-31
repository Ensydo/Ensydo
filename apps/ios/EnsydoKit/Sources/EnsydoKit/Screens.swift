import Foundation
import Observation

/// Tasks from every list that have something in common.
public enum Gathering: Hashable, Sendable {
  /// Assigned to the user.
  case assigned
  /// Neither put off nor starting later.
  case anytime
  /// Put off.
  case someday
  /// A saved filter, by its id.
  case filter(String)
  /// With the tag, or one inside it.
  case tag(String)
  /// Every note.
  case notes

  var json: JSON {
    switch self {
    case .assigned: ["kind": "assigned"]
    case .anytime: ["kind": "anytime"]
    case .someday: ["kind": "someday"]
    case .filter(let id): ["kind": "filter", "id": .string(id)]
    case .tag(let tag): ["kind": "tag", "tag": .string(tag)]
    case .notes: ["kind": "notes"]
    }
  }

  /// What this device keeps its look under.
  var name: String {
    switch self {
    case .assigned: "assigned"
    case .anytime: "anytime"
    case .someday: "someday"
    case .filter(let id): "filter:\(id)"
    case .tag(let tag): "tag:\(tag)"
    case .notes: "notes"
    }
  }
}

/// Which screen of the core's a view shows (`ScreenKey` in crates/ensydo-core/src/screens).
public enum ScreenKey: Hashable, Sendable {
  /// Today or Upcoming (`today`, `upcoming`), as this device shows it.
  case view(String, ListLook)
  case gathered(Gathering, ListLook = .init())
  /// The week with a day in it; nil: today's.
  case week(String?)
  case browse
  /// How far each list is: a screen of its own, as it counts every task there is.
  case listProgress
  /// What Browse says about today's routines.
  case tiles
  /// Browse's favourites, as this device keeps them, and what else can be one.
  case favourites([String])
  case alarms
  /// What the Today widget shows, today and on the days after.
  case glance
  /// What a list widget of that place shows, and the lists there are for one.
  case glanceList(GlancePlace)
  case glancePlaces
  /// Of these kinds; none: all.
  case reminders(Set<RemindersPage.Kind> = [])
  case settings
  case invitations
  /// What a sync just brought in that the user hears about.
  case news
  case task(String)
  /// How this device shows it is part of which screen it is.
  case list(String, ListLook = .init())
  case board(String, ListLook = .init())
  case areaBoard(String, ListLook = .init())
  /// A page of tasks from every list as a board.
  case smartBoard(SmartOf, ListLook = .init())
  /// The tasks' tags, and those there are; what's typed; the ones on when it opened. `many`: they're
  /// a selection's. `draft`: a new task's so far, without a task.
  case tags(of: [String], String, first: [String]?, many: Bool = false, draft: [String]? = nil)
  /// What can be done with the tasks selected.
  case selection([String])
  /// What's typed; the tasks opened last here come first while nothing is.
  case search(String, opened: [String] = [])
  case archive
  case trash
  /// What this phone kept of tasks gone elsewhere.
  case drafts
  case templates
  /// What was done, or what won't be; the days folded, sorted; the most rows, nil for the core's.
  case completed(wontdo: Bool = false, folded: [String] = [], limit: Int? = nil)
  /// What Search can do besides finding.
  case commands
  /// How this device shows them is part of which screen it is.
  case routines(RoutinesPage.Look = .table, RoutineSwitches = .init())
  case routine(String)
  /// A day of a routine's, for the sheets that ask about it.
  case routineDay(String, String)
  /// Nil: this month.
  case routineMonth(String, String?)
  /// Where a routine can go; nil: nothing picked yet.
  case routineMove(String, RoutineMove.Pick?)
  /// Who a routine is shared with; nil: as it is.
  case routineShare(String, [RoutineShare.Pick]? = nil, RoutineEditor.Page.Mode? = nil)
  /// People, what's new and the calendar.
  case page(PageKey)
  /// What's typed into Settings' search; the settings' and the pages' words in the app's language.
  case settingsSearch(String, SettingsWords)
  /// Delete account, with what's picked for the lists.
  case deleteAccount([DeleteAccount.Handover])
  /// Get started, for what this phone is and has.
  case start([String: JSON])
  /// The guide for someone new, for where it stands here.
  case guide(JSON?, ready: Bool)

  public static let today = Self.view("today", .init())
  public static let upcoming = Self.view("upcoming", .init())

  private static func list(_ screen: String, _ id: String, _ look: ListLook) -> JSON {
    let key: [String: JSON] = ["screen": .string(screen), "id": .string(id)]
    return .object(look.listed.map { key.merging(["look": $0]) { $1 } } ?? key)
  }

  public var json: JSON {
    switch self {
    case .view(let name, let look):
      look.json.map { ["screen": .string(name), "look": $0] }
        ?? ["screen": .string(name)]
    // A screen of its own to the core.
    case .gathered(.notes, let look):
      look.json.map { ["screen": "notes", "look": $0] } ?? ["screen": "notes"]
    case .gathered(let what, let look):
      look.json.map { ["screen": "view", "view": what.json, "look": $0] }
        ?? ["screen": "view", "view": what.json]
    case .week(let day):
      day.map { ["screen": "calendarDays", "from": .string($0), "count": 7] }
        ?? ["screen": "calendarDays", "count": 7]
    case .browse: ["screen": "browse"]
    case .listProgress: ["screen": "listProgress"]
    case .tiles: ["screen": "tiles"]
    case .favourites(let values):
      // What iOS has a page for, besides lists and views. Without favourites the core writes none.
      .object(
        ["screen": "bar", "slots": .array([]), "opens": .array(["filter", "assigned", "notes"])]
          .merging(values.isEmpty ? [:] : ["favourites": .array(values.map(JSON.string))]) { $1 })
    case .alarms: ["screen": "alarms"]
    case .glance: ["screen": "glance"]
    case .glanceList(.list(let id)):
      ["screen": "glanceList", "place": ["kind": "list", "id": .string(id)]]
    case .glanceList(let place): ["screen": "glanceList", "place": ["kind": .string(place.id)]]
    case .glancePlaces: ["screen": "glancePlaces"]
    case .reminders(let kinds):
      kinds.isEmpty
        ? ["screen": "reminders"]
        : [
          "screen": "reminders",
          "kinds": .array(
            RemindersPage.Kind.allCases.filter(kinds.contains).map { .string($0.rawValue) }),
        ]
    case .settings: ["screen": "settings"]
    case .start(let device): .object(device.merging(["screen": "start"]) { $1 })
    case .guide(let state, let ready):
      .object(["screen": "guide", "ready": .bool(ready)].merging(state.map { ["state": $0] } ?? [:]) { $1 })
    case .task(let id): ["screen": "task", "id": .string(id)]
    case .list(let id, let look):
      Self.list("list", id, look)
    case .board(let id, let look):
      Self.list("board", id, look)
    case .areaBoard(let id, let look):
      Self.list("areaBoard", id, look)
    case .smartBoard(let of, let look):
      look.boarded.map { ["screen": "smartBoard", "of": of.json, "look": $0] }
        ?? ["screen": "smartBoard", "of": of.json]
    case .commands: ["screen": "commands"]
    case .archive: ["screen": "archive"]
    case .trash: ["screen": "trash"]
    case .drafts: ["screen": "drafts"]
    case .templates: ["screen": "templates"]
    case .completed(let wontdo, let folded, let limit):
      // Nothing for what's not so, as the core writes the key.
      .object(
        ["screen": .string("completed")]
          .merging(wontdo ? ["wontdo": .bool(true)] : [:]) { $1 }
          .merging(folded.isEmpty ? [:] : ["folded": .array(folded.map(JSON.string))]) { $1 }
          .merging(limit.map { ["limit": .int(Int64($0))] } ?? [:]) { $1 })
    case .routines(let look, let switches):
      // The table with all the days there are: those that don't fit are moved into view.
      [
        "screen": "routines",
        "look": .object(
          switches.look.merging(
            look == .table ? ["days": "30"] : ["view": .string(look.rawValue)]) { $1 }),
      ]
    case .routine(let id): ["screen": "routine", "id": .string(id)]
    case .routineDay(let id, let date):
      ["screen": "routineDay", "id": .string(id), "date": .string(date)]
    case .routineMonth(let id, let month):
      month.map { ["screen": "routineMonth", "id": .string(id), "month": .string($0)] }
        ?? ["screen": "routineMonth", "id": .string(id)]
    case .routineMove(let id, let pick):
      pick.map { ["screen": "routineMove", "id": .string(id), "pick": $0.json] }
        ?? ["screen": "routineMove", "id": .string(id)]
    case .routineShare(let id, let picks, let mode):
      .object(
        ["screen": "routineShare", "id": .string(id)]
          .merging(picks.map { ["picks": .array($0.map(\.json))] } ?? [:]) { $1 }
          .merging(mode.map { ["mode": .string($0.rawValue)] } ?? [:]) { $1 })
    case .page(let key): key.json
    case .settingsSearch(let query, let words):
      [
        "screen": "settingsSearch", "query": .string(query),
        "labels": .object(words.settings.mapValues(JSON.string)),
        "sections": .object(
          words.pages.mapValues { ["label": .string($0.name), "desc": .string($0.about)] }),
      ]
    case .invitations: ["screen": "invitations"]
    case .news: ["screen": "notices"]
    case .deleteAccount(let picks):
      // As the core writes the key: nothing for none.
      picks.isEmpty
        ? ["screen": "deleteAccount"]
        : ["screen": "deleteAccount", "picks": .array(picks.map(\.json))]
    case .selection(let ids):
      ["screen": "selection", "ids": .array(ids.map(JSON.string))]
    case .tags(let tasks, let query, let first, let many, let draft):
      [
        "screen": "tagPicker", "ids": .array(tasks.map(JSON.string)), "query": .string(query),
        "first": first.map { .array($0.map(JSON.string)) } ?? .null, "many": .bool(many),
        "draft": draft.map { .array($0.map(JSON.string)) } ?? .null,
      ]
    case .search(let query, let opened):
      // As the core writes the key, which is how its changes are matched: nothing for none.
      opened.isEmpty
        ? ["screen": "search", "query": .string(query)]
        : ["screen": "search", "query": .string(query), "opened": .array(opened.map { .string($0) })]
    }
  }
}

/// A screen as a view reads it.
public enum Shown<Model: Sendable>: Sendable {
  /// Not read yet.
  case loading
  /// Gone: a list deleted on another device.
  case missing
  case model(Model)

  public var model: Model? { if case .model(let m) = self { m } else { nil } }
}

/// Passes the core's screens on to the views that show them: sends `show` and `hide`, and reads a
/// screen again when the core says it changed. What a screen holds is the core's business.
@MainActor
public final class ScreenHub {
  private(set) var driver: Driver?
  private var watchers: [String: [UUID: () -> Void]] = [:]
  /// Changes aren't shown before then (`hold`).
  private var held = ContinuousClock.now
  /// How long each screen's first read waits: for a test of what a page shows meanwhile.
  public var late: Duration?

  public init() {}

  /// A core opened (its screens started): the screens on show are asked of it. Nil when it closed.
  func attach(_ driver: Driver?) {
    self.driver = driver
    for (key, readers) in watchers {
      send("show", key)
      for read in readers.values { read() }
    }
  }

  /// Keeps the screens as they are for a moment, so a tick is seen before its row leaves. The
  /// change itself is with the core already.
  public func hold(for time: Duration) { held = max(held, .now + time) }

  func written() async { await driver?.written() }

  func settled() async {
    while held > .now, !Task.isCancelled { try? await Task.sleep(until: held, clock: .continuous) }
  }

  func changed(_ keys: [JSON]) {
    for key in Set(keys.map(\.text)) { for read in (watchers[key] ?? [:]).values { read() } }
  }

  func watch(_ key: String, _ read: @escaping () -> Void) -> UUID {
    let id = UUID()
    if watchers[key] == nil { send("show", key) }
    watchers[key, default: [:]][id] = read
    read()
    return id
  }

  func unwatch(_ key: String, _ id: UUID) {
    watchers[key]?[id] = nil
    if watchers[key]?.isEmpty == true {
      watchers[key] = nil
      send("hide", key)
    }
  }

  func reader(_ key: String) -> (@Sendable () -> String?)? {
    guard let driver else { return nil }
    return { driver.screen(key) }
  }

  /// A screen as it is now, for one that's not to be shown; `.loading` when it can't be read in time.
  func once<Model: Decodable & Sendable>(_ key: ScreenKey, as _: Model.Type) async -> Shown<Model> {
    let model = ScreenModel<Model>(key, self)
    let running = Task { await model.run() }
    defer { running.cancel() }
    let end = ContinuousClock.now + .seconds(5)
    while case .loading = model.shown, .now < end, !Task.isCancelled {
      try? await Task.sleep(for: .milliseconds(10))
    }
    return model.shown
  }

  /// Every text in the screens on show and in Browse. The core words nothing itself, so whatever the
  /// user named there is among them, and what they look for is in the screen's key. Nil when one
  /// can't be read. Read off the main thread.
  // @feature:feedback.screenshot-take
  public func words() async -> Set<String>? {
    guard let driver else { return nil }
    let keys = Set(watchers.keys).union([ScreenKey.browse.json.text])
    return await Task.detached {
      var words: Set<String> = []
      for key in keys {
        guard let model = driver.screen(key).flatMap({ try? JSON(text: $0) }),
          let asked = try? JSON(text: key)
        else { return nil }
        model.texts(into: &words)
        asked.texts(into: &words)
      }
      return words
    }.value
  }

  private func send(_ event: String, _ key: String) {
    guard let key = try? JSON(text: key) else { return }
    driver?.send(["feature": "screens", "event": .string(event), "key": key])
  }
}

/// One screen of the core's, kept up to date while a view shows it: `run()` in the view's `.task`.
/// Read and decoded off the main thread; changes that arrive meanwhile are read once, after.
@MainActor
@Observable
public final class ScreenModel<Model: Decodable & Sendable> {
  public private(set) var shown: Shown<Model> = .loading

  @ObservationIgnored private let key: String
  @ObservationIgnored private let hub: ScreenHub
  /// Told of each new model.
  @ObservationIgnored var onModel: ((Model) -> Void)?
  /// Reads the screen again; nil while nothing shows it.
  @ObservationIgnored private var again: (() -> Void)?
  /// Told after the next read.
  @ObservationIgnored private var asked: [CheckedContinuation<Void, Never>] = []
  /// Told that it's gone.
  @ObservationIgnored var onMissing: (() -> Void)?

  public init(_ key: ScreenKey, _ hub: ScreenHub) {
    self.key = key.json.text
    self.hub = hub
  }

  public func run() async {
    // The newest signal is enough: a read takes the screen as it is then.
    let (signals, signal) = AsyncStream.makeStream(of: Void.self, bufferingPolicy: .bufferingNewest(1))
    let id = hub.watch(key) { signal.yield() }
    again = { signal.yield() }
    defer {
      hub.unwatch(key, id)
      again = nil
      tell(asked)
      asked = []
    }
    for await _ in signals {
      if shown.model != nil {
        await hub.settled()
      } else if let late = hub.late {
        try? await Task.sleep(for: late)
      }
      let told = asked
      asked = []
      defer { tell(told) }
      guard let read = hub.reader(key) else { continue }
      let next = await Self.decode(read)
      if Task.isCancelled { return }
      if let next {
        shown = next
        if let model = next.model { onModel?(model) } else { onMissing?() }
      }
    }
  }

  private func tell(_ told: [CheckedContinuation<Void, Never>]) { for one in told { one.resume() } }

  /// Returns once `shown` has what was sent to the core before, or shows that it changed nothing:
  /// what was shown ahead of it can go then. Never a guess at how long that takes: a slow phone's
  /// store took longer than any, and what was dropped sprang back.
  public func written() async {
    await hub.written()
    guard let again else { return }
    await withCheckedContinuation {
      asked.append($0)
      again()
    }
  }

  nonisolated private static func decode(_ read: @escaping @Sendable () -> String?) async -> Shown<Model>? {
    await Task.detached(priority: .userInitiated) { Self.parse(read()) }.value
  }

  /// Nil keeps what's shown: the core has nothing yet, or something this build can't read.
  nonisolated static func parse(_ text: String?) -> Shown<Model>? {
    guard let text else { return nil }
    switch RawJSON.field(text, "screen") {
    case #""loading""#: return nil
    case #""missing""#: return .missing
    default:
      do {
        let decoder = JSONDecoder()
        if let named = try RowPerson.Named(text) { decoder.userInfo[RowPerson.Named.key] = named }
        let data = Data(text.utf8)
        if let linked = try TitleLink.Tasks(text, data) { decoder.userInfo[TitleLink.Tasks.key] = linked }
        return .model(try decoder.decode(Model.self, from: data))
      } catch {
        assertionFailure("a screen didn't decode: \(error)")
        return nil
      }
    }
  }
}

/// Search: a screen of the core's for each text typed. What's found stays until the newer text's is
/// there, so typing never blanks the page.
@MainActor
@Observable
public final class Finder {
  public private(set) var found: SearchResults?
  public private(set) var commands = SearchCommands([])
  @ObservationIgnored private let hub: ScreenHub

  public init(_ hub: ScreenHub) { self.hub = hub }

  /// Reads them for as long as it runs: in a `.task`.
  public func readCommands() async {
    let screen = ScreenModel<SearchCommands>(.commands, hub)
    screen.onModel = { [weak self] in self?.commands = $0 }
    await screen.run()
  }

  /// Until it's cancelled: in a `.task(id:)` of the text.
  public func run(_ query: String, opened: [String]) async {
    let blank = query.allSatisfy(\.isWhitespace)
    let screen = ScreenModel<SearchResults>(.search(query, opened: blank ? opened : []), hub)
    screen.onModel = { [weak self] in self?.found = $0 }
    await screen.run()
  }
}

/// The Routines page: a screen of the core's for each way to show it. One stays until the next is
/// there, so changing never blanks the page.
@MainActor
@Observable
public final class RoutinesModel {
  public private(set) var page: RoutinesPage?
  @ObservationIgnored private let hub: ScreenHub
  @ObservationIgnored private weak var screen: ScreenModel<RoutinesPage>?

  public init(_ hub: ScreenHub) { self.hub = hub }

  /// As a screen's `written`.
  public func written() async { await screen?.written() }

  /// Until it's cancelled: in a `.task(id:)` of the look and the switches.
  public func run(_ look: RoutinesPage.Look, _ switches: RoutineSwitches = .init()) async {
    let screen = ScreenModel<RoutinesPage>(.routines(look, switches), hub)
    self.screen = screen
    screen.onModel = { [weak self] in self?.page = $0 }
    await screen.run()
  }
}

/// The tag sheet's screens: one for each text typed, as `Finder`'s.
@MainActor
@Observable
public final class TagFinder {
  public private(set) var found: TagPicker?
  /// The text `found` answers.
  public private(set) var asked: String?
  /// The tags on when the sheet opened, once the core has said.
  public private(set) var first: [String]?
  @ObservationIgnored private let hub: ScreenHub
  @ObservationIgnored private let tasks: [String]
  @ObservationIgnored private let many: Bool

  /// None: a new task's, which has only its `draft` tags. `many`: a selection's.
  public init(_ tasks: [String], many: Bool = false, _ hub: ScreenHub) {
    self.tasks = tasks
    self.many = many
    self.hub = hub
  }

  /// Until it's cancelled: in a `.task(id:)` of the text, `first` and `draft`.
  public func run(_ query: String, draft: [String]? = nil) async {
    let screen = ScreenModel<TagPicker>(
      .tags(of: tasks, query, first: first, many: many, draft: draft), hub)
    screen.onModel = { [weak self] in
      self?.found = $0
      self?.asked = query
      if self?.first == nil { self?.first = $0.first }
    }
    await screen.run()
  }
}
