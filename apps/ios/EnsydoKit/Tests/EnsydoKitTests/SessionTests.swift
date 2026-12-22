import Foundation
import Testing

@testable import EnsydoKit

/// The driver, the hub and the models against the real core and a store on disk.
@MainActor
struct SessionTests {
  let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
  let keys = MemoryKeys()
  /// Tuesday 2026-11-10, 9:41 in Berlin.
  nonisolated static let now = ISO8601DateFormatter().date(from: "2026-11-10T09:41:00+01:00")!

  func session() -> Session {
    Session(
      keys: keys, folder: folder,
      locality: Locality(
        zone: "Europe/Berlin", language: "en", dayFirst: true, weekStartsOn: 1, inboxName: "Inbox"),
      clock: { Self.now })
  }

  /// A session with a new local profile.
  func started() async throws -> Session {
    let s = session()
    await s.start()
    #expect(s.phase == .welcome)
    await s.startLocal()
    try #require(s.phase == .open)
    return s
  }

  /// The screen once it meets `until`; what it was last if that takes over 5 s.
  func screen<M: Decodable & Sendable>(
    _ s: Session, _ key: ScreenKey, as _: M.Type = M.self, until: (M) -> Bool = { (_: M) in true }
  ) async throws -> M {
    let model = ScreenModel<M>(key, s.hub)
    let running = Task { await model.run() }
    defer { running.cancel() }
    for _ in 0..<500 {
      if let m = model.shown.model, until(m) { return m }
      try await Task.sleep(for: .milliseconds(10))
    }
    return try #require(model.shown.model)
  }

  @Test func localModeStartsWithAnInboxAndOpensAgain() async throws {
    let s = try await started()
    let inbox = try #require(try await screen(s, .browse, as: Browse.self) { $0.inbox != nil }.inbox)
    await s.add("Look into a standing desk", from: .other)

    let again = session()
    await again.start()
    #expect(again.phase == .open)
    let list = try await screen(again, .list(inbox.id), as: ListScreen.self) { !$0.parts.isEmpty }
    #expect(list.inbox)
    #expect(list.parts.flatMap(\.rows).map(\.task.title) == ["Look into a standing desk"])
  }

  @Test func aKeyThatDoesNotOpenTheStoreKeepsTheData() async throws {
    _ = try await started()
    let kept = try FileManager.default.contentsOfDirectory(atPath: folder.path).sorted()
    // The Keychain's profile replaced by another device's.
    let other = MemoryKeys()
    let s = Session(keys: other, folder: folder, clock: { Self.now })
    await s.start()
    #expect(s.phase == .welcome)
    var profile = try JSON(text: String(decoding: keys.read("profile")!, as: UTF8.self))
    guard case .object(var o) = profile else { return }
    o["storageKey"] = .string(Data(repeating: 7, count: 32).base64EncodedString())
    profile = .object(o)
    keys.write("profile", Data(profile.text.utf8))
    let locked = session()
    await locked.start()
    guard case .failed = locked.phase else {
      Issue.record("opened with a wrong key: \(locked.phase)")
      return
    }
    #expect(try FileManager.default.contentsOfDirectory(atPath: folder.path).sorted() == kept)
  }

  /// iOS keeps a deleted app's Keychain, but not its files.
  @Test func installedAgainStartsAnew() async throws {
    _ = try await started()
    try FileManager.default.removeItem(at: folder)
    _ = try await started()
  }

  @Test func aTaskAddedOnTodayIsThereTickedAndBroughtBack() async throws {
    let s = try await started()
    let id = try #require(await s.add("Call Grandma 18:00 #family", from: .today))
    let today = try await screen(s, .today, as: Today.self) { $0.open == 1 }
    let row = try #require(today.groups.first?.rows.first)
    #expect(row.id == id)
    #expect(row.title.hasPrefix("Call Grandma"))
    #expect(row.tags == ["family"])
    #expect(row.when?.date.time == "18:00")

    s.complete([id])
    let ticked = try await screen(s, .today, as: Today.self) { $0.open == 0 }
    #expect(ticked.done.map(\.id) == [id])
    let undoable = try #require(s.undoable)
    #expect(undoable.kind == "done")
    s.undo(undoable)
    let back = try await screen(s, .today, as: Today.self) { $0.open == 1 }
    #expect(back.done.isEmpty)
  }

  @Test func theDemoFillsTodayAndTheLists() async throws {
    let s = try await started()
    await s.fillDemo()
    #expect(s.problem == nil)
    let browse = try await screen(s, .browse, as: Browse.self)
    let places = browse.areas.flatMap(\.lists)
    #expect(places.map(\.name) == ["Home", "Moving to the new flat", "Work", "Groceries"])
    #expect(places.first?.icon == .lucide("house"))
    let today = try await screen(s, .today, as: Today.self) { $0.done.count == 1 }
    let titles = today.groups.flatMap { g in g.rows.map { "\(g.name): \($0.title)" } }
    #expect(
      titles.sorted() == [
        "Home: Pay the electricity bill", "Home: Water the plants", "Inbox: Book a table for four",
        "Moving to the new flat: Order internet for the new flat",
        "Work: Update the client on the timeline",
      ])
    #expect(today.evening.map(\.title) == ["Call Grandma"])
    let move = try await screen(s, .list(places[1].id), as: ListScreen.self)
    #expect(move.parts.flatMap(\.rows).count == 7)
  }

  @Test func whatIsTypedIsReadBeforeItIsAdded() async throws {
    let s = try await started()
    let read = try #require(await s.preview("Dentist tomorrow 08:30 #health !high"))
    #expect(read.text == "Dentist")
    #expect(read.start == .init(date: "2026-11-11", time: "08:30"))
    #expect(read.tags == ["health"])
    #expect(read.priority == 3)
  }

  @Test func aListThatIsGoneIsMissing() async throws {
    let s = try await started()
    let model = ScreenModel<ListScreen>(.list("nope"), s.hub)
    let running = Task { await model.run() }
    defer { running.cancel() }
    for _ in 0..<200 {
      if case .missing = model.shown { return }
      try await Task.sleep(for: .milliseconds(10))
    }
    Issue.record("not missing: \(model.shown)")
  }
}
