import Foundation
import Testing

@testable import EnsydoKit

private let server = ProcessInfo.processInfo.environment["ENSYDO_TEST_SERVER"].flatMap {
  URL(string: $0)
}

/// Tasks made without an account go into one, against a real server (as `AccountTests`).
@MainActor
@Suite(.enabled(if: server != nil), .aFew)
struct LocalMoveTests {
  @MainActor struct Device {
    let keys = MemoryKeys()
    let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    func session() async -> Session {
      let s = Session(keys: keys, folder: folder)
      await s.start()
      return s
    }
    /// The stores here: one a profile.
    var stores: Int {
      ((try? FileManager.default.contentsOfDirectory(atPath: folder.path)) ?? [])
        .count { $0.hasSuffix(".db") }
    }
  }

  private let here = server ?? URL(string: "http://127.0.0.1:9")!
  private let nowhere = URL(string: "http://127.0.0.1:9")!
  private let email = "\(UUID().uuidString.lowercased())@example.com"
  private let password = "correct horse battery"
  private let words = Data("what the file says".utf8)

  private func wait(_ what: String, _ there: () -> Bool) async throws {
    for _ in 0..<1500 {
      if there() { return }
      try await Task.sleep(for: .milliseconds(10))
    }
    Issue.record("never: \(what)")
  }

  /// Closed, and its store's file whole: SQLite puts its side file away a moment later.
  private func closed(_ s: Session, _ device: Device) async throws {
    s.close()
    try await wait("the store closed") {
      let all = try? FileManager.default.contentsOfDirectory(atPath: device.folder.path)
      return all?.contains { $0.hasSuffix("-wal") } == false
    }
  }

  private func screen<M: Decodable & Sendable>(
    _ s: Session, _ key: ScreenKey, as _: M.Type, until: @escaping (M) -> Bool
  ) async throws -> M {
    let model = ScreenModel<M>(key, s.hub)
    let running = Task { await model.run() }
    defer { running.cancel() }
    try await wait("\(key)") { model.shown.model.map(until) == true }
    return try #require(model.shown.model)
  }

  private func titles(_ s: Session, _ list: String, count: Int) async throws -> [String] {
    try await screen(s, .list(list), as: ListScreen.self) {
      $0.parts.flatMap(\.rows).count >= count
    }.parts.flatMap(\.rows).map(\.task.title).sorted()
  }

  private func inbox(_ s: Session) async throws -> String {
    let browse = try await screen(s, .browse, as: Browse.self) { $0.inbox != nil }
    return try #require(browse.inbox).id
  }

  /// A device without an account: a task with a file in the Inbox, and a list with one task.
  private func written(_ device: Device) async throws -> Session {
    let s = await device.session()
    await s.startLocal()
    try #require(s.phase == .open)
    let list = try await inbox(s)
    let task = try #require(await s.add("Renew the passport", from: .list(list)))
    let garden = try #require(await s.createList("Garden"))
    await s.add("Water the plants", from: .list(garden))
    let file = try #require(await s.files.take(words, name: "form.txt", type: "text/plain"))
    s.files.attach([file], to: task)
    _ = try await screen(s, .task(task), as: TaskCard.self) { !$0.attachments.isEmpty }
    try await wait("the file attached") { s.files.uploads.isEmpty }
    return s
  }

  private func lists(_ s: Session) -> [String] {
    (s.browse.shown.model?.areas.flatMap(\.lists).map(\.name) ?? []).sorted()
  }

  /// The passport's file, fetched from the server by a device that never had it.
  private func fileElsewhere() async throws -> Data {
    let s = await Device().session()
    #expect(await s.signIn(server: here, email: email, password: password) == .signedIn)
    let rows = try await screen(s, .list(inbox(s)), as: ListScreen.self) {
      $0.parts.flatMap(\.rows).contains { $0.task.title == "Renew the passport" }
    }.parts.flatMap(\.rows)
    let task = try #require(rows.first { $0.task.title == "Renew the passport" }).id
    let card = try await screen(s, .task(task), as: TaskCard.self) { !$0.attachments.isEmpty }
    let attached = try #require(card.attachments.first)
    let file = try #require(await s.files.open(attached, of: task))
    defer { s.files.close(file) }
    #expect(lists(s).contains("Garden"))
    return try Data(contentsOf: file.url)
  }

  // @feature:sync.start
  @Test func startSyncingBringsEverythingIntoANewAccount() async throws {
    let phone = Device()
    let s = try await written(phone)
    #expect(await s.startSyncing() == nil)
    #expect(s.phase == .welcome && s.startingSync)
    #expect(await s.signUp(server: here, email: email, password: password) == .signedIn)
    #expect(s.phase == .open && s.localTasks == nil)
    try await wait("all of it on the server") { s.localWaiting == nil }
    #expect(phone.keys.read("aside") == nil)
    #expect(phone.stores == 1)
    #expect(try await titles(s, inbox(s), count: 1) == ["Renew the passport"])
    #expect(lists(s) == ["Garden"])
    #expect(try await fileElsewhere() == words)
  }

  // @feature:sync.start
  @Test func aStartSyncingGivenUpLeavesEverythingAsItWas() async throws {
    let phone = Device()
    let s = try await written(phone)
    #expect(await s.startSyncing() == nil)
    #expect(
      await s.signIn(server: here, email: email, password: password)
        == .failed("invalid_credentials"))
    await s.resumeLocal()
    #expect(s.phase == .open && s.server == nil && !s.startingSync)
    #expect(try await titles(s, inbox(s), count: 1) == ["Renew the passport"])
    // The app stopped at the log-in: the next start has the tasks again.
    #expect(await s.startSyncing() == nil)
    s.close()
    let again = await phone.session()
    #expect(again.phase == .open && again.server == nil)
    #expect(try await titles(again, inbox(again), count: 1) == ["Renew the passport"])
    #expect(phone.keys.read("aside") == nil && phone.stores == 1)
  }

  /// An account with a task in its Inbox.
  private func account() async throws {
    let web = await Device().session()
    #expect(await web.signUp(server: here, email: email, password: password) == .signedIn)
    await web.add("Call Ana", from: .list(try await inbox(web)))
    #expect(await web.sync())
  }

  // @feature:sync.local-tasks-choice
  @Test func theTasksHereJoinAnAccountsOwn() async throws {
    try await account()
    let phone = Device()
    let s = try await written(phone)
    #expect(await s.startSyncing() == nil)
    #expect(await s.signIn(server: here, email: email, password: password) == .signedIn)
    #expect(s.localTasks?.counts == .init(tasks: 2, lists: 1, routines: 0))
    // Not answered, and the app stopped: asked again.
    s.close()
    let again = await phone.session()
    #expect(again.phase == .open && again.localTasks?.counts?.tasks == 2)
    await again.addLocalTasks()
    #expect(again.localTasks == nil)
    try await wait("all of it on the server") { again.localWaiting == nil }
    #expect(try await titles(again, inbox(again), count: 2) == ["Call Ana", "Renew the passport"])
    #expect(lists(again) == ["Garden"])
    #expect(phone.stores == 1 && phone.keys.read("aside") == nil)
    #expect(try await fileElsewhere() == words)
  }

  // @feature:sync.local-tasks-choice
  @Test func keptHereOrDeletedTheAccountStaysAsItIs() async throws {
    try await account()
    let phone = Device()
    let s = try await written(phone)
    #expect(await s.startSyncing() == nil)
    #expect(await s.signIn(server: here, email: email, password: password) == .signedIn)
    await s.keepLocalOnly()
    #expect(s.phase == .open && s.server == nil && s.localTasks == nil && phone.stores == 1)
    #expect(try await titles(s, inbox(s), count: 1) == ["Renew the passport"])

    #expect(await s.startSyncing() == nil)
    #expect(await s.signIn(server: here, email: email, password: password) == .signedIn)
    await s.deleteLocalTasks()
    #expect(s.localTasks == nil && s.server != nil && phone.stores == 1)
    #expect(try await titles(s, inbox(s), count: 1) == ["Call Ana"])
    #expect(lists(s).isEmpty)
  }

  // @feature:sync.local-tasks-choice
  @Test func nothingMadeHereAsksNothing() async throws {
    try await account()
    let phone = Device()
    let s = await phone.session()
    await s.startLocal()
    #expect(await s.startSyncing() == nil)
    #expect(await s.signIn(server: here, email: email, password: password) == .signedIn)
    #expect(s.localTasks == nil && !s.startingSync && phone.stores == 1)
  }

  // @feature:sync.start
  @Test func offlineTheyWaitAndGoInLater() async throws {
    try await account()
    let phone = Device()
    let s = try await written(phone)
    #expect(await s.startSyncing() == nil)
    #expect(await s.signIn(server: here, email: email, password: password) == .signedIn)
    s.close()
    try move(phone, to: nowhere)
    let offline = await phone.session()
    await offline.addLocalTasks()
    #expect(offline.localTasks == nil)
    #expect(offline.localWaiting?.tasks == 2)
    #expect(phone.stores == 2)
    offline.close()
    try move(phone, to: here)
    let online = await phone.session()
    #expect(online.localTasks == nil)
    try await wait("all of it on the server") { online.localWaiting == nil }
    #expect(try await titles(online, inbox(online), count: 2) == ["Call Ana", "Renew the passport"])
    #expect(lists(online) == ["Garden"])
    #expect(phone.stores == 1)
  }

  // @feature:sync.start
  @Test func whatAnAddLeftOutStaysAndIsAddedAgain() async throws {
    let phone = Device()
    let s = try await written(phone)
    try await closed(s, phone)
    let files = FileManager.default
    let fewer = files.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    try files.copyItem(at: phone.folder, to: fewer)
    let whole = await phone.session()
    let list = try await inbox(whole)
    await whole.add("Pay the rent", from: .list(list))
    try await closed(whole, phone)
    let all = files.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    try files.moveItem(at: phone.folder, to: all)
    try files.moveItem(at: fewer, to: phone.folder)
    // The account gets all but that one, as if it couldn't be added.
    let less = await phone.session()
    #expect(await less.startSyncing() == nil)
    let kept = try #require(phone.keys.read("aside"))
    #expect(await less.signUp(server: here, email: email, password: password) == .signedIn)
    try await wait("the first ones on the server") { less.localWaiting == nil }
    try await closed(less, phone)
    for file in try files.contentsOfDirectory(atPath: all.path) {
      try files.copyItem(
        at: all.appendingPathComponent(file), to: phone.folder.appendingPathComponent(file))
    }
    let profile = try #require(phone.keys.read("profile"))
    let mine = try JSONDecoder().decode(Session.Profile.self, from: profile)
    var aside = try #require(JSONSerialization.jsonObject(with: kept) as? [String: Any])
    aside["into"] = mine.userId
    aside["join"] = true
    aside["added"] = true
    aside["skipped"] = true
    try phone.keys.write("aside", JSONSerialization.data(withJSONObject: aside))
    let again = await phone.session()
    try await wait("all of it on the server") { again.localWaiting == nil }
    #expect(
      try await titles(again, inbox(again), count: 2) == ["Pay the rent", "Renew the passport"])
    #expect(phone.stores == 1)
    again.close()
  }

  // @feature:settings.local-delete
  @Test func stoppedInALogOutTheAppOpensAgain() async throws {
    try await account()
    let phone = Device()
    let s = try await written(phone)
    #expect(await s.startSyncing() == nil)
    #expect(await s.signIn(server: here, email: email, password: password) == .signedIn)
    // The core emptied the account's store, and the app stopped there.
    let kept = try #require(phone.keys.read("profile"))
    let profile = try JSONDecoder().decode(Session.Profile.self, from: kept)
    _ = await s.account("signOut", ["force": true])
    s.close()
    try phone.keys.write("leaving", Data(profile.store.utf8))
    // Its tasks from before the account are there.
    let again = await phone.session()
    #expect(again.phase == .open && again.server == nil && phone.stores == 1)
    #expect(try await titles(again, inbox(again), count: 1) == ["Renew the passport"])
    #expect(phone.keys.read("leaving") == nil)
    again.close()
  }

  private func move(_ device: Device, to server: URL) throws {
    let kept = try #require(device.keys.read("profile"))
    var profile = try #require(JSONSerialization.jsonObject(with: kept) as? [String: Any])
    profile["server"] = server.absoluteString
    try device.keys.write("profile", JSONSerialization.data(withJSONObject: profile))
  }
}
