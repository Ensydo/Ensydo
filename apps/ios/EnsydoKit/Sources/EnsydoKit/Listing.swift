import Foundation
import Observation

/// How this device shows a list (the core's `ListLook`): its view options and whether finished tasks
/// show. The view options are kept as the core wrote them, so one this app doesn't know is kept too.
public struct ListLook: Hashable, Sendable, Codable {
  /// Chosen for this list; nil: as the list itself says, else `defaultView`.
  var view: JSON?
  /// This device's for lists that chose none.
  var defaultView: JSON?
  /// Finished tasks show; nil and false: they don't.
  var done: Bool?
  /// They stay where they were, instead of a section of their own at the end.
  var donePlaced: Bool?
  /// A page of tasks from every list is shown as a board; a list says so itself.
  public internal(set) var board: Bool?
  /// A board's columns, chosen for this page.
  var columnWidth: Int?
  /// This device's for boards that chose none.
  var defaultColumnWidth: Int?
  /// `view` was chosen while the list was a notebook, which has view options of its own: the core
  /// leaves them out once it's a list or a board again, and the other way round.
  var notebook: Bool?
  /// The tasks whose subtasks are folded on this device, in every list; the core leaves them out.
  var foldedSubtasks: [String] = []
  /// For as long as the page is open.
  var filter = ListFilter()

  /// How wide a board's columns can be (the core's `MIN_COLUMN_WIDTH`, `MAX_COLUMN_WIDTH`).
  public static let columnWidths = 200...640

  private enum CodingKeys: CodingKey {
    case view, defaultView, done, donePlaced, board, columnWidth, defaultColumnWidth, notebook
  }

  public init() {}

  /// Its view options were chosen here.
  public var isChosen: Bool { view != nil || (board == true && columnWidth != nil) }

  /// As the core writes it, which is how its changes are matched: nothing for none. Without what
  /// only a board has: the page under it doesn't load again for that.
  var json: JSON? {
    var look: [String: JSON] = [:]
    look["view"] = view
    look["defaultView"] = defaultView
    if done == true {
      look["showDone"] = true
      look["doneSection"] = .bool(donePlaced != true)
    }
    if notebook == true { look["notebook"] = true }
    look["filter"] = filter.json
    return look.isEmpty ? nil : .object(look)
  }

  /// With how wide a board's columns are.
  var boarded: JSON? {
    var look: [String: JSON] = if case .object(let look) = json { look } else { [:] }
    look["columnWidth"] = columnWidth.map { .int(Int64($0)) }
    look["defaultColumnWidth"] = defaultColumnWidth.map { .int(Int64($0)) }
    return look.isEmpty ? nil : .object(look)
  }

  /// A list's: as rows or as a board as the list itself says, or the user on any of their devices.
  var listed: JSON? {
    var look: [String: JSON] = if case .object(let look) = boarded { look } else { [:] }
    if !foldedSubtasks.isEmpty {
      look["foldedSubtasks"] = .array(foldedSubtasks.map { .string($0) })
    }
    return look.isEmpty ? nil : .object(look)
  }
}

/// A page of tasks that View options and a filter change.
public protocol Viewed: Decodable, Sendable {
  var options: ListOptions { get }
}

/// A list's page, Today, Upcoming or tasks gathered from every list: the core's screen of it in this device's look, which is kept.
/// A new look is a new screen to the core; the old one stays until it's there, so nothing blinks.
@MainActor
@Observable
public final class Listing<Model: Viewed> {
  public private(set) var shown: Shown<Model> = .loading
  public private(set) var look: ListLook
  /// A page of tasks from every list as a board, while it's shown as one; nil until it's there.
  public private(set) var board: SmartBoard?
  /// Which board it can be; nil: none, or a list's.
  public let boards: SmartOf?
  /// Its filter left tasks out of what's shown.
  public private(set) var narrowed = false
  /// The parts folded on this device, by their keys.
  public private(set) var folded: Set<String>
  /// How wide its columns are while the slider is held, before that's kept.
  private var draggedWidth: Int?
  /// A list, which without a choice of its own is shown as this device's defaults say.
  public let isList: Bool
  @ObservationIgnored private let name: String
  @ObservationIgnored private let key: (ListLook) -> ScreenKey
  @ObservationIgnored private let hub: ScreenHub
  @ObservationIgnored private let kept: UserDefaults
  /// The one that's running.
  @ObservationIgnored private weak var screen: ScreenModel<Model>?

  private static var defaultView: String { "lists look" }
  private static var defaultColumnWidth: String { "board column width" }
  private static var foldedSubtasks: String { "folded subtasks" }

  private init(
    _ name: String, isList: Bool, boards: SmartOf? = nil, _ hub: ScreenHub, _ kept: UserDefaults,
    key: @escaping (ListLook) -> ScreenKey
  ) {
    self.name = name
    self.isList = isList
    self.boards = boards
    self.key = key
    self.hub = hub
    self.kept = kept
    look = Self.read(kept, "look \(name)") ?? ListLook()
    folded = Self.read(kept, "folded \(name)") ?? []
    look.defaultColumnWidth = Self.read(kept, Self.defaultColumnWidth)
    if isList {
      look.defaultView = Self.read(kept, Self.defaultView)
      look.foldedSubtasks = Self.read(kept, Self.foldedSubtasks) ?? []
    }
  }

  /// As a screen's `written`.
  public func written() async { await screen?.written() }

  /// Until it's cancelled: in a `.task(id:)` of the look.
  public func run() async {
    // Another page may have changed them since.
    let width: Int? = Self.read(kept, Self.defaultColumnWidth)
    if width != look.defaultColumnWidth { look.defaultColumnWidth = width }
    if isList {
      let now: JSON? = Self.read(kept, Self.defaultView)
      if now != look.defaultView { look.defaultView = now }
      let folded: [String] = Self.read(kept, Self.foldedSubtasks) ?? []
      if folded != look.foldedSubtasks { look.foldedSubtasks = folded }
    }
    let screen = ScreenModel<Model>(key(look), hub)
    self.screen = screen
    let narrowed = look.filter.on
    screen.onModel = { [weak self] in
      guard let self else { return }
      shown = .model($0)
      if self.narrowed != narrowed { self.narrowed = narrowed }
    }
    screen.onMissing = { [weak self] in self?.shown = .missing }
    guard let boards, look.board == true else {
      board = nil
      return await screen.run()
    }
    let columns = ScreenModel<SmartBoard>(.smartBoard(boards, look), hub)
    columns.onModel = { [weak self] in self?.board = $0 }
    async let laid: Void = columns.run()
    await screen.run()
    await laid
  }

  /// Shown as a board on this device.
  public var isBoard: Bool {
    get { boards != nil && look.board == true }
    set { change { $0.board = newValue ? true : nil } }
  }

  /// Those that apply to what's shown: a board has others to choose from.
  public var options: ListOptions? {
    isBoard ? board?.options ?? shown.model?.options : shown.model?.options
  }

  public var filter: ListFilter {
    get { look.filter }
    set { look.filter = newValue }
  }

  public var showsDone: Bool {
    get { look.done == true }
    set { change { $0.done = newValue } }
  }

  /// Finished tasks stay in their places.
  public var placesDone: Bool {
    get { look.donePlaced == true }
    set { change { $0.donePlaced = newValue ? true : nil } }
  }

  /// One of the view options (`sort`, `group`, `dir`, `lines`, `notes`, `overdue`), the others as
  /// they apply; nil: not chosen.
  public func choose(_ option: String, _ value: JSON?) {
    // What was chosen a moment ago may not be on the page yet.
    let notebook = (shown.model as? ListScreen)?.isNotebook == true
    let own = (look.notebook == true) == notebook ? look.view : nil
    guard case .object(var view)? = own ?? options?.view else { return }
    view[option] = value
    change {
      $0.view = .object(view)
      $0.notebook = notebook ? true : nil
    }
  }

  /// How wide a board's columns are, as `options` has it unless it was just changed.
  public func columnWidth(_ options: ListOptions) -> Int {
    draggedWidth ?? look.columnWidth ?? options.columnWidth
  }

  /// The columns follow the slider; `keepColumnWidth` writes it down.
  public func dragColumnWidth(_ width: Int) {
    let range = ListLook.columnWidths
    draggedWidth = min(max(width, range.lowerBound), range.upperBound)
  }

  public func keepColumnWidth() {
    guard let width = draggedWidth else { return }
    if width != look.columnWidth { change { $0.columnWidth = width } }
    draggedWidth = nil
  }

  public func fold(_ part: String) {
    folded.formSymmetricDifference([part])
    Self.write(kept, "folded \(name)", folded)
  }

  /// Shows a task's subtasks or puts them away, wherever its list is shown on this device.
  public func foldSubtasks(_ task: String) {
    var folded: [String] = Self.read(kept, Self.foldedSubtasks) ?? []
    if let at = folded.firstIndex(of: task) { folded.remove(at: at) } else { folded.append(task) }
    Self.write(kept, Self.foldedSubtasks, folded)
    look.foldedSubtasks = folded
  }

  /// As this device's defaults have it.
  public func reset() {
    let back = options?.reset
    change {
      $0.view = back
      $0.columnWidth = nil
      $0.notebook = nil
    }
  }

  /// This list's options from now on for every list that chose none.
  public func useForNewLists() {
    guard let view = shown.model?.options.view else { return }
    Self.write(kept, Self.defaultView, view)
    look.defaultView = view
    // Only a board shows its columns' width beside this button.
    guard isBoard || (shown.model as? ListScreen)?.isBoard == true, let width = look.columnWidth else { return }
    Self.write(kept, Self.defaultColumnWidth, width)
    look.defaultColumnWidth = width
  }

  private func change(_ edit: (inout ListLook) -> Void) {
    edit(&look)
    var own = look
    own.defaultView = nil
    own.defaultColumnWidth = nil
    Self.write(kept, "look \(name)", own)
  }

  private static func read<T: Decodable>(_ kept: UserDefaults, _ key: String) -> T? {
    kept.data(forKey: key).flatMap { try? JSONDecoder().decode(T.self, from: $0) }
  }
  private static func write(_ kept: UserDefaults, _ key: String, _ value: some Encodable) {
    kept.set(try? JSONEncoder().encode(value), forKey: key)
  }
}

/// A list's or an area's board, in the look its page has. A new look keeps the old board until it's
/// there.
@MainActor
@Observable
public final class BoardModel<Shown: Decodable & Sendable> {
  public private(set) var shown: Shown?
  @ObservationIgnored private let key: (ListLook) -> ScreenKey
  @ObservationIgnored private let hub: ScreenHub

  private init(_ hub: ScreenHub, key: @escaping (ListLook) -> ScreenKey) {
    self.key = key
    self.hub = hub
  }

  /// Until it's cancelled: in a `.task(id:)` of the look.
  public func run(_ look: ListLook) async {
    let screen = ScreenModel<Shown>(key(look), hub)
    screen.onModel = { [weak self] in self?.shown = $0 }
    await screen.run()
  }
}

extension BoardModel where Shown == Board {
  public convenience init(list id: String, _ hub: ScreenHub) {
    self.init(hub) { .board(id, $0) }
  }
}

extension BoardModel where Shown == AreaBoard {
  public convenience init(area id: String, _ hub: ScreenHub) {
    self.init(hub) { .areaBoard(id, $0) }
  }
}

extension Listing where Model == ListScreen {
  public convenience init(_ id: String, _ hub: ScreenHub, kept: UserDefaults = .standard) {
    self.init(id, isList: true, hub, kept) { .list(id, $0) }
  }
}

extension Listing where Model == Today {
  public convenience init(today hub: ScreenHub, kept: UserDefaults = .standard) {
    self.init("today", isList: false, boards: .today, hub, kept) { .view("today", $0) }
  }
}

extension Listing where Model == Gathered {
  public convenience init(_ what: Gathering, _ hub: ScreenHub, kept: UserDefaults = .standard) {
    self.init(
      what.name, isList: false, boards: what == .notes ? nil : .gathered(what), hub, kept
    ) { .gathered(what, $0) }
  }
}

extension Listing where Model == Upcoming {
  public convenience init(upcoming hub: ScreenHub, kept: UserDefaults = .standard) {
    self.init("upcoming", isList: false, boards: .upcoming, hub, kept) { .view("upcoming", $0) }
  }
}
