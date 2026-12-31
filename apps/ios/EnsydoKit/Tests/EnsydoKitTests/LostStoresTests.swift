import Foundation
import Testing

@testable import EnsydoKit

private let server = ProcessInfo.processInfo.environment["ENSYDO_TEST_SERVER"].flatMap {
  URL(string: $0)
}

/// A store whose key the Keychain has lost, or that came to another phone without it.
@MainActor
struct LostStoresTests {
  let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)

  private func session(_ keys: any KeyStore) async -> Session {
    let s = Session(keys: keys, folder: folder)
    await s.start()
    return s
  }

  private var files: [String] {
    ((try? FileManager.default.contentsOfDirectory(atPath: folder.path)) ?? []).sorted()
  }

  private func until(_ what: () -> Bool) async {
    for _ in 0..<1000 where !what() { try? await Task.sleep(for: .milliseconds(10)) }
  }

  /// The way back is written behind the app's back.
  private func way(opens: Bool) async throws {
    await until {
      files.contains { name in
        name.hasSuffix(".way")
          && (try? String(contentsOf: folder.appendingPathComponent(name), encoding: .utf8))
            .map { $0.contains(opens ? "\"recovery\"" : "\"userId\"") } == true
      }
    }
    try #require(files.contains { $0.hasSuffix(".way") })
  }

  /// The closed store's journal is in its file.
  private func folded() async { await until { !files.contains { $0.hasSuffix("-wal") } } }

  /// A local profile with a list, closed again; its recovery key if it was shown.
  private func made(_ list: String, key: Bool) async throws -> String? {
    let s = await session(MemoryKeys())
    if s.phase != .welcome { s.startOver() }
    await s.startLocal()
    try #require(s.phase == .open)
    _ = try #require(await s.createList(list))
    let shown = key ? try await s.makeLocalRecoveryKey().get() : nil
    if let shown { #expect(await s.saveRecoveryKey(typed: shown) == nil) }
    try await way(opens: key)
    s.close()
    await folded()
    return shown
  }

  private func has(_ list: String, _ s: Session) async -> Bool {
    let lists = ScreenModel<Browse>(.browse, s.hub)
    let running = Task { await lists.run() }
    defer { running.cancel() }
    let there = { lists.shown.model.map { String(describing: $0).contains(list) } ?? false }
    await until(there)
    return there()
  }

  // @feature:app.lost-key
  @Test func aRecoveryKeyOpensALocalProfileThatLostItsKey() async throws {
    let key = try #require(try await made("Garden", key: true))
    let keys = MemoryKeys()
    let s = await session(keys)
    #expect(s.phase == .failed(Session.noKey))
    let lost = try #require(s.lost.first)
    #expect(s.lost.count == 1)
    #expect(lost.whose == .local)
    #expect(lost.opens)
    #expect(abs(lost.lastUsed.timeIntervalSinceNow) < 600)
    #expect(await s.bringBack(lost.id, recoveryKey: "nonsense") == .wrong)
    #expect(await s.bringBack(lost.id, recoveryKey: String(repeating: "A", count: 32)) == .wrong)
    #expect(s.phase == .failed(Session.noKey))
    #expect(await s.bringBack(lost.id, recoveryKey: key) == nil)
    #expect(s.phase == .open)
    #expect(s.lost.isEmpty)
    #expect(await has("Garden", s))
    s.close()
    // With a key of its own again.
    let next = await session(keys)
    #expect(next.phase == .open)
    #expect(await has("Garden", next))
  }

  // @feature:app.lost-key
  @Test func whatWasLeftBehindCanStillBeOpened() async throws {
    let key = try #require(try await made("Garden", key: true))
    let s = await session(MemoryKeys())
    s.startOver()
    #expect(s.phase == .welcome)
    // It isn't said again at every start.
    let next = await session(MemoryKeys())
    #expect(next.phase == .welcome)
    let id = try #require(next.lost.first?.id)
    next.showLost()
    #expect(next.phase == .failed(Session.noKey))
    #expect(await next.bringBack(id, recoveryKey: key) == nil)
    #expect(await has("Garden", next))
    #expect(!files.contains { $0.hasSuffix(".aside") })
  }

  // @feature:app.lost-key
  @Test func onlyTheUserDeletesWhatNothingOpens() async throws {
    _ = try await made("Garden", key: false)
    let s = await session(MemoryKeys())
    let lost = try #require(s.lost.first)
    #expect(lost.whose == .local)
    #expect(!lost.opens)
    #expect(await s.bringBack(lost.id, recoveryKey: String(repeating: "A", count: 32)) == .closed)
    s.startOver()
    await s.startLocal()
    #expect(s.lost.map(\.id) == [lost.id])
    #expect(!s.lostGoesToo)
    #expect(await s.deleteLocal() == nil)
    #expect(s.lost.map(\.id) == [lost.id])
    s.deleteLost(lost.id)
    #expect(s.lost.isEmpty)
    #expect(files.isEmpty)
  }

  /// The first versions renamed one that was put aside.
  @Test func theOldNameOfOnePutAsideIsRead() async throws {
    let key = try #require(try await made("Garden", key: true))
    let db = try #require(files.first { $0.hasSuffix(".db") })
    try FileManager.default.moveItem(
      at: folder.appendingPathComponent(db), to: folder.appendingPathComponent("\(db).unreadable"))
    let s = await session(MemoryKeys())
    #expect(s.phase == .welcome)
    #expect(await s.bringBack(try #require(s.lost.first?.id), recoveryKey: key) == nil)
    #expect(await has("Garden", s))
  }

  /// The Keychain can't be read before the phone was unlocked once: that has lost nothing.
  @Test func aKeychainThatFailsForNowHasLostNothing() async throws {
    struct Shut: KeyStore {
      func read(_ name: String) throws -> Data? { throw KeyStoreError(status: -25308) }
      func write(_ name: String, _ value: Data) throws { throw KeyStoreError(status: -25308) }
      func delete(_ name: String) throws { throw KeyStoreError(status: -25308) }
    }
    _ = try await made("Garden", key: false)
    let before = files
    let s = await session(Shut())
    #expect(s.phase != .failed(Session.noKey))
    #expect(s.phase != .welcome)
    #expect(s.lost.isEmpty)
    #expect(files == before)
  }

  // MARK: An account's

  private func account(_ list: String) async throws -> (email: String, password: String) {
    let me = (email: "\(UUID().uuidString.lowercased())@example.com", password: UUID().uuidString)
    let s = await session(MemoryKeys())
    #expect(
      await s.signUp(server: try #require(server), email: me.email, password: me.password) == .signedIn)
    #expect(await s.sync())
    _ = try #require(await s.createList(list))
    try await way(opens: false)
    s.close()
    await folded()
    return me
  }

  // @feature:app.lost-key
  @Test(.enabled(if: server != nil)) func aLogInOpensTheAccountsOlderStore() async throws {
    let server = try #require(server)
    let me = try await account("Never synced")
    let old = try #require(files.first { $0.hasSuffix(".db") })
    let keys = MemoryKeys()
    let s = await session(keys)
    #expect(s.phase == .failed(Session.noKey))
    let lost = try #require(s.lost.first)
    #expect(lost.whose == .account(server.absoluteString))
    #expect(lost.opens)
    s.startOver()
    #expect(await s.signIn(server: server, email: me.email, password: me.password) == .signedIn)
    #expect(s.phase == .open)
    #expect(s.lostSaid == nil)
    #expect(s.lost.isEmpty)
    #expect(await has("Never synced", s))
    #expect(files.filter { $0.hasSuffix(".db") } == [old])
    #expect(await s.sync())
    s.close()
    let next = await session(keys)
    #expect(next.phase == .open)
    #expect(await has("Never synced", next))
    // It's the account's again, and goes with it.
    #expect(await next.signOut(force: true) == .signedOut)
    #expect(files.isEmpty)
  }

  // @feature:app.lost-key
  @Test(.enabled(if: server != nil)) func anothersLogInLeavesItAlone() async throws {
    let server = try #require(server)
    let me = try await account("Mine")
    let s = await session(MemoryKeys())
    s.startOver()
    let id = try #require(s.lost.first?.id)
    #expect(
      await s.signUp(
        server: server, email: "\(UUID().uuidString.lowercased())@example.com",
        password: UUID().uuidString) == .signedIn)
    #expect(s.lostSaid == nil)
    #expect(!s.lostGoesToo)
    #expect(await s.signOut(force: true) == .signedOut)
    #expect(s.lost.map(\.id) == [id])
    #expect(await s.signIn(server: server, email: me.email, password: me.password) == .signedIn)
    #expect(await has("Mine", s))
  }

  /// What's beside the store leads to another one's key: the log-in goes on without it.
  // @feature:app.lost-key
  @Test(.enabled(if: server != nil)) func aStoreTheLogInDoesNotOpenStays() async throws {
    let server = try #require(server)
    let me = try await account("Closed")
    let db = folder.appendingPathComponent(try #require(files.first { $0.hasSuffix(".db") }))
    // The database of a third one, under this one's name.
    let there = Session(
      keys: MemoryKeys(), folder: folder.appendingPathExtension("other"))
    await there.start()
    await there.startLocal()
    there.close()
    let other = folder.appendingPathExtension("other")
    await until {
      !((try? FileManager.default.contentsOfDirectory(atPath: other.path)) ?? [])
        .contains { $0.hasSuffix("-wal") }
    }
    let theirs = try #require(
      try FileManager.default.contentsOfDirectory(atPath: other.path).first { $0.hasSuffix(".db") })
    for end in ["", "-wal", "-shm"] {
      let to = URL(fileURLWithPath: db.path + end)
      try? FileManager.default.removeItem(at: to)
      try? FileManager.default.copyItem(at: other.appendingPathComponent(theirs + end), to: to)
    }
    let s = await session(MemoryKeys())
    let id = try #require(s.lost.first?.id)
    s.startOver()
    #expect(await s.signIn(server: server, email: me.email, password: me.password) == .signedIn)
    #expect(s.phase == .open)
    #expect(s.lostSaid != nil)
    s.lostHeard()
    #expect(s.lostSaid == nil)
    #expect(s.lost.map(\.id) == [id])
    // It's this account's: the log-out asks, and then it goes too.
    #expect(s.lostGoesToo)
    #expect(await s.sync())
    #expect(await s.signOut() == .lost)
    #expect(s.phase == .open)
    // Kept, it's there for the next log-in, and the log-out after it.
    #expect(await s.signOut(lost: false) == .signedOut)
    #expect(s.lost.map(\.id) == [id])
    #expect(await s.signIn(server: server, email: me.email, password: me.password) == .signedIn)
    #expect(s.lost.map(\.id) == [id])
    #expect(await s.signOut(lost: true) == .signedOut)
    #expect(files.isEmpty)
  }
}
