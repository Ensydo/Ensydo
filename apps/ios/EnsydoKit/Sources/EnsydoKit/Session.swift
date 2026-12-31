import EnsydoCore
import EnsydoShares
import Foundation
import Observation

/// Where a task is added from: it lands there (the core's `AddedFrom`).
public enum AddedFrom: Hashable, Sendable {
  case today
  case upcoming
  case list(String)
  /// The end of a section of a list.
  case section(String, list: String)
  /// A place in a list, where the plus was dragged to.
  case place(AddPlace, list: String)
  /// The same in a group of a page.
  indirect case group(AddGroup, beside: Beside?, of: AddedFrom)
  /// A tag's page: with the tag.
  case tag(String)
  /// Into the Inbox; Someday's put off.
  case anytime, someday
  /// Into the Inbox, as a note.
  case notes
  /// An area's page: into the Inbox.
  case area
  /// A day of the calendar: at the half hour `minute` is in, or the quarter nearest, or all day.
  case calendar(date: String, minute: Int?, quarter: Bool = false)
  case other

  var json: JSON {
    switch self {
    case .today: ["from": "today"]
    case .upcoming: ["from": "upcoming"]
    case .list(let id): ["from": "list", "id": .string(id)]
    case .section(let section, let list):
      ["from": "list", "id": .string(list), "place": ["section": .string(section)]]
    case .place(let place, let list): ["from": "list", "id": .string(list), "place": place.json]
    case .group(let group, let beside, let page):
      ["from": "group", "view": page.json, "group": group.json, "beside": beside?.json ?? .null]
    case .tag(let tag): ["from": "tag", "tag": .string(tag)]
    case .anytime: ["from": "anytime"]
    case .someday: ["from": "someday"]
    case .notes: ["from": "notes"]
    case .area: ["from": "area"]
    case .calendar(let date, let minute, let quarter):
      [
        "from": "calendar", "date": .string(date),
        "minute": minute.map { .int(Int64($0)) } ?? .null, "quarter": .bool(quarter),
      ]
    case .other: ["from": "other"]
    }
  }
}

/// What was just done and can be undone. The core picks what it says; the app has the words.
public struct Undoable: Hashable, Sendable {
  /// The number its Undo sends back.
  public let undo: Int64
  /// `batch` or `lists`.
  public let call: String
  /// `done`, `trashed`, `moved`, …
  public let kind: String
  /// Get started's only say something.
  public var canUndo: Bool {
    ![
      "startDone", "startLater", "guideDone", "guideDoneAway", "usageThanks", "usageClosed",
      "draftMoved", "draftDeleted", "crashed", "routineMoved",
      "routineLeft", "routineUnwatched", "routineInvited", "routineInviteFailed",
    ].contains(kind)
  }
  /// Of one task, its card shows the change: nothing is said.
  public var isSilent: Bool { count <= 1 && ["dated", "pinned", "prioritized"].contains(kind) }
  public let count: Int
  /// A repeating task that went on to its next date.
  public let movedOn: Bool
  /// Where moved tasks went: a list's name, unless it's the Inbox.
  public let list: String?
  public let inbox: Bool
  /// The list archived or deleted.
  public let name: String?
  /// Who was invited to a routine's list.
  public private(set) var names: [String] = []
  /// To the archive, not out of it.
  public let archived: Bool
  /// A repeating task's next date, once it moved on; the date a dropped one took.
  public let next: DateFact?
  /// The priority a dropped task took.
  public let level: Int
  /// What a list's copy came without: `done`, `comments`, `files`, `assignees`.
  public let left: [String]
  /// What tasks turned into: `note` or `task`.
  public let into: String?
  /// A routine's, which is taken back by what it was.
  public let routine: RoutineUndo?
  /// What the trash deletes for good once this has gone without an Undo.
  let purge: Purge?
  /// What a card lost, which comes back by itself.
  var lost: Lost?
  /// The one kept in Drafts just now.
  public private(set) var draft: String?
  /// Where the guide stood when it was skipped.
  var guide: JSON?
  /// The task restored to the Inbox, as its list is deleted: Show opens it there.
  public private(set) var restored: String?

  enum Lost: Hashable, Sendable {
    case comment(String)
    case file(String, item: String)
    case calendar(String)
    /// A line of a task's checklist.
    case line(String, task: String)
    /// A picture whose edited one has its place.
    case picture(String, edited: String, item: String)
    /// The same on the card of a task that isn't added yet.
    case staged(Picked, edited: Picked)
    /// `picture`, of a drawing.
    // @feature:attachments.drawing
    case drawing(String, edited: String, item: String)
  }

  /// It's about the card of a task that isn't added yet.
  public var isStaged: Bool { if case .staged = lost { true } else { false } }

  init(lost: Lost) {
    let kind =
      switch lost {
      case .comment: "commentDeleted"
      case .file: "fileRemoved"
      case .calendar: "calendarRemoved"
      case .line: "lineDeleted"
      case .staged(let old, _) where old.type == Drawing.type: "drawingSaved"
      case .picture, .staged: "pictureEdited"
      case .drawing: "drawingSaved"
      }
    self.init(kind: kind)
    self.lost = lost
  }

  init(kept: Drafts.Row) {
    self.init(kind: kept.fate.moved == true ? "draftMoved" : "draftDeleted", name: kept.title)
    draft = kept.id
  }

  init(kind: String, guide: JSON?) {
    self.init(kind: kind)
    self.guide = guide
  }

  init(kind: String, name: String? = nil, list: String? = nil, names: [String] = []) {
    self.kind = kind
    self.names = names
    self.name = name
    self.list = list
    undo = 0
    call = "card"
    count = 1
    (movedOn, inbox, archived) = (false, false, false)
    (next, into, routine, purge) = (nil, nil, nil, nil)
    left = []
    level = 0
  }

  enum Purge: Hashable, Sendable {
    case task(String)
    case list(String)

    var id: String {
      switch self {
      case .task(let id), .list(let id): id
      }
    }
  }

  init(purge: Purge) {
    self.purge = purge
    switch purge {
    case .task: kind = "taskPurged"
    case .list: kind = "listPurged"
    }
    undo = 0
    call = "history"
    count = 1
    (movedOn, inbox, archived) = (false, false, false)
    (list, name, next, into, routine) = (nil, nil, nil, nil, nil)
    left = []
    level = 0
  }

  init(routine: RoutineUndo, kind: String, name: String? = nil, archived: Bool = false) {
    self.routine = routine
    purge = nil
    self.kind = kind
    self.name = name
    self.archived = archived
    undo = 0
    call = "routine"
    count = 1
    (movedOn, inbox) = (false, false)
    (list, next, into) = (nil, nil, nil)
    left = []
    level = 0
  }

  /// A routine archived or deleted.
  static func routineSet(_ call: JSON) -> Self? {
    guard call["call"] == "routineSet", let id = call["id"]?.string,
      let set = call["undo"]?.present
    else { return nil }
    return Self(
      routine: .set(id: id, set), kind: set["set"] == "deleted" ? "trashed" : "archived",
      name: call["name"]?.string, archived: true)
  }

  /// A routine in another list, or out of one: nothing takes that back.
  static func routineMoved(_ call: JSON) -> Self? {
    guard call["call"] == "routineMoved", call["toast"]?.bool == true else { return nil }
    return Self(
      kind: "routineMoved", name: call["name"]?.string, list: call["listName"]?.string)
  }

  /// A category deleted.
  static func routineCategory(_ call: JSON) -> Self? {
    guard call["call"] == "routineCategory", let act = call["undo"]?.present else { return nil }
    return Self(routine: .category(act), kind: "categoryDeleted")
  }

  /// Someone else's routine that's gone from the user's.
  static func routineLeft(_ call: JSON) -> Self? {
    guard call["call"] == "routineLeft", call["left"]?.bool == true else { return nil }
    return Self(
      kind: call["watched"]?.bool == true ? "routineUnwatched" : "routineLeft",
      name: call["name"]?.string)
  }

  init?(call: JSON) {
    guard let u = call["undo"]?.present, let undo = u["undo"]?.int, let toast = u["toast"],
      let kind = toast["kind"]?.string
    else { return nil }
    self.undo = undo
    self.call = call["call"]?.string ?? "batch"
    self.kind = kind
    count = toast["count"]?.int.map(Int.init) ?? 1
    movedOn = toast["movedOn"]?.bool ?? false
    list = toast["list"]?.string
    inbox = toast["inbox"]?.bool ?? false
    name = toast["name"]?.string
    archived = toast["archived"]?.bool ?? false
    next = (toast["next"]?.present ?? toast["day"]?.present).flatMap {
      try? JSONDecoder().decode(DateFact.self, from: Data($0.text.utf8))
    }
    level = toast["level"]?.int.map(Int.init) ?? 0
    left = toast["left"]?.array?.compactMap(\.string) ?? []
    into = toast["into"]?.string
    routine = nil
    purge = nil
    if kind == "restoredToInbox" { restored = toast["task"]?.string }
  }
}

/// A change to a task's dates (the core's `when::Edit`).
public enum WhenEdit: Hashable, Sendable {
  /// A day of the menu's, `2026-12-22`.
  case quick(String, evening: Bool)
  case start(String)
  /// Nil: no deadline.
  case deadline(String?)
  /// `18:00`; nil: all day.
  case time(String?, ofDeadline: Bool)
  /// How many minutes it takes; nil: no length.
  case length(Int?)
  /// A length in words, `1h 15m`: nothing while it reads as none.
  case lengthTyped(String)
  /// All day, and no length.
  case clearTime
  case someday
  /// No start and not Someday; the deadline stays.
  case noStart
  /// Every date taken away.
  case clear
  case `repeat`(RepeatEdit)
  /// Minutes from the date's time, or from midnight of its day without one.
  case reminder(minutes: Double, on: Bool, ofDeadline: Bool)
  case clearReminders(ofDeadline: Bool)
  /// A date in words, `fri 3pm`: sets what it reads as.
  case typed(String)

  private static func which(_ deadline: Bool) -> JSON { deadline ? "deadline" : "start" }

  var fields: [String: JSON] {
    switch self {
    case .quick(let date, let evening):
      ["edit": "quick", "date": .string(date), "evening": .bool(evening)]
    case .start(let date): ["edit": "start", "date": .string(date)]
    case .deadline(let date): ["edit": "deadline", "date": JSON(date)]
    case .time(let time, let ofDeadline):
      ["edit": "time", "which": Self.which(ofDeadline), "time": JSON(time)]
    case .length(let minutes):
      ["edit": "length", "minutes": minutes.map { .int(Int64($0)) } ?? .null]
    case .lengthTyped(let text): ["edit": "lengthTyped", "text": .string(text)]
    case .clearTime: ["edit": "clearTime"]
    case .someday: ["edit": "someday"]
    case .noStart: ["edit": "noStart"]
    case .clear: ["edit": "clear"]
    case .repeat(let change): ["edit": "repeat", "change": .object(change.fields)]
    case .reminder(let minutes, let on, let ofDeadline):
      [
        "edit": "reminder", "which": Self.which(ofDeadline), "minutes": .int(Int64(minutes)),
        "on": .bool(on),
      ]
    case .clearReminders(let ofDeadline):
      ["edit": "clearReminders", "which": Self.which(ofDeadline)]
    case .typed(let text): ["edit": "typed", "text": .string(text)]
    }
  }
}

/// A change to a task's repeat rule (the core's `RepeatEdit`).
public enum RepeatEdit: Hashable, Sendable {
  /// Nil: it doesn't repeat.
  case unit(RepeatFacts.Unit?)
  /// Every one of the unit, or every weekday, and nothing of the rule before it.
  case plain(RepeatFacts.Unit, workdays: Bool)
  /// Every day, or Monday to Friday.
  case daily(workdays: Bool)
  /// A weekday on or off, 0 Sunday … 6 Saturday.
  case day(Int)
  /// The month's last day, or the start's.
  case last(Bool)
  /// Every one more or one fewer.
  case step(Int)
  case fromDone(Bool)
  case end(RepeatFacts.End)
  case until(String)
  case left(Int)
  case paused(Bool)

  var fields: [String: JSON] {
    switch self {
    case .unit(let unit): ["edit": "unit", "unit": .string(unit?.rawValue ?? "none")]
    case .plain(let unit, let workdays):
      ["edit": "plain", "unit": .string(unit.rawValue), "workdays": .bool(workdays)]
    case .daily(let workdays): ["edit": "daily", "workdays": .bool(workdays)]
    case .day(let day): ["edit": "day", "day": .int(Int64(day))]
    case .last(let on): ["edit": "last", "on": .bool(on)]
    case .step(let by): ["edit": "step", "by": .int(Int64(by))]
    case .fromDone(let on): ["edit": "fromDone", "on": .bool(on)]
    case .end(let end): ["edit": "end", "end": .string(end.rawValue)]
    case .until(let date): ["edit": "until", "date": .string(date)]
    case .left(let count): ["edit": "left", "count": .int(Int64(count))]
    case .paused(let on): ["edit": "paused", "on": .bool(on)]
    }
  }
}

/// A change to a task's checklist (the core's `checklist` events).
public enum ChecklistEdit: Hashable, Sendable {
  /// The notes become a checklist, or go back to notes. Only a checklist takes lines.
  case mode(Bool)
  case add(String)
  case tick(line: String, done: Bool)
  case edit(line: String, text: String)
  /// To place `to` among the open ones.
  case move(line: String, to: Int)
  case delete(line: String)

  var event: String {
    switch self {
    case .mode: "mode"
    case .add: "add"
    case .tick: "tick"
    case .edit: "edit"
    case .move: "move"
    case .delete: "delete"
    }
  }

  var fields: [String: JSON] {
    switch self {
    case .mode(let on): ["on": .bool(on)]
    case .add(let text): ["text": .string(text)]
    case .tick(let line, let done): ["line": .string(line), "done": .bool(done)]
    case .edit(let line, let text): ["line": .string(line), "text": .string(text)]
    case .move(let line, let to): ["line": .string(line), "to": .int(Int64(to))]
    case .delete(let line): ["line": .string(line)]
    }
  }
}

/// How dates and words are read and told (the core's `screens start`).
public struct Locality: Hashable, Sendable {
  public var zone: String
  public var language: String
  public var dayFirst: Bool
  /// 0 is Sunday.
  public var weekStartsOn: Int64
  public var inboxName: String

  public init(zone: String, language: String, dayFirst: Bool, weekStartsOn: Int64, inboxName: String)
  {
    self.zone = zone
    self.language = language
    self.dayFirst = dayFirst
    self.weekStartsOn = weekStartsOn
    self.inboxName = inboxName
  }

  public static var current: Locality {
    let locale = Locale.current
    let order = DateFormatter.dateFormat(fromTemplate: "dM", options: 0, locale: locale) ?? "d/M"
    // The core reads English and German.
    let german = locale.language.languageCode?.identifier == "de"
    return Locality(
      zone: TimeZone.current.identifier, language: german ? "de" : "en",
      dayFirst: (order.firstIndex(of: "d") ?? order.startIndex)
        < (order.firstIndex(of: "M") ?? order.endIndex),
      weekStartsOn: Int64(Calendar.current.firstWeekday - 1), inboxName: german ? "Eingang" : "Inbox")
  }
}

/// The app over one profile's core: opens it, starts local mode, sends what the user does. Views
/// read the core's screens through `hub`.
@MainActor
@Observable
public final class Session {
  public enum Phase: Equatable, Sendable {
    case opening
    /// No profile on this device yet.
    case welcome
    case open
    /// The profile is there but didn't open: its data is kept.
    case failed(String)
  }

  public internal(set) var phase: Phase = .opening {
    didSet { if phase != oldValue { offerShares() } }
  }
  /// The last thing done that can be undone.
  public internal(set) var undoable: Undoable? {
    didSet {
      if let purge = oldValue?.purge, purge != undoable?.purge { commit(purge) }
      if case .staged(let old, _) = oldValue?.lost, undoable?.lost != oldValue?.lost,
        newTask?.files.contains(old) != true
      {
        files.letGo([old])
      }
    }
  }
  /// The one whose picture was edited last.
  @ObservationIgnored weak var newTask: NewTask?
  /// What the trash doesn't show: about to be deleted for good.
  public private(set) var purging: Set<String> = []
  /// What a tap on a routine asks before it's written: a sheet over any page.
  public var routineAsk: RoutineAsk?
  /// What a routine's Share asks before an invitation goes out, one after the other: a sheet over
  /// any page too, as the one it was shared from is gone when the routine moved.
  public private(set) var shareAsks: [RoutineShareAsk] = []
  /// A write that failed, for the user to read.
  public var problem: String?
  /// Reads the pages of links for their titles.
  @ObservationIgnored var pages = LinkTitles()
  /// The task just made of something shared from another app, for its card to open.
  public var sharedIn: String?
  /// A list that moved out of a shared area but couldn't be taken from its people: they have it
  /// still.
  public var stillShared: StillShared?
  public struct StillShared: Hashable, Sendable {
    public let list: String
    /// Some of them are in a list inside it; else the server wasn't reached.
    public let inside: Bool
  }

  @ObservationIgnored public let hub: ScreenHub
  /// The files on their way and the ones opened, of the profile that's open.
  public private(set) var files: Files { didSet { files.onBusy = onTransfers } }
  /// Where the core's names for them lead; nil before a profile opens.
  @ObservationIgnored private(set) var transfers: Transfers?
  /// Told when files start being sent and when none is any more: iOS gives an app that's left a
  /// little time when it's asked for.
  @ObservationIgnored public var onTransfers: (@MainActor (Bool) -> Void)? {
    didSet { files.onBusy = onTransfers }
  }
  /// What was opened and searched for last here.
  @ObservationIgnored public private(set) lazy var recents = Recents(keys)
  /// The folder the daily backups go to (`BackupFolder.swift`).
  @ObservationIgnored public let backups = BackupFolder()
  /// Told as `onTransfers`, when a backup into the folder begins and ends.
  @ObservationIgnored public var onBackup: (@MainActor (Bool) -> Void)?
  @ObservationIgnored public private(set) lazy var sharing = Sharing { [weak self] in
    self?.sent($0, $1) ?? false
  }
  @ObservationIgnored public private(set) lazy var answering = Answering(sharing)
  @ObservationIgnored public private(set) lazy var first = FirstSteps(
    hub,
    allowed: reminders.map { reminders in { @MainActor in await reminders.allowed(asking: $0) } },
    toast: { [weak self] in self?.say($0) },
    send: { [weak self] in self?.send("settings", $0, $1) })
  @ObservationIgnored public private(set) lazy var guide = Guide(
    hub, toast: { [weak self] in self?.say($0) },
    send: { [weak self] in
      guard let self else { return }
      send("guide", $0, $1.merging(["now": now]) { $1 })
    })
  @ObservationIgnored public private(set) lazy var tips = Tips { [weak self] in
    guard let self else { return }
    send("tips", $0, $1.merging(["now": now]) { $1 })
  }
  @ObservationIgnored public private(set) lazy var importer = Importer(
    now: { [weak self] in self?.now ?? 0 },
    read: { [weak self] reader, input in
      guard let driver = self?.driver else { return nil }
      return await Task.detached(priority: .userInitiated) {
        driver.read(reader, input).map { Data($0.utf8) }
      }.value
    },
    start: { [weak self] in await self?.run($0, call: "import") ?? Self.closed },
    imported: { [weak self] in self?.send("settings", "startDone", ["ids": ["import"]]) },
    ask: todoist)
  @ObservationIgnored public private(set) lazy var feedback = Feedback(
    send: { [weak self] in self?.tellFeedback($0, $1) },
    run: { @MainActor [weak self] in
      guard let self else { return Self.closed }
      return await run(.object(feedbackEvent("send", $0)), call: "feedback")
    })
  /// Asking a model of the person's own about their tasks, and what it suggests.
  @ObservationIgnored public private(set) lazy var ask = Ask()
  /// Finding tasks by what they're about, with a model on this phone.
  @ObservationIgnored public let meaning = MeaningModel()
  /// The server that takes feedback, wherever this app syncs.
  @ObservationIgnored public var feedbackServer = "https://app.ensydo.com"
  /// `Files.paints`, set before anything opens.
  @ObservationIgnored public var paints: PicturePainter = { _, _, _, _ in throw LocalFileError() }
  /// The system's passkey sheet; nil: none here. Set before the session starts.
  @ObservationIgnored public var passkeySheet: (any PasskeySheet)?
  /// How a server that isn't the account's is reached: never with the account's login.
  @ObservationIgnored public var elsewhere: @Sendable (URL) -> any Transport = {
    Http(server: $0, token: nil)
  }
  /// How Todoist is asked; the tests have their own.
  @ObservationIgnored var todoist: Todoist.Ask = Todoist.online
  /// The places, on show for as long as the session: the core adds a task to a list it has read.
  public let browse: ScreenModel<Browse>
  @ObservationIgnored private var browsing: Task<Void, Never>?
  /// The synced settings, on show for as long as the session: every page tells times by them.
  public let settings: ScreenModel<Settings>
  @ObservationIgnored private var setting: Task<Void, Never>?
  /// What was kept of tasks gone elsewhere, on show for as long as the session: Browse has a row
  /// for it once there is some, and a new one is told.
  public let drafts: ScreenModel<Drafts>
  @ObservationIgnored private var drafting: Task<Void, Never>?
  @ObservationIgnored private lazy var draftWatch = DraftWatch { [weak self] in
    self?.say(Undoable(kept: $0))
  }
  /// The lists others offer, on show for as long as an account is: meanwhile the core keeps the
  /// account's side of sharing going (its public key on the server, without which nobody can invite
  /// it, and the keys of its lists).
  public let invitations: ScreenModel<Invitations>
  @ObservationIgnored private var inviting: Task<Void, Never>?
  /// Others' changes in shared lists, and the user's own from other devices, as they come in.
  @ObservationIgnored public private(set) lazy var news = NewsDesk(
    hub, center: newsCenter, inView: { [weak self] in self?.onScreen ?? false },
    send: { [weak self] in self?.send("screens", $0, $1) })
  @ObservationIgnored private let newsCenter: (any NoticeCenter)?
  @ObservationIgnored private var newsing: Task<Void, Never>?
  /// The reminders to come, on show for as long as the session too.
  @ObservationIgnored private let alarms: ScreenModel<Alarms>
  @ObservationIgnored private var alarming: Task<Void, Never>?
  @ObservationIgnored private var fronting: Task<Void, Never>?
  private struct Front: Decodable, Sendable {}
  @ObservationIgnored let reminders: Reminders?
  @ObservationIgnored let keys: any KeyStore
  @ObservationIgnored let folder: URL
  /// What other apps shared; nil without an App Group.
  @ObservationIgnored var shares: SharedInbox?
  @ObservationIgnored var takingShared = false
  /// Something was shared that `takeShared` couldn't take in just then.
  @ObservationIgnored var sharedDue = false
  /// Read again when the app comes back: a flight or the settings change it.
  @ObservationIgnored private let locality: @Sendable () -> Locality
  /// What the core was told last, and for whom.
  @ObservationIgnored private var told: (locality: Locality, me: String)?
  @ObservationIgnored let clock: @Sendable () -> Date
  @ObservationIgnored private let calendars: any CalendarNet
  @ObservationIgnored private(set) var driver: Driver?
  var kept: Profile?
  /// The profile from this device that waits to go into an account (`LocalMove.swift`).
  var aside: Aside?
  /// The stores here that have no key, the newest first (LostStores.swift).
  public internal(set) var lost: [LostStore] = []
  public internal(set) var lostSaid: LostSaid?
  /// How often a log-in tried one in vain.
  @ObservationIgnored var tries: [String: Int] = [:]
  /// Profiles whose login the server ended, the newest last (`EndedLogin.swift`).
  var ended: [Profile] = []
  /// Of an address that logged in, the stores that turned out to be another account's.
  @ObservationIgnored var notTheirs: [String: Set<String>] = [:]
  /// What the user has to answer about it before the account opens.
  public internal(set) var localTasks: LocalTasks?
  @ObservationIgnored var settling: Task<Settled, Never>?
  @ObservationIgnored var settled: ContinuousClock.Instant?
  /// The next try of a move that waits, and the pause after it, in seconds.
  @ObservationIgnored var goingOn: Task<Void, Never>?
  @ObservationIgnored var settlePause = 1.0
  @ObservationIgnored var pending: Pending?
  /// A log-in waits for its code or its recovery key, with its store open.
  var loginWaits: Bool { pending != nil }
  /// A sign-in is asking the server.
  public internal(set) var signingIn = false
  /// How the last sync went: `idle`, `syncing`, `offline`, `error`.
  /// Not `idle` before a sync has worked: that says everything is on the server.
  public private(set) var syncStatus = "syncing"
  /// What keeps some changes from the server though the sync goes through, or all of them.
  public private(set) var syncLimit: SyncLimit?
  /// The one whose notice was closed. It stays closed while syncs keep running into it; only
  /// another one shows again.
  private var closedLimit: SyncLimit?
  /// What the notice on the pages is about.
  public var syncNotice: SyncLimit? { syncLimit == closedLimit ? nil : syncLimit }
  public func closeSyncNotice() { closedLimit = syncLimit }
  /// While this device's first sync is on: the records it brought so far.
  // @feature:sync.first-sync
  public private(set) var firstSync: Int?
  /// The server doesn't know this device's login any more (ended from another device, or run out):
  /// the app locks itself (`lockSoon`), and what's on the device stays for the next log-in.
  public private(set) var sessionEnded = false
  /// The app is about to lock: its pages go first, so that what's typed in them is written.
  public internal(set) var locking = false
  @ObservationIgnored var locker: Task<Void, Never>?
  /// The forms with text that's nowhere else (`Unsaved.swift`).
  @ObservationIgnored var unsavedForms: Set<UUID> = []
  @ObservationIgnored var unadded: [Unadded] = []
  /// By store.
  @ObservationIgnored var unsent: [String: Unsent] = [:]
  /// The profile is on its way out: nothing else may take it there too.
  @ObservationIgnored var lettingGo = false
  /// The sync that's running left something out.
  @ObservationIgnored private var leftOut = false
  /// The server's event stream is up: another device's changes come at once.
  var listening: Bool { poll?.live == true }
  @ObservationIgnored private var poll: SyncPoll?
  /// Tells `poll` when another device pushed; open while the app is on screen.
  @ObservationIgnored private(set) var stream: SyncStream?
  @ObservationIgnored private var http: Http?
  /// On screen: false until a window says so (a notification's button starts the app without one).
  @ObservationIgnored private(set) var onScreen = false
  @ObservationIgnored private var pushing: Task<Void, Never>?
  /// When the next calendar by link is to be fetched (ms), and the wait for it.
  @ObservationIgnored private var calendarDue: Int64?
  @ObservationIgnored private var waking: Task<Void, Never>?
  @ObservationIgnored private var hasInbox = false
  @ObservationIgnored private var makingInbox: Task<Void, Never>?
  /// The last one that makes a list: the next waits for it (`make`).
  @ObservationIgnored private var making: Task<Note, Never>?
  /// Counts the cores opened: which one a note is from.
  @ObservationIgnored private(set) var opened = 0
  /// Who waits for a call's end, in the order asked: the core ends calls of a kind in that order.
  @ObservationIgnored private var waiting: [String: [Waiter]] = [:]
  private struct Waiter {
    let id = UUID()
    /// Whether an answer can be its own: the core names the call, not the event.
    let fits: (JSON) -> Bool
    let continuation: CheckedContinuation<Note, Never>
  }
  /// The Keychain couldn't be read at the start.
  @ObservationIgnored private var locked = false
  /// Every window asks for the start; the first one does it.
  @ObservationIgnored private var starting: Task<Void, Never>?

  /// The profile's name in `keys`.
  static let profile = "profile"
  /// The profile of a sign-in under way, so a start after a crash knows its store is nobody's.
  private static let unfinished = "unfinished"

  /// What the device keeps of its profile, in the Keychain. A field added later must be optional:
  /// what's kept already is read without it.
  struct Profile: Codable {
    /// The store's file name, without its ending. Not the user's id: a sign-in needs the store
    /// before it has one.
    var store = UUID().uuidString.lowercased()
    /// A random UUID in local mode, the account's with one.
    var userId = UUID().uuidString.lowercased()
    /// The account's server and session; none in local mode.
    var server: URL?
    var token: String?
    /// What it was signed in with.
    var email: String?
    /// Opens the store.
    let storageKey: String
    /// Its first start went through. Until then a start does it again: the core keeps what's there.
    var begun = false
    /// The account's recovery key was shown and not typed in again: the user may not have it.
    var recoveryUnsaved: Bool?
  }

  /// `group`: the container shared with the share extension.
  public init(
    keys: any KeyStore, folder: URL, locality: @autoclosure @escaping @Sendable () -> Locality = .current,
    clock: @escaping @Sendable () -> Date = { Date() }, notices: (any NoticeCenter)? = nil,
    calendars: any CalendarNet = CalendarHttp(), group: URL? = nil
  ) {
    self.keys = keys
    self.folder = folder
    shares = group.map(SharedInbox.init(container:))
    self.locality = locality
    self.clock = clock
    self.calendars = calendars
    hub = ScreenHub()
    // Until a profile opens and brings its own.
    let none = folder.appendingPathComponent("none")
    files = Files(folder: none, taken: none, clock: clock) { _ in false }
    browse = ScreenModel(.browse, hub)
    settings = ScreenModel(.settings, hub)
    drafts = ScreenModel(.drafts, hub)
    invitations = ScreenModel(.page(.invitations), hub)
    alarms = ScreenModel(.alarms, hub)
    newsCenter = notices
    reminders = notices.map { 
      Reminders(
        center: $0, clock: clock, zone: { TimeZone(identifier: locality().zone) ?? .current })
    }
    alarms.onModel = { [reminders] in reminders?.show($0) }
    drafts.onModel = { [weak self] in self?.draftWatch.look($0) }
    browse.onModel = { [weak self] in
      guard let self, $0.inbox != nil, self.sharedDue else { return }
      Task { await self.takeShared() }
    }
  }

  var now: JSON { .int(Int64(clock().timeIntervalSince1970 * 1000)) }

  /// The app started: opens the profile it has, else asks how to begin. No server is waited for.
  public func start() async {
    if locked {
      // A notification's button started the app before the phone was unlocked: again now.
      locked = false
      starting = nil
      phase = .opening
    }
    let task = starting ?? Task { await self.firstStart() }
    starting = task
    await task.value
  }

  private func firstStart() async {
    guard phase == .opening else { return }
    await openKept()
    if phase == .welcome {
      let waiting = ended.map(\.store) + [aside?.profile.store].compactMap { $0 }
      recents.tidy(
        but: Set(
          waiting.filter {
            FileManager.default.fileExists(atPath: folder.appendingPathComponent("\($0).db").path)
          }))
    }
    // The app was stopped in a sign-out, or its files are gone.
    if phase == .welcome, ended.isEmpty { await reminders?.clear() }
  }

  private func openKept() async {
    // A backup picked, and the app stopped before its restore ended.
    Files.sweep(restoring)
    do {
      try readEnded()
      if let left = try keys.read(Self.unfinished) {
        let mine = try keys.read(Self.profile).map { try JSONDecoder().decode(Profile.self, from: $0) }
        // The same store in both: it was signed in, and stopped before this was cleared.
        if let p = try? JSONDecoder().decode(Profile.self, from: left), p.store != mine?.store,
          !ended.contains(where: { $0.store == p.store })
        {
          remove(p)
        }
        try keys.delete(Self.unfinished)
      }
      try readAside()
      guard let kept = try keys.read(Self.profile) ?? asideAsProfile() else {
        // A store without its key: a backup restored to another phone. Said, not passed over.
        readLost()
        phase = lost.allSatisfy(\.aside) ? .welcome : .failed(Self.noKey)
        return
      }
      let profile = try JSONDecoder().decode(Profile.self, from: kept)
      // iOS keeps the Keychain of an app that was deleted, but not its files: installed again, the
      // old key opens nothing.
      guard FileManager.default.fileExists(atPath: store(profile).path) else {
        readLost()
        phase = lost.allSatisfy(\.aside) ? .welcome : .failed(Self.noKey)
        return
      }
      let leaving = try keys.read(Self.leaving) == Data(profile.store.utf8)
      // The server ended it, and the app was stopped before it could lock.
      let over = try keys.read(Self.over) == Data(profile.store.utf8)
      locking = over
      defer { locking = false }
      do {
        try await open(profile)
        if over, await letGo(profile) { return }
        if leaving { try? keys.delete(Self.leaving) }
        // Stopped before the core let go of it, or right after it logged in again.
        forgetEnded(profile.store)
      } catch let shut as Failure
        where shut.isLocked && ended.contains(where: { $0.store == profile.store })
      {
        // Stopped once the core had let go of it.
        toLogIn()
      } catch let shut as Failure where shut.isLocked && leaving {
        // Stopped in a log-out or a deletion, once the core had emptied the store.
        await gone(profile)
      } catch Failure.refused where profile.server != nil {
        // Its keys don't open here any more, and the server doesn't know the login: as an ended one.
        guard await letGo(profile) else { throw Failure.locked }
      }
    } catch {
      close()
      locked = error is KeyStoreError
      phase = .failed(Self.name(error))
    }
  }

  /// Why a store on this device can't be read: its key never leaves the phone it was made on.
  public static let noKey = "no key"

  /// Get started without an account: a profile on this device only.
  public func startLocal() async {
    guard phase == .welcome, !signingIn else { return }
    if aside != nil { return await resumeLocal() }
    phase = .opening
    do {
      let profile = Profile(storageKey: try newStorageKey(seed: Self.random32()))
      // The key first: a store without it could never be opened again.
      try keep(profile)
      try await open(profile)
    } catch {
      close()
      phase = .failed(Self.name(error))
    }
  }

  /// The start screen's restore: a new profile on this device with what's in a backup. Until all of
  /// it is in, nothing is kept: one that fails, or that the app is stopped in, leaves the start
  /// screen as it was, and the backup's file isn't touched.
  // @feature:backup.restore
  public func startLocal(from backup: PickedBackup, recoveryKey: String) async
    -> Result<Restored, AccountError>
  {
    guard phase == .welcome, !signingIn, aside == nil else {
      return .failure(AccountError("busy"))
    }
    signingIn = true
    defer { signingIn = false }
    var made: Profile?
    do {
      let profile = Profile(storageKey: try newStorageKey(seed: Self.random32()))
      try keys.write(Self.unfinished, JSONEncoder().encode(profile))
      made = profile
      driver = try await makeDriver(profile, NoServer())
      let head = try await unpack(backup)
      try await account(
        "openBackup",
        [
          "userId": .string(profile.userId), "manifest": .string(head.manifest),
          "records": .string(head.records), "recoveryKey": .string(recoveryKey),
        ]).get()
      show(profile)
      var restored = Restored()
      try await ready(profile, firstSync: false) {
        restored = try await self.merge(backup, head, recoveryKey: recoveryKey, account: false)
      }
      try? keys.delete(Self.unfinished)
      return .success(restored)
    } catch {
      close()
      kept = nil
      if let made { remove(made) }
      try? keys.delete(Self.profile)
      try? keys.delete(Self.unfinished)
      let code = (error as? AccountError)?.code ?? Self.name(error)
      return .failure(AccountError(error is BackupZip.NotABackup ? "not_a_backup" : code))
    }
  }

  // MARK: With an account

  public enum SignIn: Hashable, Sendable {
    case signedIn
    /// The code from the authenticator app comes next (`signIn(code:)`).
    case twoStep
    /// The server mailed a code to the address: it comes next (`signUp(…, code:)`).
    case mailedCode
    /// The password signed in but doesn't open the data: the recovery key does, or another device
    /// (`unlock(recoveryKey:)`, `askLink()`). `reset`: the password was set anew by the server's
    /// admin, else a passphrase from before still wraps the data's key.
    case needsRecoveryKey(reset: Bool)
    /// The core's word for it: `invalid_credentials`, `unreachable`, …
    case failed(String)
  }

  /// A sign-in under way: its profile isn't kept before the server said yes.
  struct Pending {
    var profile: Profile
    let http: Http
    /// Empty until the browser says whose account it is (BrowserSignIn.swift).
    var email: String
    var challenge: String?
    /// The server let it in, and the recovery key or another device is asked for: it goes on
    /// until it's cancelled.
    var waits = false
    /// Its store was here already, from a login that ended: never deleted with the sign-in.
    var again = false
    /// It's for a new password, set with this link.
    var reset: PasswordReset?
    /// The new password was sent, and no answer came.
    var resetUnheard = false
  }

  /// The store of a login that ended which a sign-in may go on with.
  enum Again {
    case no
    /// Its address may have changed since: the core refuses another account's.
    case sameServer
    case sameAddress
  }

  /// What setting a new password ended, until the user has read it.
  public internal(set) var revoked: Revoked?
  /// Of a reset whose log-in is still to come: whose, and what it ended.
  @ObservationIgnored var revokedLater: (email: String, what: Revoked)?

  /// A new account's recovery key, to show once: here only until the user has it
  /// (`keptRecoveryKey`), on no disk.
  public private(set) var newRecoveryKey: String?
  /// The user typed it in again: they have it.
  public func keptRecoveryKey() {
    newRecoveryKey = nil
    guard var profile = kept, profile.recoveryUnsaved == true else { return }
    profile.recoveryUnsaved = nil
    // Not written: asked again at the next start, which is the safe way round.
    try? keep(profile)
  }
  /// The account was made here, and its recovery key was never typed in again.
  public var recoveryUnsaved: Bool { kept?.recoveryUnsaved == true }

  /// The account signs in with `address` from now on: what asks for its password names it.
  func readdress(_ address: String) {
    guard var profile = kept, let server = profile.server, !address.isEmpty,
      profile.email?.lowercased() != address.lowercased()
    else { return }
    // The server knows this device by it at the next sign-in too.
    if let old = profile.email, let device = try? keys.read(Self.device(old, server)) {
      try? keys.write(Self.device(address, server), device)
    }
    profile.email = address
    // Not written: the server's next word on the address says it again.
    do { try keep(profile) } catch { kept = profile }
  }

  /// It's time to ask whether the user still has the recovery key.
  // @feature:backup.recovery-key-check
  public internal(set) var recoveryCheckDue = false
  @ObservationIgnored private var recoveryAsked = false
  /// The crash still to be told of.
  // @feature:feedback.crash-report
  public internal(set) var crash: Crash?
  /// Its report, offered while its card shows, and where that is.
  public internal(set) var crashReport: CrashReport?
  /// The one already sent without asking.
  @ObservationIgnored var sentCrash: Crash?
  /// Told before a report goes by itself: the crash isn't to be kept for another start.
  @ObservationIgnored public var crashSent: () -> Void = {}
  /// Send report was tapped: its sheet opens over the page in front.
  public var crashAsk: CrashReport?

  /// It's time to ask whether this device may send anonymous usage statistics.
  // @feature:onboarding.usage-stats-offer
  public internal(set) var usageOffered = false

  /// The account's plan, once the core said; nil without a server that has them.
  // @feature:billing.plan
  public internal(set) var plan: Plan?
  // @feature:billing.trial
  public internal(set) var trialStart = TrialStart.idle
  /// The day the server's copy goes, before which this device has every file (`holdFiles`).
  @ObservationIgnored var filesHeld: String?
  @ObservationIgnored var holding = false
  @ObservationIgnored var holdAgain = Date.distantPast
  @ObservationIgnored var filesGoAgain = false

  /// Signs in and brings the account's data to this device. The password goes to the core and
  /// nowhere else; the server gets keys derived from it.
  public func signIn(server: URL, email: String, password: String) async -> SignIn {
    guard phase == .welcome, !signingIn else { return .failed("busy") }
    signingIn = true
    defer { signingIn = false }
    while true {
      if let problem = await prepare(server, email, again: .sameServer) { return .failed(problem) }
      let email = pending?.email ?? ""
      let store = pending?.profile.store ?? ""
      let device = (try? keys.read(Self.device(email, server))).flatMap { $0 }
      let end = await signedIn(
        run(
          [
            "feature": "account", "event": "signIn", "now": now, "email": .string(email),
            "password": .string(password),
            "device": JSON(device.map { String(decoding: $0, as: UTF8.self) }),
          ], call: "signIn"))
      // Another account's data waits in that store: once more without it.
      guard end == .failed("bound"), notTheirs[email.lowercased()]?.contains(store) == true else {
        return end
      }
    }
  }

  /// Makes an account on a server that takes sign-ups, and signs in. A server that mails sends a
  /// code to the address first (`.mailedCode`): the same again with it. Not to the one an
  /// invitation came to, which is proven by that.
  // @feature:account.sign-up
  public func signUp(
    server: URL, email: String, password: String, code: String? = nil, invitation: Invitation? = nil
  ) async -> SignIn {
    guard phase == .welcome, !signingIn else { return .failed("busy") }
    signingIn = true
    defer { signingIn = false }
    if code == nil || pending == nil {
      if let problem = await prepare(server, email) { return .failed(problem) }
    }
    guard let p = pending else { return .failed("closed") }
    let language = JSON.string(locality().language)
    // Told to the server it came from only.
    let invited = invitation.flatMap { $0.server == p.profile.server ? $0 : nil }
    let invite = JSON(invited?.token)
    func make() async -> Note {
      await run(
        [
          "feature": "account", "event": "signUp", "now": now, "email": .string(p.email),
          "password": .string(password), "locale": language, "invite": invite,
          "code": JSON(code.map { $0.filter { !$0.isWhitespace } }),
        ], call: "signUp")
    }
    if code == nil {
      // The setup link's has no address, and is the operator's own.
      if let invited, invited.email.isEmpty || invited.email.lowercased() == p.email.lowercased() {
        let end = await make()
        guard case .account(_, let result) = end, result["code"] == "code_required" else {
          return await signedIn(end)
        }
      }
      let asked = await run(
        [
          "feature": "account", "event": "signUpCode", "now": now, "email": .string(p.email),
          "locale": language, "invite": invite,
        ], call: "signUpCode")
      guard case .account(_, let result) = asked, result["outcome"] == "codeSent" else {
        return await signedIn(asked)
      }
      if result["sent"]?.bool == true { return .mailedCode }
    }
    return await signedIn(make())
  }

  /// Reads an invitation's link and asks its server whose it is: `not_an_invitation`,
  /// `invalid_invite` (used, expired or withdrawn), `unreachable`, …
  // @feature:account.sign-up-invite-only
  public func invitation(_ text: String) async -> Result<Invitation, AccountError> {
    guard phase == .welcome, !signingIn else { return .failure(AccountError("busy")) }
    let links = text.split(whereSeparator: \.isWhitespace).lazy.compactMap { joinLink(url: String($0)) }
    guard let link = links.first, let server = URL(string: link.server) else {
      return .failure(AccountError("not_an_invitation"))
    }
    signingIn = true
    defer { signingIn = false }
    if let problem = await prepare(server, "") { return .failure(AccountError(problem)) }
    defer { dropPending() }
    let end = await run(
      ["feature": "account", "event": "invitation", "now": now, "token": .string(link.token)],
      call: "invitation")
    guard case .account(_, let result) = end else { return .failure(AccountError("closed")) }
    guard result["outcome"] == "invitation" else {
      return .failure(AccountError(result["code"]?.string ?? "failed"))
    }
    guard let told = result["invitation"], let email = told["email"]?.string else {
      return .failure(AccountError("invalid_invite"))
    }
    return .success(
      Invitation(
        server: server, from: told["from"]?.string.flatMap { $0.isEmpty ? nil : $0 }, email: email,
        token: link.token))
  }

  /// Mails a link to set a new password; nil when the server took it, else the core's word for
  /// what went wrong.
  // @feature:account.forgot-password
  public func forgotPassword(server: URL, email: String) async -> String? {
    guard phase == .welcome, !signingIn else { return "busy" }
    signingIn = true
    defer { signingIn = false }
    if let problem = await prepare(server, email) { return problem }
    defer { dropPending() }
    let end = await run(
      [
        "feature": "account", "event": "forgotPassword", "now": now,
        "email": .string(pending?.email ?? ""), "locale": .string(locality().language),
      ], call: "forgotPassword")
    guard case .account(_, let result) = end else { return "closed" }
    return result["outcome"] == "resetMailed" ? nil : result["code"]?.string ?? "failed"
  }

  /// A store and a core for a sign-in to begin with; what went wrong, if they couldn't be made.
  /// `again`: with the store of this account's login that ended, if there is one.
  func prepare(_ server: URL, _ email: String, again: Again = .no) async -> String? {
    dropPending()
    guard Http.allowed(server) else { return "plain_http" }
    let email = email.trimmingCharacters(in: .whitespacesAndNewlines)
    do {
      let waiting = waitingStore(for: server, email, again)
      // The browser says only later whose account it is: the next one may be theirs.
      if waiting == nil, email.isEmpty { notTheirs[""] = nil }
      let http = Http(server: server, token: nil)
      let profile: Profile
      if let waiting {
        profile = waiting
      } else {
        profile = Profile(server: server, storageKey: try newStorageKey(seed: Self.random32()))
        try keys.write(Self.unfinished, JSONEncoder().encode(profile))
      }
      pending = Pending(profile: profile, http: http, email: email, again: waiting != nil)
      do { driver = try await makeDriver(profile, http) } catch {
        // The waiting store can't be opened: the log-in begins an empty one, and it stays.
        guard waiting != nil else { throw error }
        log("a waiting store doesn't open: \(Self.name(error))")
        return await prepare(server, email)
      }
      return nil
    } catch {
      dropPending()
      return Self.name(error)
    }
  }

  /// The second step: the code, or a backup code.
  public func signIn(code: String) async -> SignIn {
    guard let challenge = pending?.challenge, !signingIn else { return .failed("busy") }
    signingIn = true
    defer { signingIn = false }
    return await signedIn(
      run(
        [
          "feature": "account", "event": "twoStep", "now": now, "challenge": .string(challenge),
          "code": .string(code.filter { !$0.isWhitespace }),
        ], call: "twoStep"))
  }

  /// The recovery key opens the data of a sign-in that asked for it, and the password does from
  /// then on. A wrong one can be typed again.
  // @feature:account.unlock-recovery-key
  public func unlock(recoveryKey: String) async -> SignIn {
    guard pending?.waits == true, !signingIn else { return .failed("busy") }
    signingIn = true
    defer { signingIn = false }
    return await signedIn(
      run(
        [
          "feature": "account", "event": "unlockWithRecoveryKey", "now": now,
          "recoveryKey": .string(recoveryKey),
        ], call: "unlockWithRecoveryKey"))
  }

  /// The link another device of the account opens to unlock this one, for a QR code. It holds a
  /// secret: never logged.
  // @feature:account.unlock-other-device
  public func askLink() async -> Result<URL, AccountError> {
    guard let p = pending, p.waits, let server = p.profile.server else {
      return .failure(AccountError("busy"))
    }
    return await account(
      "askLink", ["server": .string(server.absoluteString.trimmingCharacters(in: ["/"]))]
    ).flatMap { result in
      guard let url = result["url"]?.string.flatMap(URL.init(string:)) else {
        return .failure(AccountError("failed"))
      }
      return .success(url)
    }
  }

  public enum Link: Hashable, Sendable {
    /// Not opened yet.
    case waiting
    /// None will come: ask for another.
    case expired
    case ended(SignIn)
  }

  /// Whether another device unlocked this one.
  public func checkLink() async -> Link {
    guard pending?.waits == true, !signingIn else { return .waiting }
    let end = await run(["feature": "account", "event": "checkLink", "now": now], call: "checkLink")
    if case .account(_, let result) = end, result["outcome"] == "linkWaiting" {
      return result["expired"]?.bool == true ? .expired : .waiting
    }
    // Cancelled meanwhile.
    guard pending?.waits == true else { return .expired }
    signingIn = true
    defer { signingIn = false }
    return .ended(await signedIn(end))
  }

  /// Back to the start: a sign-in waiting for its code or its recovery key is dropped, with the
  /// session the server made for it.
  public func cancelSignIn() async {
    guard !signingIn else { return }
    if pending?.waits == true {
      signingIn = true
      await dropSignIn()
      signingIn = false
    }
    dropPending()
  }

  func dropSignIn() async {
    await endPending(["feature": "account", "event": "dropSignIn", "now": now], call: "dropSignIn")
  }

  /// Drops a sign-in with the session the server made for it.
  private func endPending(_ event: JSON, call: String) async {
    // The server's part mustn't hold the start screen up: a session nobody has ends by itself.
    let enough = Task {
      try await Task.sleep(for: .seconds(3))
      dropPending()
    }
    _ = await run(event, call: call)
    enough.cancel()
    dropPending()
  }

  /// Opens the store an account had here before its key was lost. The log-in's own (`fresh`) goes
  /// only once that one is open; the app stopped in between finds the old one, and `unfinished`
  /// takes the other away.
  private func open(_ back: Profile, or fresh: Profile) async throws {
    close()
    do {
      try keep(back)
      try? FileManager.default.removeItem(at: asideMark(back.store))
      try await open(back)
      remove(fresh)
    } catch {
      log("a lost store didn't open: \(Self.name(error))")
      close()
      FileManager.default.createFile(atPath: asideMark(back.store).path, contents: nil)
      try keep(fresh)
      try await open(fresh, firstSync: true)
      lostSaid = LostSaid()
    }
    try? keys.delete(Self.unfinished)
    readLost()
  }

  func signedIn(_ end: Note) async -> SignIn {
    guard var p = pending, case .account(_, let result) = end else {
      dropPending()
      return .failed("closed")
    }
    switch result["outcome"]?.string {
    case "signedIn", "handedOver", "passkeySignedIn":
      if let email = result["email"]?.string { p.email = email }
      newRecoveryKey = result["recoveryKey"]?.string
      guard let userId = result["userId"]?.string, let token = result["token"]?.string else {
        dropPending()
        return .failed("failed")
      }
      p.http.token = token
      p.profile.userId = userId
      p.profile.token = token
      p.profile.email = p.email
      p.profile.begun = true
      if newRecoveryKey != nil { p.profile.recoveryUnsaved = true }
      let back: Profile?
      do { back = try await broughtBack(for: p.profile, again: p.again) } catch {
        log("a lost store didn't come back: \(Self.name(error))")
        await endPending(
          ["feature": "account", "event": "signOut", "now": now, "force": true], call: "signOut")
        return .failed("way_back")
      }
      if let later = revokedLater, later.email == p.email.lowercased() { revoked = later.what }
      revokedLater = nil
      do {
        // The server's new-device mail is skipped next time. Not worth failing for.
        if let device = result["device"]?.string, let server = p.profile.server {
          try? keys.write(Self.device(p.email, server), Data(device.utf8))
        }
        // Before the account is kept: a start from here on knows where the tasks belong.
        try bindAside(to: userId, new: newRecoveryKey != nil)
        if let back {
          pending = nil
          phase = .opening
          try await open(back, or: p.profile)
          return .signedIn
        }
        try keep(p.profile)
        try? keys.delete(Self.unfinished)
        forgetEnded(p.profile.store)
        pending = nil
        phase = .opening
        show(p.profile)
        try await ready(p.profile, firstSync: true)
        return .signedIn
      } catch {
        close()
        phase = .failed(Self.name(error))
        return .failed(Self.name(error))
      }
    case "twoStep":
      pending?.challenge = result["challenge"]?.string
      return .twoStep
    case "needsRecoveryKey":
      pending?.waits = true
      return .needsRecoveryKey(reset: result["reason"] == "passwordReset")
    default:
      let code = result["code"]?.string ?? "failed"
      if code == "bound", p.again {
        notTheirs[p.email.lowercased(), default: []].insert(p.profile.store)
      }
      // The core keeps a sign-in that waits for its recovery key; a mistyped code can be typed
      // again. Anything else starts over.
      if !p.waits, p.challenge == nil || !Self.codeAgain.contains(code) { dropPending() }
      return .failed(code)
    }
  }

  /// The store being emptied for good, while the core does it.
  static let leaving = "leaving"
  private static let sessionGone: Set = ["unauthenticated", "http_401"]
  private static let quiet: Set = ["sync", "import", "feedback", "feedbackThreads", "guide", "tips", "usage",
    "report", "plan", "remindersUploaded",
  ]
  private static let codeAgain: Set = ["wrong_code", "unreachable"]

  /// Where the login-device token of an email's last sign-in is kept: each server gives its own,
  /// and none is shown another's.
  private static func device(_ email: String, _ server: URL) -> String {
    "device \(email.lowercased()) \(name(of: server))"
  }

  /// The store of a sign-in that didn't happen goes: nothing is in it. One that waited for it stays.
  func dropPending() {
    guard let p = pending else { return }
    pending = nil
    close()
    if p.again { return }
    remove(p.profile)
    try? keys.delete(Self.unfinished)
  }

  /// Signs out and takes the account's data off this device. Changes that haven't reached the
  /// server stop it, unless `force` drops them: the result says how many (`unsynced`). So do files
  /// that aren't attached yet (`files`), unless `dropping` them; they're asked about first.
  /// `lost`: whether this account's data that has no key goes too; nil: it's asked about after those.
  public func signOut(force: Bool = false, dropping: Bool = false, lost: Bool? = nil) async -> SignOut {
    guard phase == .open, let profile = kept, profile.server != nil else { return .failed("local") }
    guard !lettingGo else { return .failed("busy") }
    let shared = await settleShares()
    guard phase == .open, kept?.store == profile.store, !lettingGo else { return .failed("busy") }
    // Shares go to it again, unless it's gone.
    defer { offerShares() }
    let open = shared + files.uploads.count + files.comments.values.reduce(0) { $0 + $1.files.count }
      + unaddedFiles(in: profile.store).count
    guard force || dropping || open == 0 else { return .files(open) }
    guard force || lost != nil || !lostGoesToo else { return .lost }
    lettingGo = true
    defer { lettingGo = false }
    // The core syncs once more itself; nothing else may in between.
    stopSync()
    try? keys.write(Self.leaving, Data(profile.store.utf8))
    let end = await run(
      ["feature": "account", "event": "signOut", "now": now, "force": .bool(force)], call: "signOut")
    guard case .account(_, let result) = end else { return .failed("closed") }
    guard result["outcome"]?.string == "signedOut" else {
      try? keys.delete(Self.leaving)
      startSync()
      if result["code"]?.string == "unsynced" {
        return .unsynced(result["count"]?.int.map(Int.init) ?? 1)
      }
      return .failed(result["code"]?.string ?? "failed")
    }
    await gone(profile, .loggedOut, lost: lost ?? false)
    return .signedOut
  }

  /// How the last profile went, for the start screen to say.
  public enum Left: Hashable, Sendable { case loggedOut, deleted }
  public internal(set) var left: Left?

  /// The core emptied the store: nothing of the profile stays here.
  private func gone(_ profile: Profile, _ why: Left? = nil, lost goes: Bool = false) async {
    close()
    // Before anything that takes time: an app stopped in between would find an empty store.
    remove(profile)
    // The same account's that has no key, once the user was asked: nobody else's.
    // Kept, the next log-in tries it again.
    for old in lost where old.belongs(to: profile) {
      if goes { remove(old.id) } else { tries[old.id] = nil }
    }
    try? keys.delete(Self.profile)
    try? keys.delete(Self.leaving)
    try? keys.delete(Self.over)
    forgetEnded(profile.store)
    kept = nil
    await reminders?.clear()
    newRecoveryKey = nil
    revoked = nil
    left = why
    readLost()
    phase = .welcome
    // Tasks from this device that hadn't gone into the account for good: back to them.
    await resumeLocal()
  }

  /// Deletes the account for good, on the server and here; each shared list the user owns goes to
  /// the member picked, or to nobody. Nil once it's gone, else the core's word for what went wrong.
  // @feature:account.delete
  public func deleteAccount(password: String, lists: [DeleteAccount.Handover]) async -> String? {
    guard phase == .open, let profile = kept, let email = profile.email else { return "local" }
    guard !lettingGo else { return "busy" }
    lettingGo = true
    defer { lettingGo = false }
    stopSync()
    try? keys.write(Self.leaving, Data(profile.store.utf8))
    let end = await account(
      "deleteAccount",
      [
        "email": .string(email), "password": .string(password),
        "lists": .array(lists.map(\.json)),
      ])
    if case .failure(let error) = end {
      try? keys.delete(Self.leaving)
      startSync()
      return error.code
    }
    await gone(profile, .deleted, lost: true)
    return nil
  }

  /// Deletes everything of a profile without an account: there's no copy anywhere else.
  // @feature:settings.local-delete
  public func deleteLocal() async -> String? {
    guard phase == .open, let profile = kept, profile.server == nil else { return "account" }
    try? keys.write(Self.leaving, Data(profile.store.utf8))
    if case .failure(let error) = await account("deleteLocal") {
      try? keys.delete(Self.leaving)
      return error.code
    }
    await gone(profile)
    return nil
  }

  public enum SignOut: Hashable, Sendable {
    case signedOut
    case unsynced(Int)
    /// Being attached, picked for a comment that isn't sent, or shared and not taken in yet.
    case files(Int)
    /// Data of the same account that this phone can't open (`lostGoesToo`).
    case lost
    case failed(String)
  }

  /// The account's server; nil in local mode.
  public var server: URL? { kept?.server }
  /// A task's address on the web, for an account's.
  public func link(to code: String) -> URL? { server?.appending(path: "t/\(code)") }
  /// A list's, for the people who have it; nil in local mode.
  public func link(toList id: String) async -> URL? {
    guard let driver, let server else { return nil }
    let input: JSON = ["list": .string(id), "server": .string(server.absoluteString)]
    let link = await Task.detached(priority: .userInitiated) { driver.shareLink(input) }.value
    return link.flatMap { try? JSON(text: $0) }?["url"]?.string.flatMap(URL.init)
  }
  /// What it was signed in with; nil in local mode, and for a sign-in from before it was kept.
  public var email: String? { kept?.email }

  /// Syncs now; false when it failed (the next try comes by itself).
  @discardableResult
  public func sync() async -> Bool {
    if case .done(_, nil) = await run(["feature": "sync", "event": "sync", "now": now], call: "sync") {
      first.synced()
      guide.synced()
      tips.again()
      backUpIfDue()
      return true
    }
    // Offline all day, what's here is backed up all the same.
    backUpIfDue()
    return false
  }

  /// The app came on screen or left it.
  public func visible(_ shown: Bool) {
    if shown {
      tick()
      reminders?.again()
      first.check()
    }
    onScreen = shown
    meaning.visible(shown)
    if shown {
      lockSoon()
      backUpIfDue()
      Task { await takeShared() }
    }
    wakeForCalendars()
    // Off screen the stream closes: no radio kept awake for a screen nobody sees.
    if !shown {
      stream?.close()
      poll?.down()
    } else if stream?.started == false {
      stream?.start()
    }
    poll?.show(shown)
  }

  /// The network came back.
  public func online() {
    poll?.online()
    if phase == .open { tellFeedback("start") }
  }

  // MARK: Opening

  func keep(_ profile: Profile) throws {
    try keys.write(Self.profile, JSONEncoder().encode(profile))
    kept = profile
  }

  func store(_ profile: Profile) -> URL {
    folder.appendingPathComponent("\(profile.store).db")
  }

  func remove(_ profile: Profile) { remove(profile.store) }

  func remove(_ store: String) {
    shares?.forget(store)
    recents.forget(store)
    unadded.removeAll { $0.store == store }
    unsent[store] = nil
    // SQLite's own files beside it too, and what says whose it is last.
    for end in [
      "files", "steps", "backups", "db", "db-wal", "db-shm", "db-journal", "way", "aside",
    ] + MeaningFiles.ends {
      try? FileManager.default.removeItem(at: folder.appendingPathComponent("\(store).\(end)"))
    }
    // Again once search by meaning is done with its own: a round under way may still write.
    MeaningRunner.delete(MeaningFiles.ends.map { folder.appendingPathComponent("\(store).\($0)") })
  }

  /// The attachments' files of a profile, sealed ones and what's being picked and opened.
  func files(of profile: Profile) -> URL {
    folder.appendingPathComponent("\(profile.store).files")
  }

  /// What Get started keeps for a profile.
  private func steps(of profile: Profile) -> URL {
    folder.appendingPathComponent("\(profile.store).steps")
  }

  /// What's known of its backup folder.
  private func backups(of profile: Profile) -> URL {
    folder.appendingPathComponent("\(profile.store).backups")
  }

  private func makeTransfers(_ profile: Profile, _ transport: any Transport) -> Transfers {
    let all = files(of: profile)
    let files = Files(
      folder: all.appendingPathComponent("open"), taken: all.appendingPathComponent("taken"),
      clock: clock
    ) { [weak self] in self?.sent("files", $0) ?? false }
    files.paints = paints
    self.files = files
    let transfers = Transfers(
      temporary: files.folder, taken: files.taken, kept: all.appendingPathComponent("kept"),
      local: all.appendingPathComponent("local"),
      net: transport as? any FileNet ?? NoServer(),
      sent: { transfer, share in Task { @MainActor in files.sent(transfer, share) } })
    files.onEnded = { [weak transfers] in transfers?.letGo($0) }
    self.transfers = transfers
    return transfers
  }

  private func makeDriver(_ profile: Profile, _ transport: any Transport) async throws -> Driver {
    let folder = folder
    let file = store(profile).path
    let hub = hub
    http = transport as? Http
    opened += 1
    let mine = opened
    let transfers = makeTransfers(profile, transport)
    let calendars = calendars
    let (left, taken) = (files.folder, files.taken)
    let elsewhere = elsewhere
    let (server, sheet) = (profile.server, passkeySheet)
    let onNote: @Sendable (Note) -> Void = { note in
      // What a closed core still says is dropped.
      Task { @MainActor [weak self] in if self?.opened == mine { self?.noted(note) } }
    }
    return try await Task.detached(priority: .userInitiated) {
      try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
      Files.sweep(left)
      try Files.plain(left)
      try Files.plain(taken)
      let store = try SqliteStore.open(path: file, key: profile.storageKey, seed: Self.random32())
      return Driver(
        core: try Core.withSeed(seed: Self.random32()), store: store, transport: transport,
        elsewhere: elsewhere, transfers: transfers, calendars: calendars,
        passkeys: { await Self.carryOut($0, server, sheet) },
        onScreens: { keys in Task { @MainActor in hub.changed(keys) } }, onNote: onNote)
    }.value
  }

  func open(_ profile: Profile, firstSync: Bool = false) async throws {
    kept = profile
    driver = try await makeDriver(
      profile, profile.server.map { Http(server: $0, token: profile.token) } ?? NoServer())
    show(profile)
    // Without an account every start says so: the core keeps its files on this device then. Once
    // begun, only with the key it has, never a new one.
    let local = profile.server == nil
    let event = local ? "startLocal" : "unlock"
    var start: [String: JSON] = [
      "feature": "account", "event": .string(event), "now": now, "userId": .string(profile.userId),
    ]
    if local, profile.begun { start["kept"] = true }
    let end = await run(.object(start), call: event)
    guard case .account(_, let result) = end, result["unlocked"]?.bool == true else {
      if case .account(_, let result) = end,
        result["unlocked"]?.bool == false || Self.sessionGone.contains(result["code"]?.string ?? "")
      {
        throw Failure.refused
      }
      throw Failure.locked
    }
    try await ready(profile, firstSync: firstSync)
  }

  /// Starts the screens for a profile's user.
  private func show(_ profile: Profile) {
    guard let driver else { return }
    tell(profile.userId)
    recents.open(profile.store)
    if let left = unsent.removeValue(forKey: profile.store) {
      feedback.draft = left.feedback
      importer.type(left.pasted)
    }
    hub.attach(driver)
    find(profile, driver)
    browsing = Task { [browse] in await browse.run() }
    setting = Task { [settings] in await settings.run() }
    drafting = Task { [drafts] in await drafts.run() }
    if profile.server != nil { inviting = Task { [invitations] in await invitations.run() } }
    newsing = Task { [screen = news.screen] in await screen.run() }
    if reminders != nil { alarming = Task { [alarms] in await alarms.run() } }
    if profile.server != nil {
      // Shown while signed in, whatever page is open: by it the core knows the app itself is in
      // front, and gives the account its profile (`in_front_for_account`).
      fronting = Task { [front = ScreenModel<Front>(.invitations, hub)] in await front.run() }
    }
  }

  private func find(_ profile: Profile, _ driver: Driver) {
    let files = MeaningFiles(folder: folder)
    let (index, key, server) = (files.index(profile.store), profile.storageKey, profile.server)
    meaning.attach { on, said in
      MeaningRunner(
        on: on, server: server, files: files, downloads: ModelDownloads(),
        open: {
          let opened = try driver.meaning(index, key: key, models: files.models)
          // Large, and made again from the tasks: no backup of the phone's takes it.
          var (file, facts) = (index, URLResourceValues())
          facts.isExcludedFromBackup = true
          try? file.setResourceValues(facts)
          return opened
        }, said: said)
    }
  }

  private func tell(_ me: String) {
    let locality = locality()
    told = (locality, me)
    driver?.send([
      "feature": "screens", "event": "start", "now": now, "zone": .string(locality.zone),
      "me": .string(me), "inboxName": .string(locality.inboxName),
      "language": [
        "language": .string(locality.language), "dayFirst": .bool(locality.dayFirst),
      ],
      "weekStartsOn": .int(locality.weekStartsOn),
    ])
  }

  /// The core is unlocked: its engine opens, and the app with it. With an account the server is
  /// waited for only by a first sign-in, which needs it anyway. `filling`: a backup's records go in
  /// before anything else is made.
  private func ready(
    _ profile: Profile, firstSync: Bool, filling: (() async throws -> Void)? = nil
  ) async throws {
    try await expect(
      ["feature": "sync", "event": "open", "now": now, "userId": .string(profile.userId)],
      call: "open")
    try await filling?()
    // A new account gets this device's Inbox: before any other is made.
    if firstSync, aside?.join == false { _ = await settleAside(files: false) }
    first.waits = { [weak self] in self?.guide.running == true }
    first.begin(
      steps(of: profile), local: profile.server == nil,
      began: profile.server == nil && !profile.begun ? now.int : nil)
    guide.begin(ready: first.ready)
    tips.begin()
    backups.begin(backups(of: profile), owner: profile.userId)
    if profile.server != nil {
      // The account's Inbox comes with a sync; made only once one went through, so there aren't two.
      if firstSync, await sync() { await ensureInbox() }
      startSync()
    } else {
      // Every start makes sure of it: a first one stopped halfway has none yet.
      try await expect(["feature": "lists", "event": "ensureInbox", "now": now], call: "lists")
      await shown { $0.inbox != nil }
    }
    if !profile.begun {
      var begun = profile
      begun.begun = true
      try keep(begun)
    }
    leave(await files.offerLeft(), in: profile.store)
    if profile.server != nil { await askLocalTasks() }
    readLost()
    keepWay()
    phase = .open
    tellFeedback("start")
    ask.attach { [weak self] in self?.tellAsk($0) ?? false }
    // An account's comes after its sync, with what other devices changed.
    if profile.server == nil { backUpIfDue() }
    Task { await takeShared() }
    Task { [files] in
      await files.paintLeft { [weak self] in self?.leave($0, of: $1, in: profile.store) }
    }
  }

  /// The app syncs by itself from here on.
  func goOnSyncing() { startSync() }
  func pauseSync() { stopSync() }

  private func startSync() {
    let poll = SyncPoll(
      sync: { [weak self] in
        guard let self, await self.sync() else { return false }
        await self.settleAsideAgain()
        await self.ensureInbox()
        await self.takeShared()
        return true
      }, reconnect: { [weak self] in self?.stream?.start() })
    self.poll = poll
    if let http {
      // @feature:sync.live
      stream = SyncStream(
        connect: { http.events() }, onEvent: { [weak poll] in poll?.heard($0) },
        onDrop: { [weak poll] in poll?.down() })
    }
    if onScreen { stream?.start() } else { poll.show(false) }
    poll.run()
  }

  private func stopSync() {
    poll?.stop()
    poll = nil
    stream?.close()
    stream = nil
    pushing?.cancel()
  }

  /// A call was refused as from nobody: the sync finds out for sure, and locks the app then.
  private func askWhetherEnded() {
    guard phase == .open, poll != nil, !sessionEnded else { return }
    Task { await sync() }
  }

  /// The server doesn't know the login any more. Written down, so that a start finds it too.
  private func serverEndedIt() {
    if !sessionEnded, let kept { try? keys.write(Self.over, Data(kept.store.utf8)) }
    sessionEnded = true
    lockSoon()
  }

  /// Something was asked of the core whose end is waited for; the syncs come by themselves.
  var askedSomething: Bool { waiting.contains { $0.key != "sync" && !$0.value.isEmpty } }

  /// One at a time: two at once would both find no Inbox and make one each.
  private func ensureInbox() async {
    // The one of the tasks that are still to come is the account's.
    if aside?.join == false && aside?.added == false { return }
    // One that's gone since (in the trash) is asked for again.
    if hasInbox, browse.shown.model?.inbox != nil { return }
    if let makingInbox { return await makingInbox.value }
    let mine = opened
    let making = Task {
      if case .done(_, nil) = await make(
        ["feature": "lists", "event": "ensureInbox", "now": now],
        fits: { $0["made"]?.string == nil || $0["madeInbox"]?.bool == true }), opened == mine
      { hasInbox = true }
    }
    makingInbox = making
    await making.value
    if opened == mine { makingInbox = nil }
  }

  /// Waits until Browse shows what was just written, for a second at most: until then the core
  /// would add a task meant for a new list to the Inbox.
  private func shown(_ there: (Browse) -> Bool) async {
    await within(.seconds(1)) { browse.shown.model.map(there) ?? false }
  }

  enum Failure: Error {
    /// The key on the device doesn't open the profile.
    case locked
    /// It doesn't, and the server gives no other way in: its login ended.
    case refused
    case call(String)
    var isLocked: Bool {
      if case .call = self { false } else { true }
    }
  }

  static func name(_ error: any Error) -> String {
    switch error {
    case Failure.locked, Failure.refused: "locked"
    case Failure.call(let message): message
    case let e as KeyStoreError: "keychain \(e.status)"
    default: String(describing: type(of: error))
    }
  }

  nonisolated static func random32() -> Data {
    var generator = SystemRandomNumberGenerator()
    return Data((0..<32).map { _ in UInt8.random(in: .min ... .max, using: &generator) })
  }

  func close() {
    stopSync()
    calendarDue = nil
    wakeForCalendars()
    first.end()
    guide.end()
    tips.end()
    backups.end()
    http = nil
    browsing?.cancel()
    setting?.cancel()
    drafting?.cancel()
    draftWatch.end()
    inviting?.cancel()
    newsing?.cancel()
    news.close()
    alarming?.cancel()
    fronting?.cancel()
    // One on its way out for good stays: its Undo can't be pressed any more.
    purging = []
    if undoable?.purge != nil { undoable = nil }
    // Of this account's lists.
    shareAsks = []
    hub.attach(nil)
    ask.detach()
    meaning.detach()
    driver?.close()
    driver = nil
    opened += 1
    hasInbox = false
    makingInbox = nil
    syncStatus = "syncing"
    (syncLimit, closedLimit) = (nil, nil)
    problem = nil
    leftOut = false
    firstSync = nil
    recoveryCheckDue = false
    recoveryAsked = false
    usageOffered = false
    (plan, trialStart) = (nil, .idle)
    (filesHeld, holding, holdAgain) = (nil, false, .distantPast)
    (crashReport, crashAsk) = (nil, nil)
    sessionEnded = false
    sharedIn = nil
    locker?.cancel()
    locker = nil
    unsavedForms = []
    localTasks = nil
    settling = nil
    settled = nil
    goingOn?.cancel()
    goingOn = nil
    settlePause = 1
    told = nil
    // Its answers are dropped from here on, so nobody waits for one.
    files.forget()
    sharing.forget()
    importer.forget()
    feedback.forget()
    let left = waiting.values.flatMap { $0 }
    waiting = [:]
    for w in left { w.continuation.resume(returning: Self.closed) }
  }

  // MARK: What the user does

  /// Done, at once; the screens show it a moment later when a tick is to be seen first.
  public func complete(_ ids: [String], showing: Duration = .zero) {
    hub.hold(for: showing)
    batch("complete", ids)
    guide.completed(ids)
  }
  public func reopen(_ ids: [String]) { batch("reopen", ids) }
  public func trash(_ ids: [String]) { batch("trash", ids) }

  /// Given up, not done; one that repeats goes on to its next date, or with `series` ends.
  public func wontDo(_ ids: [String], series: Bool = false) {
    batch("wontDo", ids, ["series": .bool(series)])
  }
  /// On to its next date.
  public func skip(_ ids: [String]) { batch("skip", ids) }
  /// On (`add`) or off.
  public func tag(_ ids: [String], _ tag: String, add: Bool) {
    batch("tag", ids, ["tag": .string(tag), "add": .bool(add)])
  }
  public func pin(_ ids: [String]) { batch("pin", ids) }
  /// To a member of their list; nil: to nobody.
  public func assign(_ ids: [String], to user: String?) {
    batch("assign", ids, ["assignee": JSON(user)])
  }
  public func duplicate(_ ids: [String]) { batch("duplicate", ids) }
  /// Subtasks into tasks of their own.
  public func unnest(_ ids: [String]) { batch("unnest", ids) }
  /// Open tasks into notes, or notes into tasks.
  public func convert(_ ids: [String], toNote: Bool) {
    batch("kind", ids, ["kind": toNote ? "note" : "task"])
  }
  public func prioritise(_ ids: [String], _ level: Int) {
    batch("priority", ids, ["priority": .int(Int64(level))])
  }

  /// To another list or section; the core takes the subtasks along.
  public func move(_ ids: [String], to list: String, section: String? = nil) {
    batch("move", ids, ["listId": .string(list), "section": JSON(section)])
  }

  /// Let go somewhere else in its list; over the finished ones it's ticked off.
  public func drop(_ drop: Drop, in list: String) {
    if drop.part == "done" { return complete([drop.id]) }
    send(
      "batch", "drop",
      [
        "id": .string(drop.id), "listId": .string(list), "part": .string(drop.part),
        "place": drop.place.json,
      ])
  }

  /// A day the overdue tasks can go to.
  public enum Reschedule: String, Sendable, CaseIterable { case today, tomorrow, nextWeek }
  /// Everything overdue on Today, in one go with one Undo.
  public func reschedule(to day: Reschedule) {
    send("batch", "reschedule", ["to": .string(day.rawValue)])
  }

  /// A task under another one; dates and tags typed are read, as in quick add.
  public func addSubtask(of parent: String, _ text: String) {
    send("add", "subtask", ["parent": .string(parent), "text": .string(text)])
  }

  /// A suggested step that's kept: a subtask word for word, as it was shown.
  // @feature:tasks.suggest-steps
  public func keepStep(of parent: String, _ step: String) {
    send("add", "subtask", ["parent": .string(parent), "text": .string(step), "asWritten": true])
  }

  public func comment(on task: String, _ body: String) {
    send("comments", "add", ["taskId": .string(task), "body": .string(body)])
  }

  /// Be told of the task's comments and when it's done, or not.
  public func follow(_ task: String, _ on: Bool) {
    send("comments", "follow", ["taskId": .string(task), "on": .bool(on)])
  }

  /// With the files picked for it; true once it's written, and its draft is gone.
  public func commentWithFiles(on task: String, _ body: String) async -> Bool {
    let files = files
    guard await files.comment(on: task, body) else { return false }
    if files === self.files { draft("", on: task) }
    return true
  }

  private func batch(_ event: String, _ ids: [String], _ more: [String: JSON] = [:]) {
    send("batch", event, more.merging(["ids": .array(ids.map(JSON.string))]) { $1 })
  }

  /// An event at the time of the tap.
  func send(_ feature: String, _ event: String, _ fields: [String: JSON]) {
    sent(feature, fields.merging(["event": .string(event)]) { $1 })
  }

  private func feedbackEvent(_ event: String, _ fields: [String: JSON]) -> [String: JSON] {
    fields.merging([
      "feature": "feedback", "event": .string(event), "now": now, "server": .string(feedbackServer),
      "home": .string(server?.absoluteString ?? ""), "local": .bool(server == nil),
    ]) { $1 }
  }

  private func tellFeedback(_ event: String, _ fields: [String: JSON] = [:]) {
    driver?.send(.object(feedbackEvent(event, fields)))
  }

  /// The account the team can answer: only one of the server that feedback goes to.
  public var feedbackEmail: String? {
    func origin(_ s: String) -> String {
      s.trimmingCharacters(in: .whitespaces).lowercased().trimmingCharacters(in: ["/"])
    }
    guard let server, origin(server.absoluteString) == origin(feedbackServer) else { return nil }
    return email.flatMap { $0.isEmpty ? nil : $0 }
  }

  /// False when no core takes it: nothing will end.
  @discardableResult private func sent(_ feature: String, _ event: [String: JSON]) -> Bool {
    guard let driver else { return false }
    driver.send(.object(event.merging(["feature": .string(feature), "now": now]) { $1 }))
    return true
  }

  /// False when no core takes it. One that's closing says so later, as a failure of its own.
  private func tellAsk(_ event: [String: JSON]) -> Bool {
    guard let driver else { return false }
    let mine = opened
    let event = JSON.object(event.merging(["now": now]) { $1 })
    driver.send(event) { [weak self] in
      Task { @MainActor in
        guard let self, self.opened == mine, let note = AskNote(refused: event) else { return }
        self.ask.note(note)
      }
    }
    return true
  }

  /// A new title; an empty one changes nothing.
  public func retitle(_ task: TaskRow, _ title: String) {
    let clean = title.trimmingCharacters(in: .whitespacesAndNewlines)
    if !clean.isEmpty, clean != task.title { write(task, ["title": .string(clean)]) }
  }

  /// The notes, as Markdown. `over`: the notes they were typed over, so that what another device
  /// wrote since stays, merged line by line in the core.
  public func note(_ task: TaskRow, _ body: String, over: String? = nil) {
    guard let over else { return write(task, ["body": .string(body)]) }
    send(
      "sync", "writeText",
      [
        "record": ["spaceId": .string(task.listId), "id": .string(task.id)], "field": "body",
        "text": .string(body), "was": .string(over),
      ])
  }

  private func write(_ task: TaskRow, _ fields: JSON) {
    send(
      "sync", "write",
      ["record": ["spaceId": .string(task.listId), "id": .string(task.id)], "fields": fields])
  }

  /// A tap in the When menu; the core works out what it changes.
  public func when(_ id: String, _ edit: WhenEdit) {
    send("when", "edit", edit.fields.merging(["id": .string(id)]) { $1 })
  }

  /// They start this many days from today, each keeping its time.
  public func start(_ ids: [String], in days: Int) {
    batch("date", ids, ["start": ["days": .int(Int64(days))]])
  }

  /// The same tap for each of them.
  public func when(_ ids: [String], _ edit: WhenEdit) { batch("when", ids, edit.fields) }

  public func checklist(_ id: String, _ edit: ChecklistEdit) {
    send("checklist", edit.event, edit.fields.merging(["id": .string(id)]) { $1 })
    if case .delete(let line) = edit { say(Undoable(lost: .line(line, task: id))) }
  }

  /// A notification of news was tapped (`open`) or swiped away: its news is seen, on every device.
  // @feature:updates.shared-notices
  public func saw(_ target: NewsRequest.Target, open: Bool) async {
    await start()
    guard phase == .open else { return }
    if open, let task = target.task { news.goal = .task(task) }
    guard !target.told.isEmpty else { return }
    let told = target.told.map { JSON.object(["space": .string($0.space), "seq": .int($0.seq)]) }
    // Written once this returns: iOS may stop the app right after.
    _ = await run(
      ["feature": "updates", "event": "seen", "now": now, "told": .array(told)], call: "batch")
  }

  /// A notification's button, which may be what started the app: opens the profile first. Returns
  /// once it's written and, with an account, sent, or after a while without an answer.
  public func act(_ action: NoticeAction, on target: NoticeTarget) async {
    await start()
    guard phase == .open, let id = target.ids.first else { return }
    await within(.seconds(3)) { self.alarms.shown.model != nil }
    let before = alarms.shown.model
    var event: [String: JSON] = ["feature": "reminder", "now": now]
    switch action {
    case .done: event.merge(["event": "done", "id": .string(id), "occ": .string(target.occ)]) { $1 }
    case .snooze: event.merge(["event": "snooze", "id": .string(id), "until": "short"]) { $1 }
    case .morning: event.merge(["event": "snooze", "id": .string(id), "until": "morning"]) { $1 }
    case .seen:
      event.merge([
        "event": "seen", "ids": .array(target.ids.map(JSON.string)), "at": .int(Int64(target.at)),
      ]) { $1 }
    }
    guard case .done(_, nil) = await run(.object(event), call: "reminder") else { return }
    // iOS stops the app again right after this: the snooze or a repeating task's next reminder
    // must be with iOS by then.
    if action != .seen, let reminders {
      await within(.seconds(3)) {
        guard let now = self.alarms.shown.model, reminders.idle else { return false }
        return action == .done
          ? now != before : now.reminders.contains { $0.id == id && $0.source == .snooze }
      }
    }
    guard server != nil else { return }
    // iOS gives a button about half a minute.
    await withCheckedContinuation { (done: CheckedContinuation<Void, Never>) in
      let once = Once(done)
      Task {
        await sync()
        once.end()
      }
      Task {
        try? await Task.sleep(for: .seconds(15))
        once.end()
      }
    }
  }

  private func within(_ time: Duration, _ there: () -> Bool) async {
    let end = ContinuousClock.now + time
    while !there(), .now < end { try? await Task.sleep(for: .milliseconds(10)) }
  }

  private final class Once {
    private var waiting: CheckedContinuation<Void, Never>?
    init(_ waiting: CheckedContinuation<Void, Never>) { self.waiting = waiting }
    func end() {
      waiting?.resume()
      waiting = nil
    }
  }

  /// Goes up with each Undo: what a view ticked itself, ahead of the core, is open again.
  public private(set) var undos = 0

  public func undo(_ done: Undoable) {
    undos += 1
    if let purge = done.purge { purging.remove(purge.id) }
    // Before it's forgotten, which lets the original go.
    if case .staged(let old, let edited) = done.lost { newTask?.putBack(old, for: edited) }
    if undoable == done { undoable = nil }
    if done.purge != nil { return }
    if done.kind == "startHidden" { return first.show() }
    if let left = done.guide { return guide.resume(left) }
    switch done.lost {
    case .comment(let id): return restoreComment(id)
    case .line(let line, let task):
      return send("checklist", "restore", ["id": .string(task), "line": .string(line)])
    case .file(let id, let item): return files.restore(id, to: item)
    case .picture(let old, let id, let item), .drawing(let old, let id, let item): return files.putBack(old, for: id, on: item)
    case .staged: return
    case .calendar(let id): return restoreCalendar(id)
    case nil: break
    }
    if let routine = done.routine {
      driver?.send(routine.event(now: now))
      return
    }
    driver?.send([
      "feature": .string(done.call), "event": "undo", "now": now, "undo": .int(done.undo),
    ])
  }

  func say(_ done: Undoable) { undoable = done }
  /// Something is being said.
  public var saying: Bool { undoable.map { !$0.isSilent } ?? false }
  public func forget(_ done: Undoable) {
    guard undoable == done else { return }
    undoable = nil
    if done.kind == "crashed" { crash = nil }
  }

  // MARK: The trash

  /// `list`: the one it's in, for a task that can be restored while its list is in the trash too.
  public func restore(task id: String, in list: String? = nil) {
    keep(id)
    // Deleting the list for good would take the task along.
    if let list { keep(list) }
    batch("restore", [id])
  }

  public func restore(list id: String) {
    keep(id)
    send("lists", "restore", ["id": .string(id)])
  }

  /// Takes back its "Delete forever" that still has an Undo, as the Undo does: sent right after the
  /// restore, it could be there first.
  private func keep(_ id: String) {
    guard let waiting = undoable, waiting.purge?.id == id else { return }
    undo(waiting)
  }

  /// For good, once there's no Undo to it any more: until then it only isn't shown.
  public func purge(task id: String) { purge(.task(id)) }
  public func purge(list id: String) { purge(.list(id)) }

  private func purge(_ what: Undoable.Purge) {
    purging.insert(what.id)
    undoable = Undoable(purge: what)
  }

  /// Its Undo went; one taken back isn't in `purging` any more.
  private func commit(_ what: Undoable.Purge) {
    guard purging.contains(what.id) else { return }
    let event: JSON =
      switch what {
      case .task(let id):
        ["feature": "history", "event": "purgeItems", "now": now, "ids": [.string(id)]]
      case .list(let id): ["feature": "history", "event": "purgeList", "now": now, "id": .string(id)]
      }
    Task {
      let end = await run(
        event, call: "batch",
        fits: { $0["ids"]?.array?.contains(.string(what.id)) == true })
      // The trash is read again a moment after the write.
      if case .done(_, nil) = end { try? await Task.sleep(for: .seconds(1)) }
      purging.remove(what.id)
    }
  }

  /// Adds what's typed; dates, tags, a priority and a list in it are read by the core.
  @discardableResult
  public func add(
    _ text: String, from: AddedFrom, note: Bool = false, draft: NewTask.Draft? = nil
  ) async -> String? {
    // The store's: another may be open by its end.
    let files = files
    let end = await run(addEvent(text, from: from, note: note, draft: draft), call: "add")
    guard case .done(let call, nil) = end, let id = call["id"]?.string else { return nil }
    guide.added(id)
    titleLinks(in: id, "\(text)\n\(draft?.notes ?? "")")
    if let picked = draft?.files, !picked.isEmpty {
      await files.assign(picked, to: id)
      files.attach(picked, to: id)
    }
    return id
  }

  private func addEvent(
    _ text: String, from: AddedFrom, note: Bool, draft: NewTask.Draft? = nil
  ) -> JSON {
    [
      "feature": "add", "event": "add",
      "input": [
        "text": .string(text), "ignored": .array((draft?.asText ?? []).map(JSON.string)),
        "now": now, "note": .bool(note),
      ],
      "from": from.json, "notebooks": [], "draft": draft?.json ?? .null,
    ]
  }

  /// A new task's card as the core makes it of `picks` and `text`, after `edit`.
  func draftCard(
    _ text: String, asText: [String] = [], from: AddedFrom, picks: JSON, files: [Picked] = [],
    edit: JSON?
  ) async -> DraftCard? {
    guard let driver else { return nil }
    let list = from.list.map(JSON.string) ?? .null
    let input: JSON = [
      "picks": picks,
      "title": [
        "input": [
          "text": .string(text), "ignored": .array(asText.map(JSON.string)), "now": now,
          "note": false,
        ],
        "from": from.json,
      ],
      "list": list, "now": now, "edit": edit ?? .null,
      "files": .array(
        files.map {
          [
            "id": .string($0.id), "name": .string($0.name), "type": .string($0.type),
            "size": .int($0.size),
          ]
        }),
    ]
    return await Task.detached(priority: .userInitiated) {
      driver.draftCard(input).flatMap {
        try? JSONDecoder().decode(DraftCard.self, from: Data($0.utf8))
      }
    }.value
  }

  /// Where a link to a task or list leads, in the core's words.
  func linkText(_ url: URL) async -> String? {
    guard let driver else { return nil }
    let input: JSON = ["url": .string(url.absoluteString)]
    return await Task.detached(priority: .userInitiated) { driver.link(input) }.value
  }

  /// The task as an event of another calendar, in the core's words.
  func calendarText(of task: String) async -> String? {
    guard let driver else { return nil }
    let input: JSON = ["id": .string(task), "now": now]
    return await Task.detached(priority: .userInitiated) { driver.taskCalendar(input) }.value
  }

  /// A new task's notes and lines after its checklist button.
  func draftChecklist(_ input: JSON) async -> DraftChecklist? {
    guard let driver else { return nil }
    return await Task.detached(priority: .userInitiated) {
      driver.draftChecklist(input).flatMap {
        try? JSONDecoder().decode(DraftChecklist.self, from: Data($0.utf8))
      }
    }.value
  }

  /// What `add` would read out of `text`; `picked`: a date was, so its date words stay words, as
  /// those `asText` do.
  public func preview(
    _ text: String, asText: [String] = [], picked: Bool = false
  ) async -> QuickAdd? {
    guard let driver else { return nil }
    let input: JSON = [
      "text": .string(text), "ignored": .array(asText.map(JSON.string)), "now": now,
      "note": false, "picked": .bool(picked),
    ]
    return await Task.detached(priority: .userInitiated) {
      driver.quickAdd(input).flatMap {
        try? JSONDecoder().decode(QuickAdd.self, from: Data($0.utf8))
      }
    }.value
  }

  /// What a date typed in words reads as; nil while it isn't all date.
  public func reading(_ text: String) async -> WhenReading? {
    guard let driver else { return nil }
    let input: JSON = ["text": .string(text), "now": now]
    return await Task.detached(priority: .userInitiated) {
      driver.whenText(input).flatMap {
        try? JSONDecoder().decode(WhenReading.self, from: Data($0.utf8))
      }
    }.value
  }

  /// What a reminder of one's own before `due` comes to, with those `set` already.
  public func reminder(
    _ wheel: ReminderWheel, before due: DateFact, set: [Double]
  ) async -> OtherReminder? {
    guard let driver else { return nil }
    let input: JSON = [
      "date": .string(due.date), "time": JSON(due.time), "wheel": wheel.json,
      "set": .array(set.map { .int(Int64($0)) }), "now": now,
    ]
    return await Task.detached(priority: .userInitiated) {
      driver.reminderOther(input).flatMap {
        try? JSONDecoder().decode(OtherReminder.self, from: Data($0.utf8))
      }
    }.value
  }

  /// A new list's id; its icon as stored (`lucide:house`), its colour by name. `template`: the one
  /// it's made from, with its sections and tasks, and its name when this one is empty.
  @discardableResult
  public func createList(
    _ name: String, icon: String? = nil, color: String? = nil, layout: String = "list",
    template: String? = nil, into area: String? = nil
  ) async -> String? {
    let end = await make(
      [
        "feature": "lists", "event": "create", "now": now, "name": .string(name), "icon": JSON(icon),
        "color": JSON(color), "board": .bool(layout == "board"), "template": JSON(template),
        "into": JSON(area),
      ])
    guard case .done(let call, nil) = end, let made = call["made"]?.string else { return nil }
    // The list itself knows no notebook: it's how the user sees it.
    if layout == "notebook" { setLayout(made, to: layout) }
    await shown { $0.areas.contains { $0.lists.contains { $0.id == made } } }
    return made
  }

  /// A new area's id. `personal`: what the one made first is called, for the lists there are, when
  /// the user has no area yet.
  @discardableResult
  public func createArea(
    _ name: String, icon: String? = nil, color: String? = nil, personal: String
  ) async -> String? {
    let end = await make(
      [
        "feature": "lists", "event": "createArea", "now": now, "name": .string(name),
        "icon": JSON(icon), "color": JSON(color), "personalName": .string(personal),
      ])
    guard case .done(let call, nil) = end, let made = call["made"]?.string else { return nil }
    await shown { $0.areas.contains { $0.id == made } }
    return made
  }
  /// To this place among the user's areas (`Browse.Area.movable`).
  public func moveArea(_ id: String, to place: Int) {
    send("lists", "moveArea", ["id": .string(id), "to": .int(Int64(place))])
  }

  /// The tour's area with its sample lists; the list to begin with. `personal`: as `createArea`'s.
  // @feature:onboarding.tour
  public func takeTour(personal: String) async -> String? {
    let end = await make(
      [
        "feature": "lists", "event": "takeTour", "now": now, "locale": .string(locality().language),
        "personalName": .string(personal),
      ])
    guard case .done(let call, nil) = end, let made = call["made"]?.string else { return nil }
    await shown { $0.areas.contains { $0.lists.contains { $0.id == made } } }
    return made
  }
  /// The tour's lists go to the trash, with an Undo; `id`: its first one.
  public func endTour(_ id: String) { send("lists", "endTour", ["id": .string(id)]) }

  /// What makes a list or an area, one after the other: the answer says what was made, not who asked,
  /// and a small list is through before the tour's many tasks.
  private func make(
    _ event: JSON,
    fits: @escaping (JSON) -> Bool = {
      $0["made"]?.string != nil && $0["madeInbox"]?.bool != true
    }
  ) async -> Note {
    let (before, mine) = (making, opened)
    let turn = Task {
      _ = await before?.value
      guard opened == mine else { return Self.closed }
      return await run(event, call: "lists", fits: fits)
    }
    making = turn
    return await turn.value
  }

  /// Sets these of the synced settings; the others stay.
  public func set(_ changes: [String: JSON]) {
    send("settings", "update", ["changes": .object(changes)])
  }

  // @feature:tasks.detail-actions
  /// One of `Settings.detailOptions` as a button in a task's details, or only under ⋯.
  public func show(detailAction id: String, _ on: Bool) {
    send("settings", "detailAction", ["id": .string(id), "on": .bool(on)])
  }

  /// On every task that has it, with the tags inside it; onto one that exists, they merge.
  public func renameTag(_ tag: String, to name: String) {
    send("batch", "renameTag", ["from": .string(tag), "to": .string(name)])
  }
  /// Off every task that has it.
  public func removeTag(_ tag: String) { send("batch", "removeTag", ["tag": .string(tag)]) }
  /// nil: back to its own.
  public func colorTag(_ tag: String, _ color: String?) {
    send("batch", "colorTag", ["tag": .string(tag), "color": JSON(color)])
  }

  /// Only what's given changes: what another device set meanwhile stays.
  public func editList(_ id: String, _ changes: [ListChange]) {
    guard !changes.isEmpty else { return }
    var data: [String: JSON] = ["id": .string(id)]
    for change in changes {
      switch change {
      case .name(let name): data["name"] = .string(name)
      case .color(let color): data["color"] = JSON(color)
      case .icon(let icon): data["icon"] = JSON(icon?.stored)
      case .description(let text, let over):
        data["description"] = .string(text)
        if let over { data["was"] = .string(over) }
      case .marked(let on): data["marked"] = .bool(on)
      }
    }
    send("lists", "edit", data)
  }
  /// To the archive, or out of it.
  /// `withLists`: an area's lists too, else they leave it.
  public func archiveList(_ id: String, _ archived: Bool = true, withLists: Bool = false) {
    send(
      "lists", "archive",
      ["id": .string(id), "archived": .bool(archived), "withLists": .bool(withLists)])
  }
  /// With its tasks to the trash.
  public func trashList(_ id: String, withLists: Bool = false) {
    send("lists", "trash", ["id": .string(id), "withLists": .bool(withLists)])
  }

  /// The core's editor of a saved filter, of its last screens: nothing is waited for.
  func filterEditor(_ input: JSON) -> String? { driver?.filterEditor(input) }

  /// A new filter's id, once Browse has it.
  func createFilter(_ draft: JSON) async -> String? {
    let end = await make(["feature": "lists", "event": "saveFilter", "now": now, "draft": draft])
    guard case .done(let call, nil) = end, let made = call["made"]?.string else { return nil }
    await shown { $0.filters.contains { $0.id == made } }
    return made
  }
  func editFilter(_ draft: JSON) { send("lists", "saveFilter", ["draft": draft]) }

  /// Markdown. `over`: the text it was typed over, so that what another device wrote since stays.
  func describeFilter(_ id: String, _ text: String, over: String) {
    send(
      "lists", "describeFilter",
      ["id": .string(id), "description": .string(text), "was": .string(over)])
  }
  /// For good after 30 days, until then back with Undo.
  public func trashFilter(_ id: String) { send("lists", "trashFilter", ["id": .string(id)]) }

  /// `list`, `board` or `notebook`: the user's own choice, on all their devices.
  public func setLayout(_ list: String, to layout: String) {
    send("lists", "setListLayout", ["id": .string(list), "layout": .string(layout)])
  }

  /// How much of what others do in it the user is told (`ListScreen.notify`).
  public func notify(ofList list: String, _ level: String) {
    send("lists", "notify", ["id": .string(list), "level": .string(level)])
  }

  /// At the list's end; not for the Inbox or an area.
  public func addSection(to list: String, name: String) {
    send("lists", "addSection", ["list": .string(list), "name": .string(name)])
  }
  public func renameSection(_ id: String, to name: String) {
    send("lists", "renameSection", ["id": .string(id), "name": .string(name)])
  }
  public func moveSection(_ id: String, up: Bool) {
    send("lists", "moveSection", ["id": .string(id), "up": .bool(up)])
  }
  /// Its tasks stay in the list.
  public func deleteSection(_ id: String) {
    send("lists", "deleteSection", ["id": .string(id)])
  }

  /// `stop`: whoever had it through the area it leaves doesn't any more.
  public func moveList(_ id: String, toArea area: String, stop: Bool = false) {
    send(
      "lists", "moveToArea", ["id": .string(id), "area": .string(area), "stop": .bool(stop)])
  }

  /// Dropped at a place among an area's lists; nil: no area.
  public func moveList(_ id: String, into area: String?, at place: Int, stop: Bool = false) {
    send(
      "lists", "moveToArea",
      [
        "id": .string(id), "area": JSON(area), "to": .int(Int64(place)), "stop": .bool(stop),
      ])
  }

  /// A copy with its sections and open tasks, right after it; its id.
  public func duplicateList(_ id: String, name: String) async -> String? {
    let end = await make(
      [
        "feature": "lists", "event": "duplicate", "now": now, "id": .string(id),
        "name": .string(name),
      ])
    guard case .done(let call, nil) = end else { return nil }
    return call["made"]?.string
  }

  /// Its look, sections and open tasks, to make new lists from; `look`: how it's shown here.
  public func saveTemplate(_ list: ListScreen, name: String, look: ListLook) {
    var fields: [String: JSON] = ["id": .string(list.id), "name": .string(name)]
    if let layout = list.layout { fields["layout"] = .string(layout) }
    if let view = look.view { fields["view"] = view }
    send("lists", "saveTemplate", fields)
  }

  // MARK: Routines

  /// `date`: the day it's about, as the page says it.
  public func tap(routine id: String, on date: String, _ tap: RoutineTap) {
    send(
      "routine", "checkin", ["id": .string(id), "date": .string(date), "tap": tap.json])
  }
  public func archiveRoutine(_ id: String, _ archived: Bool = true) {
    send(
      "routine", "set", ["id": .string(id), "set": ["set": "archived", "archived": .bool(archived)]])
  }
  public func deleteRoutine(_ id: String) {
    send("routine", "set", ["id": .string(id), "set": ["set": "deleted", "deleted": true]])
  }
  public func joinRoutine(_ id: String, _ join: Bool = true) {
    send("routine", "join", ["id": .string(id), "join": .bool(join)])
  }

  /// Into a list, or out of it: what the Move sheet had picked. It's a new routine then, with
  /// another id.
  public func moveRoutine(_ id: String, _ pick: RoutineMove.Pick) {
    var fields: [String: JSON] = ["id": .string(id), "mode": .string(pick.mode.rawValue)]
    if let list = pick.list { fields["list"] = .string(list) }
    send("routine", "move", fields)
  }

  /// Shared with the people ticked, and with nobody else: the core works out what that takes.
  func shareRoutine(
    _ id: String, _ picks: [RoutineShare.Pick], _ mode: RoutineEditor.Page.Mode, widen: Bool
  ) {
    send(
      "routine", "share",
      [
        "id": .string(id), "picks": .array(picks.map(\.json)), "mode": .string(mode.rawValue),
        "widen": .bool(widen), "locale": .string(locality().language), "local": .bool(server == nil),
      ])
  }

  /// Yes: the changed key is trusted as shown, or someone without an account gets an email.
  public func answer(_ ask: RoutineShareAsk, _ yes: Bool) {
    guard let i = shareAsks.firstIndex(of: ask) else { return }
    shareAsks.remove(at: i)
    guard yes else { return }
    send("routine", "answer", ["ask": ask.json, "locale": .string(locality().language)])
  }

  /// In one of the user's own categories; nil: in none.
  public func file(routine id: String, in category: String?) {
    send("routine", "file", ["id": .string(id), "category": category.map(JSON.string) ?? .null])
  }

  /// Someone else's goes from the user's routines; its owner can invite them again.
  public func leaveRoutine(_ id: String) { send("routine", "leave", ["id": .string(id)]) }

  public func change(_ category: RoutineCategory) {
    send("routine", "category", ["act": category.json])
  }

  /// The core's editor, of its last screens: nothing is waited for.
  func routineEditor(_ input: JSON) -> String? { driver?.routineEditor(input) }

  func saveRoutine(_ draft: JSON) async -> String? {
    let end = await run(
      ["feature": "routine", "event": "save", "draft": draft, "now": now], call: "routineSaved")
    guard case .done(let call, nil) = end else { return nil }
    return call["id"]?.string
  }

  /// The app came back on screen, or the day turned: dates are told anew.
  public func tick() {
    if let told, told.locality != locality() { tell(told.me) } else {
      driver?.send(["feature": "screens", "event": "tick", "now": now])
    }
  }

  /// Tells dates anew at `at` (ms), when a screen says that something changes then.
  public func tick(at: Int64?) async {
    guard let at else { return }
    let wait = Double(at) / 1000 - Date.now.timeIntervalSince1970
    if wait > 0 { try? await Task.sleep(for: .seconds(wait)) }
    if !Task.isCancelled { tick() }
  }

  /// Off screen nothing is fetched: coming back tells the time anyway.
  private func wakeForCalendars() {
    waking?.cancel()
    waking = nil
    guard onScreen, let at = calendarDue else { return }
    let left = Double(at) / 1000 - clock().timeIntervalSince1970
    waking = Task { [weak self] in
      try? await Task.sleep(for: .seconds(max(left, 0)))
      if !Task.isCancelled { self?.tick() }
    }
  }

  // MARK: The core's answers

  func run(_ event: JSON, call: String, fits: @escaping (JSON) -> Bool = { _ in true })
    async -> Note
  {
    guard let driver else { return Self.closed }
    return await withCheckedContinuation { continuation in
      let waiter = Waiter(fits: fits, continuation: continuation)
      let id = waiter.id
      waiting[call, default: []].append(waiter)
      driver.send(event) { Task { @MainActor [weak self] in self?.refused(call, id) } }
    }
  }

  private static let closed = Note.done(call: .null, error: "closed")

  /// The core didn't take the event: nothing will answer it.
  private func refused(_ call: String, _ id: UUID) {
    guard let i = waiting[call]?.firstIndex(where: { $0.id == id }) else { return }
    waiting[call]?.remove(at: i).continuation.resume(
      returning: .done(call: .null, error: "refused"))
  }

  private func expect(_ event: JSON, call: String) async throws {
    if case .done(_, let error?) = await run(event, call: call) { throw Failure.call(error) }
  }

  /// The calls that change no task.
  private static let unwritten: Set = ["sync", "guide", "tips", "usage", "plan", "feedbackThreads"]

  func noted(_ note: Note) {
    switch note {
    case .done(let call, let error):
      let name = call["call"]?.string ?? ""
      // With an error too: each says so where it was asked for.
      if let said = AskNote(call, failed: error != nil) { return ask.note(said) }
      if !Self.unwritten.contains(name) { meaning.changed() }
      if name == "sync" {
        // What it left out was told before.
        if error == nil, !leftOut { syncLimit = nil }
        leftOut = false
        if error == nil {
          filesAgain()
          usageSynced()
          planSynced()
          remindersSynced()
        }
      }
      if let error, let list = call["unshare"]?.string {
        stillShared = .init(list: list, inside: error == "still_in_lists")
      } else if let end = RoutineShareEnd(call: call), end.says != nil || !end.asks.isEmpty {
        // With an error too: some of it was done, which is what it says.
        if let says = end.says { undoable = says }
        shareAsks += end.asks
        if let error, Self.sessionGone.contains(where: error.contains) { askWhetherEnded() }
      } else if let error {
        // These say so where they're shown: a sync in its status, an import on its page. And an
        // ended login locks the app, which says why.
        if Self.sessionGone.contains(where: error.contains) {
          if name != "sync" { askWhetherEnded() }
        } else if !Self.quiet.contains(name) {
          problem = error
        }
      } else if name == "guide" {
        guide.answer(call)
      } else if name == "tips" {
        tips.answer(call)
      } else if name == "usage" {
        if call["ask"]?.bool == true { usageOffered = true }
      } else if name == "plan" {
        planned(call)
      } else if name == "feedbackThreads" {
        feedback.told(call)
      } else if let end = CheckinEnd(call: call) {
        switch end {
        case .asks(let ask): routineAsk = ask
        case .says(let done): undoable = done
        }
      } else if let done = Undoable.routineSet(call) ?? Undoable.routineMoved(call)
        ?? Undoable.routineCategory(call) ?? Undoable.routineLeft(call)
        ?? Undoable(call: call)
      {
        undoable = done
      }
      answer(name, note)
    case .account(let call, _): answer(call, note)
    case .ended("files", let call, let result):
      let drawn = files.uploads.first { $0.id == call["transfer"]?.string }?.file.type == Drawing.type
      files.ended(call, result)
      if result["outcome"] == "removed", let id = call["id"]?.string, let item = call["item"]?.string {
        undoable = Undoable(lost: .file(id, item: item))
      }
      if result["outcome"] == "replaced", let id = result["id"]?.string,
        let old = call["id"]?.string, let item = call["item"]?.string
      {
        undoable = Undoable(
          lost: drawn ? .drawing(old, edited: id, item: item) : .picture(old, edited: id, item: item))
      }
    case .ended(let feature, let call, let result):
      if let code = result["code"]?.string, Self.sessionGone.contains(code) { askWhetherEnded() }
      sharing.ended(feature, call, result)
    case .status(let status, _, let code):
      syncStatus = status
      syncLimit = .next(syncLimit, status: status, code: code)
      // Offline afterwards it's still ended; only a sync that works says otherwise.
      if status == "idle" {
        if sessionEnded { try? keys.delete(Self.over) }
        sessionEnded = false
        if !recoveryAsked, phase == .open {
          recoveryAsked = true
          Task { await askRecoveryCheck() }
        }
      }
      else if Self.sessionGone.contains(code ?? "") { serverEndedIt() }
    case .leftOut(let code):
      leftOut = true
      syncLimit = SyncLimit(rawValue: code) ?? syncLimit
    case .firstSync(let on, let pulled): firstSync = on ? pulled : nil
    // The screens follow by themselves.
    case .received: meaning.changed()
    case .pushSoon:
      meaning.changed()
      guard let poll else { break }
      // A moment later, so a few taps go in one push.
      pushing?.cancel()
      pushing = Task {
        try? await Task.sleep(for: .milliseconds(800))
        if !Task.isCancelled { poll.run() }
      }
    case .imported(let done, let total): importer.progressed(done, of: total)
    case .calendarDue(let at):
      calendarDue = at
      wakeForCalendars()
    case .warning(let message): log(message)
    }
  }

  private func answer(_ call: String, _ note: Note) {
    guard
      let i = waiting[call]?.firstIndex(where: {
        if case .done(let end, let error) = note { error != nil || $0.fits(end) } else { true }
      })
    else { return }
    waiting[call]?.remove(at: i).continuation.resume(returning: note)
  }

  func log(_ message: String) {
    #if DEBUG
      print("core: \(message)")
    #endif
  }
}
