import Foundation
import Testing

@testable import EnsydoKit

/// What Search offers again, after the app was ended too.
@MainActor
struct RecentsTests {
  private let keys = MemoryKeys()
  private let list = "0d4bd1a2-7c1b-4f0e-9a51-0c7a4b1d2e3f"

  private func until(_ what: () -> Bool) async {
    for _ in 0..<500 where !what() { try? await Task.sleep(for: .milliseconds(10)) }
  }

  private func opened(_ store: String = "a") -> Recents {
    let recents = Recents(keys)
    recents.open(store)
    return recents
  }

  private func holds(_ word: String) -> Bool {
    keys.read(Recents.name).map { String(decoding: $0, as: UTF8.self).contains(word) } ?? false
  }

  // @feature:search.recent
  // @feature:views.jump-to-recent
  @Test func whatWasOpenedAndSearchedForIsThereAgain() async throws {
    let first = opened()
    first.opened(task: "one")
    first.opened(task: "two")
    first.opened(task: "one")
    first.opened(.list(list))
    first.opened(.page(.today))
    let search = try #require(Recents.Search([.init(tag: "garden")], " beans "))
    first.searched(search)
    first.searched(Recents.Search([], "  "))
    #expect(first.searches.count == 1)
    await until { holds("beans") }

    let again = opened()
    await until { !again.searches.isEmpty }
    #expect(again.tasks == ["one", "two"])
    #expect(again.places == [.page(.today), .list(list)])
    #expect(again.searches == [search])
    #expect(again.searches.first?.words == "beans")
  }

  @Test func whatIsOpenedBeforeTheOldOnesAreReadComesFirst() async {
    let first = opened()
    first.opened(task: "old")
    await until { holds("old") }
    let again = opened()
    again.opened(task: "new")
    await until { again.tasks.count == 2 }
    #expect(again.tasks == ["new", "old"])
    await until { holds("new") }
    #expect(holds("old"))
  }

  @Test func onlyTheLastFewAreKept() throws {
    let recents = opened()
    for n in 1...30 {
      recents.opened(task: "\(n)")
      recents.searched(Recents.Search([], "\(n)"))
    }
    #expect(recents.tasks.count == 20 && recents.tasks.first == "30")
    #expect(recents.searches.map(\.words) == ["30", "29", "28", "27", "26"])
  }

  @Test func anotherProfileSeesNoneOfThem() async {
    let first = opened("a")
    first.searched(Recents.Search([], "beans"))
    await until { holds("beans") }
    let other = opened("b")
    await until { !holds("beans") }
    #expect(!holds("beans"))
    #expect(other.searches.isEmpty)
  }

  @Test func forgettingAProfileTakesOnlyItsOwn() async {
    let recents = opened("a")
    recents.searched(Recents.Search([], "beans"))
    recents.forget("b")
    await until { holds("beans") }
    #expect(holds("beans") && recents.searches.count == 1)
    recents.forget("a")
    #expect(recents.searches.isEmpty)
    await until { keys.read(Recents.name) == nil }
    #expect(keys.read(Recents.name) == nil)
  }

  @Test func whatWaitsForItsLoginStays() async throws {
    let recents = opened("a")
    recents.searched(Recents.Search([], "beans"))
    await until { holds("beans") }
    let next = Recents(keys)
    next.tidy(but: ["b", "a"])
    try await Task.sleep(for: .milliseconds(200))
    #expect(holds("beans"))
    next.tidy(but: ["b"])
    await until { keys.read(Recents.name) == nil }
    #expect(keys.read(Recents.name) == nil)
  }

  /// The Keychain is shut until the phone was unlocked once: that isn't "nothing kept".
  @Test func whatCannotBeReadIsNotWrittenOver() async throws {
    let shut = Shut()
    let recents = Recents(shut)
    recents.open("a")
    recents.opened(task: "one")
    try await Task.sleep(for: .milliseconds(200))
    #expect(recents.tasks == ["one"])
    #expect(!shut.written.value)
  }

  private final class Flag: @unchecked Sendable { var value = false }
  private struct Shut: KeyStore {
    let written = Flag()
    func read(_ name: String) throws -> Data? { throw KeyStoreError(status: -25308) }
    func write(_ name: String, _ value: Data) throws { written.value = true }
    func delete(_ name: String) throws { written.value = true }
  }
}

extension SessionTests {
  // @feature:search.recent
  @Test func aSessionKeepsItsRecentsUntilItsProfileGoes() async throws {
    let s = try await started()
    let id = try #require(await s.add("Pay the rent today", from: .today))
    s.recents.opened(task: id)
    s.recents.searched(Recents.Search([], "rent"))
    await until { keys.read(Recents.name) != nil }
    s.close()

    let again = session()
    await again.start()
    await until { !again.recents.searches.isEmpty }
    #expect(again.recents.tasks == [id])
    #expect(again.recents.searches.map(\.words) == ["rent"])
    again.remove(try #require(again.kept))
    await until { keys.read(Recents.name) == nil }
    #expect(keys.read(Recents.name) == nil)
    #expect(again.recents.searches.isEmpty)
  }

  /// iOS keeps the Keychain of an app that was deleted.
  @Test func recentsOfAProfileThatIsntThereAnyMoreGo() async throws {
    let s = try await started()
    s.recents.searched(Recents.Search([], "rent"))
    await until { keys.read(Recents.name) != nil }
    s.close()
    // The database closes a little later, and SQLite then deletes its two files beside it itself:
    // deleting the folder at the same moment fails on one that has just gone.
    func beside() throws -> [String] {
      try FileManager.default.contentsOfDirectory(atPath: folder.path)
        .filter { $0.hasSuffix("-wal") || $0.hasSuffix("-shm") }
    }
    await until { (try? beside()) == [] }
    try #require(try beside() == [], "the database is still open")
    try FileManager.default.removeItem(at: folder)

    let again = session()
    await again.start()
    #expect(again.phase == .welcome)
    await until { keys.read(Recents.name) == nil }
    #expect(keys.read(Recents.name) == nil)
  }
}
