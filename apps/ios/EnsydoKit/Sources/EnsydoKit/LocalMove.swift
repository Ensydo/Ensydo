import EnsydoCore
import Foundation

/// A profile without an account whose tasks go into one: Start syncing, or a log-in while this
/// device has tasks of its own.
///
/// Its store is only put aside, whole and with its key, and never written to but for the ids its
/// lists got in the account. The account has a store of its own beside it, and gets the tasks from
/// a bundle the core makes of the other (`account/local_move.rs`), made again for each try and kept
/// on no disk. Only once the server has every record and every attached file is it deleted. So
/// whatever stops the move, the tasks are here: the next start goes on, or opens them as before.

/// The profile put aside, in the Keychain. A field added later must be optional.
struct Aside: Codable {
  var profile: Session.Profile
  /// The account's user it goes to; nil before a sign-in.
  var into: String?
  /// Whether it joins what the account has (its Inbox too), or is all a new account has; nil until
  /// the user said that it goes there.
  var join: Bool?
  /// All of it that can be is in the account's store on this device.
  var added = false
  /// Some couldn't be added the last time: they're here only, and are added again, not asked after.
  var skipped: Bool?
  /// How much waits, for the settings to say.
  var tasks = 0
  var lists = 0
}

/// The question after a log-in: this device has tasks of its own.
// @feature:sync.local-tasks-choice
public struct LocalTasks: Hashable, Sendable {
  /// What they hold; nil when they couldn't be read.
  public struct Counts: Hashable, Sendable {
    public var tasks: Int
    public var lists: Int
    public var routines: Int
    public init(tasks: Int, lists: Int, routines: Int) {
      self.tasks = tasks
      self.lists = lists
      self.routines = routines
    }
  }
  public var counts: Counts?
  /// Some are in the account already, from a try before.
  public var partly = false
  public var busy = false
  /// The core's word for what went wrong; `skipped` when some couldn't be added.
  public var problem: String?

  public init(counts: Counts? = nil, partly: Bool = false, busy: Bool = false, problem: String? = nil) {
    self.counts = counts
    self.partly = partly
    self.busy = busy
    self.problem = problem
  }
}

/// How far a try got.
enum Settled: Equatable, Sendable {
  /// Everything is in the account, or there was nothing to do.
  case done
  /// It goes on by itself, once the server is reached.
  case waiting
  /// Added, and still on its way to the server: goes on after the very next sync.
  case unsent
  case failed(String)
}

extension Session {
  private static let asideKey = "aside"
  /// The server wasn't reached, or the app closed: a later try can work.
  private static let later: Set = [
    "unreachable", "offline", "closed", "not_open", "cancelled", "sync_paused",
  ]

  // MARK: What the app shows

  /// The start screen is there for an account to sync with: this device's tasks wait beside it.
  public var startingSync: Bool { aside != nil }

  /// What of this device still waits to go into the account.
  public struct LocalWaiting: Hashable, Sendable {
    public var tasks: Int
    public var lists: Int
    /// The tasks are there, their attachments aren't all.
    public var onlyFiles: Bool
  }
  public var localWaiting: LocalWaiting? {
    guard let aside, aside.join != nil, kept?.server != nil, localTasks == nil else { return nil }
    return LocalWaiting(tasks: aside.tasks, lists: aside.lists, onlyFiles: aside.added)
  }

  // MARK: What the user does

  /// Start syncing: puts this device's profile aside and goes to the log-in. Nil, or why not.
  // @feature:sync.start
  public func startSyncing() async -> String? {
    guard phase == .open, let profile = kept, profile.server == nil else { return "account" }
    // What was shared and can't be taken in now would stay behind.
    let shared = await settleShares()
    // The widget's go along: they're written while there's a store to write them in.
    // @feature:capture.today-widget
    await writeTicks()
    guard phase == .open, kept?.store == profile.store else { return "busy" }
    // A comment's too: those picked for it don't come along.
    guard shared == 0, files.uploads.isEmpty, files.comments.isEmpty else {
      offerShares()
      return "files"
    }
    guard unaddedFiles(in: profile.store).isEmpty else {
      offerShares()
      return "new_files"
    }
    do {
      // First: without either entry the store would have no key.
      try keep(Aside(profile: profile))
      try keys.delete(Self.profile)
    } catch {
      forgetAside()
      offerShares()
      return Self.name(error)
    }
    close()
    // No box to tick until a profile is open again: there'd be nothing to write it in.
    glancing?.clear()
    kept = nil
    phase = .welcome
    return nil
  }

  /// Keep using this device only, from the start screen: the profile put aside is back as it was.
  public func resumeLocal() async {
    guard phase == .welcome, !signingIn, let aside else { return }
    dropPending()
    phase = .opening
    do {
      try keep(aside.profile)
      forgetAside()
      try await open(aside.profile)
    } catch {
      close()
      phase = .failed(Self.name(error))
    }
  }

  /// Add them to my account.
  public func addLocalTasks() async {
    guard var aside, localTasks?.busy == false else { return }
    localTasks?.busy = true
    localTasks?.problem = nil
    let mine = opened
    aside.join = aside.join ?? true
    do { try keep(aside) } catch {
      localTasks?.busy = false
      localTasks?.problem = Self.name(error)
      return
    }
    let end = await settleAside(files: false)
    guard mine == opened else { return }
    if case .failed(let code) = end {
      localTasks?.busy = false
      localTasks?.partly = self.aside?.added == true
      localTasks?.problem = code
    } else {
      localTasks = nil
      // Its files go up behind it.
      Task { await settleAsideAgain() }
    }
  }

  /// Keep using this device only, once logged in: out of the account again. What's not on the
  /// server yet stops it.
  public func keepLocalOnly() async {
    guard aside != nil, localTasks?.busy == false else { return }
    localTasks?.busy = true
    localTasks?.problem = nil
    let problem: String
    switch await signOut() {
    case .signedOut: return
    case .unsynced, .files: problem = "unsynced"
    case .failed(let code): problem = code
    }
    localTasks?.busy = false
    localTasks?.problem = problem
  }

  /// Delete them from this device: there's no copy but what a try before brought to the account.
  public func deleteLocalTasks() async {
    guard let aside, localTasks?.busy == false else { return }
    drop(aside)
    localTasks = nil
    await sync()
  }

  // MARK: The start

  /// Reads what's put aside; what a stopped app left half done is put right.
  func readAside() throws {
    guard let data = try keys.read(Self.asideKey) else { return aside = nil }
    let read = try JSONDecoder().decode(Aside.self, from: data)
    let mine = try keys.read(Self.profile).map { try JSONDecoder().decode(Profile.self, from: $0) }
    // The same store in both: it was just being put aside, or taken back. Without a store there's
    // nothing in it: it went into the account, or the app was deleted.
    if mine?.store == read.profile.store
      || !FileManager.default.fileExists(atPath: store(read.profile).path)
    {
      try keys.delete(Self.asideKey)
      aside = nil
    } else {
      aside = read
    }
  }

  /// Stopped at the log-in: this device's profile opens as before.
  func asideAsProfile() throws -> Data? {
    guard let aside else { return nil }
    try keep(aside.profile)
    forgetAside()
    return try JSONEncoder().encode(aside.profile)
  }

  /// Signed in: `new`, an account made here just now, gets the tasks without a question.
  func bindAside(to user: String, new: Bool) throws {
    guard var aside else { return }
    aside.into = user
    aside.join = new ? false : nil
    aside.added = false
    try keep(aside)
  }

  /// Asks about the tasks put aside, unless the user said already where they go, or there are none.
  func askLocalTasks() async {
    guard let aside, let user = kept?.userId, aside.into != user || aside.join == nil else { return }
    do {
      let side = try await Side(self, aside.profile)
      defer { side.close() }
      let packed = try await side.pack()
      if packed.nothingMade { return drop(aside) }
      var asked = aside
      asked.into = user
      asked.join = nil
      asked.added = false
      asked.tasks = packed.counts.tasks
      asked.lists = packed.counts.lists
      try keep(asked)
      localTasks = LocalTasks(counts: packed.counts)
    } catch {
      localTasks = LocalTasks(problem: (error as? AccountError)?.code ?? Self.name(error))
    }
  }

  // MARK: Moving

  /// After a sync that worked: goes on with what waits, not at every sync.
  func settleAsideAgain() async {
    guard aside?.join != nil, localTasks == nil else { return }
    if let settled, settled.duration(to: .now) < .seconds(15) { return }
    let mine = opened
    let end = await settleAside(files: true)
    guard mine == opened else { return }
    switch end {
    case .done: break
    case .waiting, .unsent: goOnSettling()
    case .failed(let code):
      guard let aside else { return }
      localTasks = LocalTasks(
        counts: .init(tasks: aside.tasks, lists: aside.lists, routines: 0), partly: aside.added,
        problem: code)
    }
  }

  /// Another record just on its way holds it back, and while the server's stream is up no sync
  /// comes by itself to go on with: so it's tried again, with a growing pause.
  private func goOnSettling() {
    let pause = settlePause
    settlePause = min(pause * 2, 60)
    goingOn?.cancel()
    goingOn = Task { [weak self] in
      try? await Task.sleep(for: .seconds(pause))
      guard !Task.isCancelled, let self else { return }
      self.settled = nil
      await self.settleAsideAgain()
    }
  }

  /// One at a time. `files`: the attachments too, which may take long; without them it's `waiting`
  /// at best.
  func settleAside(files: Bool) async -> Settled {
    if let settling { return await settling.value }
    let mine = opened
    let task = Task { await settle(files: files) }
    settling = task
    let end = await task.value
    if mine == opened {
      settling = nil
      settled = files && end != .unsent ? .now : nil
    }
    return end
  }

  private func settle(files: Bool) async -> Settled {
    guard let aside, let join = aside.join, let account = kept, account.server != nil,
      aside.into == account.userId
    else { return .done }
    let mine = opened
    do {
      // First: the tasks come with files that only this device has.
      let names = try copyFiles(of: aside.profile, to: account)
      var end: JSON?
      if aside.added, aside.skipped != true {
        // An account's store that was emptied since says `not_here`.
        switch await self.account("checkLocal", ["from": .string(aside.profile.userId)]) {
        case .success(let there): end = there
        case .failure(let error) where error.code != "not_here": throw error
        case .failure: break
        }
      }
      if end == nil { end = try await add(aside, join: join, mine) }
      guard mine == opened, let end else { return .waiting }
      if let skipped = end["skipped"]?.int, skipped > 0 { return .failed("skipped") }
      guard end["synced"]?.bool == true else { return .unsent }
      if !names.isEmpty {
        guard files else { return .waiting }
        let moved = await self.files.run(
          UUID().uuidString.lowercased(),
          ["event": "moveFiles", "files": .array(names.map { .string($0) })])
        guard mine == opened, moved["outcome"] == "filesMoved", moved["left"]?.int == 0 else {
          return .waiting
        }
        keepCopies(names, account)
      }
      drop(aside)
      return .done
    } catch {
      let code = (error as? AccountError)?.code ?? Self.name(error)
      return Self.later.contains(code) || mine != opened ? .waiting : .failed(code)
    }
  }

  private func add(_ from: Aside, join: Bool, _ mine: Int) async throws -> JSON {
    let side = try await Side(self, from.profile)
    defer { side.close() }
    let packed = try await side.pack()
    // Signed out meanwhile: the profile may be open again.
    guard mine == opened else { throw AccountError("closed") }
    // Another device may have given a new account its Inbox by now.
    let join = join || browse.shown.model?.inbox != nil
    let end = try await account(
      "addLocal", ["bundle": .string(packed.bundle), "join": .bool(join), "moved": .null]
    ).get()
    guard mine == opened, var now = aside else { throw AccountError("closed") }
    // Its lists' ids in the account: added once more after a log-out, they aren't made again.
    if let moved = end["moved"]?.string { await side.remember(moved, packed.bundle) }
    guard mine == opened else { throw AccountError("closed") }
    now.added = true
    now.skipped = (end["skipped"]?.int ?? 0) > 0
    now.tasks = packed.counts.tasks
    now.lists = packed.counts.lists
    try keep(now)
    return end
  }

  // MARK: Files

  /// The attachments of a profile without an account, `<id>.local`: their only copies. Copied, so
  /// the profile put aside keeps its own.
  private func copyFiles(of profile: Profile, to account: Profile) throws -> [String] {
    let from = files(of: profile).appendingPathComponent("local")
    guard FileManager.default.fileExists(atPath: from.path) else { return [] }
    let all = try FileManager.default.contentsOfDirectory(at: from, includingPropertiesForKeys: nil)
      .filter { $0.pathExtension == "local" }
    let to = files(of: account).appendingPathComponent("local")
    if !all.isEmpty {
      try FileManager.default.createDirectory(at: to, withIntermediateDirectories: true)
    }
    for file in all {
      let copy = to.appendingPathComponent(file.lastPathComponent)
      if FileManager.default.fileExists(atPath: copy.path) { continue }
      // Under another name until it's whole.
      let part = copy.appendingPathExtension("part")
      try? FileManager.default.removeItem(at: part)
      try FileManager.default.copyItem(at: file, to: part)
      try FileManager.default.moveItem(at: part, to: copy)
    }
    return all.map { $0.deletingPathExtension().lastPathComponent }
  }

  /// The server has them: the copies are the account's cache from here on.
  private func keepCopies(_ names: [String], _ account: Profile) {
    let all = files(of: account)
    let kept = all.appendingPathComponent("kept")
    try? FileManager.default.createDirectory(at: kept, withIntermediateDirectories: true)
    for name in names {
      let copy = all.appendingPathComponent("local/\(name).local")
      try? FileManager.default.moveItem(at: copy, to: kept.appendingPathComponent("\(name).kept"))
      try? FileManager.default.removeItem(at: copy)
    }
  }

  // MARK: Keeping it

  private func keep(_ aside: Aside) throws {
    try keys.write(Self.asideKey, JSONEncoder().encode(aside))
    self.aside = aside
  }

  private func forgetAside() {
    // One left behind is put right at the next start (`readAside`).
    try? keys.delete(Self.asideKey)
    aside = nil
  }

  /// The profile put aside goes for good: its store first, so its key is never lost before it.
  private func drop(_ aside: Aside) {
    remove(aside.profile)
    forgetAside()
  }
}

/// A second core, on the store of the profile put aside. It has no server and shows nothing.
@MainActor
private final class Side {
  struct Packed {
    /// Holds the profile's key: never logged, on no disk.
    let bundle: String
    let counts: LocalTasks.Counts
    let nothingMade: Bool
  }

  private let profile: Session.Profile
  private let now: () -> JSON
  private var driver: Driver?
  private var waiting: (call: String, end: CheckedContinuation<Note, Never>)?

  init(_ session: Session, _ profile: Session.Profile) async throws {
    self.profile = profile
    now = { [clock = session.clock] in .int(Int64(clock().timeIntervalSince1970 * 1000)) }
    let file = session.store(profile).path
    let all = session.files(of: profile)
    let onNote: @Sendable (Note) -> Void = { note in Task { @MainActor [weak self] in self?.noted(note) } }
    driver = try await Task.detached(priority: .userInitiated) {
      Driver(
        core: try Core.withSeed(seed: Session.random32()),
        store: try SqliteStore.open(
          path: file, key: profile.storageKey, seed: Session.random32()),
        transport: NoServer(),
        transfers: Transfers(
          temporary: all.appendingPathComponent("open"), taken: all.appendingPathComponent("taken"),
          kept: all.appendingPathComponent("kept"), local: all.appendingPathComponent("local"), net: NoServer(), sent: { _, _ in }),
        onScreens: { _ in }, onNote: onNote)
    }.value
    let user = JSON.string(profile.userId)
    guard try await account("unlock", ["userId": user])["unlocked"]?.bool == true else {
      throw Session.Failure.locked
    }
    let open: JSON = ["feature": "sync", "event": "open", "now": now(), "userId": user]
    if case .done(_, let error?) = await run(open, "open") { throw AccountError(error) }
  }

  /// All the profile has.
  func pack() async throws -> Packed {
    let made = try await account("packLocal", ["files": true])
    guard let bundle = made["bundle"]?.string, let counts = made["counts"] else {
      throw AccountError("failed")
    }
    let some = LocalTasks.Counts(
      tasks: Int(counts["tasks"]?.int ?? 0), lists: counts["lists"]?.array?.count ?? 0,
      routines: Int(counts["habits"]?.int ?? 0))
    return Packed(
      bundle: bundle, counts: some,
      nothingMade: some == .init(tasks: 0, lists: 0, routines: 0) && counts["other"]?.int == 0)
  }

  /// Keeps the ids an account gave its lists, in the profile's own store. Not worth failing for.
  func remember(_ moved: String, _ bundle: String) async {
    _ = try? await account("restoreLocal", ["bundle": .string(bundle), "moved": .string(moved)])
  }

  func close() {
    driver?.close()
    driver = nil
    end(.done(call: .null, error: "closed"))
  }

  private func account(_ event: String, _ fields: [String: JSON]) async throws -> JSON {
    var all = fields
    all["feature"] = "account"
    all["event"] = .string(event)
    all["now"] = now()
    switch await run(.object(all), event) {
    case .account(_, let result):
      if result["outcome"] == "failed" { throw AccountError(result["code"]?.string ?? "failed") }
      return result
    case .done(_, let error): throw AccountError(error ?? "failed")
    default: throw AccountError("failed")
    }
  }

  /// One call at a time.
  private func run(_ event: JSON, _ call: String) async -> Note {
    await withCheckedContinuation { waiter in
      waiting = (call, waiter)
      driver?.send(event) {
        Task { @MainActor [weak self] in self?.end(.done(call: .null, error: "refused")) }
      }
    }
  }

  private func noted(_ note: Note) {
    switch note {
    case .done(let call, _) where call["call"]?.string == waiting?.call: end(note)
    case .account(let call, _) where call == waiting?.call: end(note)
    default: break
    }
  }

  private func end(_ note: Note) {
    let waiter = waiting
    waiting = nil
    waiter?.end.resume(returning: note)
  }
}
