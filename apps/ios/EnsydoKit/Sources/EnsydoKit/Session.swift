import EnsydoCore
import Foundation
import Observation

/// Where a task is added from: it lands there (the core's `AddedFrom`).
public enum AddedFrom: Hashable, Sendable {
  case today
  case list(String)
  case other

  var json: JSON {
    switch self {
    case .today: ["from": "today"]
    case .list(let id): ["from": "list", "id": .string(id)]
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
  public let count: Int
  /// A repeating task that went on to its next date.
  public let movedOn: Bool

  init?(call: JSON) {
    guard let u = call["undo"]?.present, let undo = u["undo"]?.int, let toast = u["toast"],
      let kind = toast["kind"]?.string
    else { return nil }
    self.undo = undo
    self.call = call["call"]?.string ?? "batch"
    self.kind = kind
    count = toast["count"]?.int.map(Int.init) ?? 1
    movedOn = toast["movedOn"]?.bool ?? false
  }
}

/// How dates and words are read and told (the core's `screens start`).
public struct Locality: Sendable {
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
    return Locality(
      zone: TimeZone.current.identifier,
      // The core reads English and German.
      language: locale.language.languageCode?.identifier == "de" ? "de" : "en",
      dayFirst: (order.firstIndex(of: "d") ?? order.startIndex)
        < (order.firstIndex(of: "M") ?? order.endIndex),
      weekStartsOn: Int64(Calendar.current.firstWeekday - 1), inboxName: "Inbox")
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

  public private(set) var phase: Phase = .opening
  /// The last thing done that can be undone.
  public private(set) var undoable: Undoable?
  /// A write that failed, for the user to read.
  public var problem: String?

  @ObservationIgnored public let hub: ScreenHub
  /// The places, on show for as long as the session: the core adds a task to a list it has read.
  public let browse: ScreenModel<Browse>
  @ObservationIgnored private var browsing: Task<Void, Never>?
  @ObservationIgnored private let keys: any KeyStore
  @ObservationIgnored private let folder: URL
  @ObservationIgnored private let locality: Locality
  @ObservationIgnored private let clock: @Sendable () -> Date
  @ObservationIgnored private var driver: Driver?
  /// Who waits for a call's end, in the order asked: the core ends calls of a kind in that order.
  @ObservationIgnored private var waiting: [String: [CheckedContinuation<Note, Never>]] = [:]

  /// The profile's name in `keys`.
  private static let profile = "profile"

  /// What the device keeps of its profile, in the Keychain.
  private struct Profile: Codable {
    /// A random UUID in local mode.
    let userId: String
    /// Opens the store.
    let storageKey: String
  }

  public init(
    keys: any KeyStore, folder: URL, locality: Locality = .current,
    clock: @escaping @Sendable () -> Date = { Date() }
  ) {
    self.keys = keys
    self.folder = folder
    self.locality = locality
    self.clock = clock
    hub = ScreenHub()
    browse = ScreenModel(.browse, hub)
  }

  private var now: JSON { .int(Int64(clock().timeIntervalSince1970 * 1000)) }

  /// The app started: opens the profile it has, else asks how to begin. No server is waited for.
  public func start() async {
    guard phase == .opening else { return }
    do {
      guard let kept = try keys.read(Self.profile) else {
        phase = .welcome
        return
      }
      let profile = try JSONDecoder().decode(Profile.self, from: kept)
      // iOS keeps the Keychain of an app that was deleted, but not its files: installed again, the
      // old key opens nothing.
      guard FileManager.default.fileExists(atPath: store(profile).path) else {
        phase = .welcome
        return
      }
      try await open(profile, event: "unlock")
    } catch {
      close()
      phase = .failed(Self.name(error))
    }
  }

  /// Get started without an account: a profile on this device only.
  public func startLocal() async {
    guard phase == .welcome else { return }
    phase = .opening
    do {
      let profile = Profile(
        userId: UUID().uuidString.lowercased(), storageKey: try newStorageKey(seed: Self.random32()))
      // The key first: a store without it could never be opened again.
      try keys.write(Self.profile, JSONEncoder().encode(profile))
      try await open(profile, event: "startLocal")
    } catch {
      close()
      phase = .failed(Self.name(error))
    }
  }

  private func store(_ profile: Profile) -> URL {
    folder.appendingPathComponent("\(profile.userId).db")
  }

  private func open(_ profile: Profile, event: String) async throws {
    let folder = folder
    let file = store(profile).path
    let hub = hub
    let onNote: @Sendable (Note) -> Void = { note in
      Task { @MainActor [weak self] in self?.noted(note) }
    }
    let driver = try await Task.detached(priority: .userInitiated) {
      try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
      let store = try SqliteStore.open(
        path: file, key: profile.storageKey,
        seed: Self.random32())
      return Driver(
        core: try Core.withSeed(seed: Self.random32()), store: store, transport: NoServer(),
        onScreens: { keys in Task { @MainActor in hub.changed(keys) } }, onNote: onNote)
    }.value
    self.driver = driver
    driver.send([
      "feature": "screens", "event": "start", "now": now, "zone": .string(locality.zone),
      "me": .string(profile.userId), "inboxName": .string(locality.inboxName),
      "language": [
        "language": .string(locality.language), "dayFirst": .bool(locality.dayFirst),
      ],
      "weekStartsOn": .int(locality.weekStartsOn),
    ])
    hub.attach(driver)
    browsing = Task { [browse] in await browse.run() }
    let opened = await run(
      [
        "feature": "account", "event": .string(event), "now": now, "userId": .string(profile.userId),
      ], call: event)
    guard case .account(_, let result) = opened, result["unlocked"]?.bool == true else {
      throw Failure.locked
    }
    try await expect(["feature": "sync", "event": "open", "now": now, "userId": .string(profile.userId)], call: "open")
    // Every start makes sure of it: a first one stopped halfway has none yet.
    try await expect(["feature": "lists", "event": "ensureInbox", "now": now], call: "lists")
    await shown { $0.inbox != nil }
    phase = .open
  }

  /// Waits until Browse shows what was just written, for a second at most: until then the core
  /// would add a task meant for a new list to the Inbox.
  private func shown(_ there: @escaping (Browse) -> Bool) async {
    for _ in 0..<100 {
      if let b = browse.shown.model, there(b) { return }
      try? await Task.sleep(for: .milliseconds(10))
    }
  }

  enum Failure: Error {
    /// The key on the device doesn't open the profile.
    case locked
    case call(String)
  }

  private static func name(_ error: any Error) -> String {
    switch error {
    case Failure.locked: "locked"
    case Failure.call(let message): message
    case let e as KeyStoreError: "keychain \(e.status)"
    default: String(describing: type(of: error))
    }
  }

  nonisolated private static func random32() -> Data {
    var generator = SystemRandomNumberGenerator()
    return Data((0..<32).map { _ in UInt8.random(in: .min ... .max, using: &generator) })
  }

  private func close() {
    browsing?.cancel()
    hub.attach(nil)
    driver?.close()
    driver = nil
  }

  // MARK: What the user does

  public func complete(_ ids: [String]) { batch("complete", ids) }
  public func reopen(_ ids: [String]) { batch("reopen", ids) }
  public func trash(_ ids: [String]) { batch("trash", ids) }

  private func batch(_ event: String, _ ids: [String]) {
    driver?.send([
      "feature": "batch", "event": .string(event), "now": now, "ids": .array(ids.map(JSON.string)),
    ])
  }

  public func undo(_ done: Undoable) {
    if undoable == done { undoable = nil }
    driver?.send([
      "feature": .string(done.call), "event": "undo", "now": now, "undo": .int(done.undo),
    ])
  }

  public func forget(_ done: Undoable) { if undoable == done { undoable = nil } }

  /// Adds what's typed; dates, tags, a priority and a list in it are read by the core.
  @discardableResult
  public func add(_ text: String, from: AddedFrom, note: Bool = false) async -> String? {
    let end = await run(addEvent(text, from: from, note: note), call: "add")
    guard case .done(let call, nil) = end else { return nil }
    return call["id"]?.string
  }

  private func addEvent(_ text: String, from: AddedFrom, note: Bool) -> JSON {
    [
      "feature": "add", "event": "add",
      "input": ["text": .string(text), "ignored": [], "now": now, "note": .bool(note)],
      "from": from.json, "notebooks": [],
    ]
  }

  /// What `add` would read out of `text`.
  public func preview(_ text: String) async -> QuickAdd? {
    guard let driver else { return nil }
    let input: JSON = ["text": .string(text), "ignored": [], "now": now, "note": false]
    return await Task.detached(priority: .userInitiated) {
      driver.quickAdd(input).flatMap {
        try? JSONDecoder().decode(QuickAdd.self, from: Data($0.utf8))
      }
    }.value
  }

  /// A new list's id; its icon as stored (`lucide:house`), its colour by name.
  @discardableResult
  public func createList(_ name: String, icon: String? = nil, color: String? = nil) async -> String? {
    let end = await run(
      [
        "feature": "lists", "event": "create", "now": now, "name": .string(name), "icon": JSON(icon),
        "color": JSON(color),
      ], call: "lists")
    guard case .done(let call, nil) = end, let made = call["made"]?.string else { return nil }
    await shown { $0.areas.contains { $0.lists.contains { $0.id == made } } }
    return made
  }

  /// The app came back on screen, or the day turned: dates are told anew.
  public func tick() { driver?.send(["feature": "screens", "event": "tick", "now": now]) }

  // MARK: The core's answers

  private func run(_ event: JSON, call: String) async -> Note {
    guard let driver else { return .done(call: .null, error: "closed") }
    return await withCheckedContinuation { continuation in
      waiting[call, default: []].append(continuation)
      driver.send(event)
    }
  }

  private func expect(_ event: JSON, call: String) async throws {
    if case .done(_, let error?) = await run(event, call: call) { throw Failure.call(error) }
  }

  private func noted(_ note: Note) {
    switch note {
    case .done(let call, let error):
      let name = call["call"]?.string ?? ""
      if let error { problem = error } else if let done = Undoable(call: call) { undoable = done }
      answer(name, note)
    case .account(let call, _): answer(call, note)
    // A server's: with sign-in (docs/architecture/ios.md).
    case .status, .received, .pushSoon: break
    case .warning(let message): log(message)
    }
  }

  private func answer(_ call: String, _ note: Note) {
    guard waiting[call]?.isEmpty == false else { return }
    waiting[call]?.removeFirst().resume(returning: note)
  }

  private func log(_ message: String) {
    #if DEBUG
      print("core: \(message)")
    #endif
  }
}
