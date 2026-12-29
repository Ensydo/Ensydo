import Foundation
import Testing

@testable import EnsydoKit

/// Get started over the real core, as the app's session drives it.
@MainActor
struct FirstStepsTests {
  private final class Center: NoticeCenter {
    var says = false
    func allowed(asking: Bool) async -> Bool {
      if asking { says = true }
      return says
    }
    func pending() async -> [String: String] { [:] }
    func add(_ request: NoticeRequest) async {}
    func removePending(_ ids: [String]) {}
    func delivered() async -> [String: [String]] { [:] }
    func removeDelivered(_ ids: [String]) {}
    func tell(_ news: NewsRequest) async {}
    func words(_ notice: Notice) -> NoticeWords { .init(title: "", body: "") }
    var told: Set<String> = []
  }

  private let keys = MemoryKeys()
  private let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)

  private func session(_ center: Center? = nil) async -> Session {
    let s = Session(keys: keys, folder: folder, notices: center)
    await s.start()
    return s
  }

  /// The steps once they meet `until`.
  @discardableResult
  private func steps(
    _ s: Session, _ what: Comment? = nil, until: (StartScreen) -> Bool
  ) async throws -> StartScreen {
    for _ in 0..<1000 {
      if let m = s.first.screen, until(m) { return m }
      try await Task.sleep(for: .milliseconds(10))
    }
    Issue.record(what ?? "the steps never got there: \(String(describing: s.first.screen))")
    return try #require(s.first.screen)
  }

  private func state(_ m: StartScreen, _ id: String) -> String? {
    m.steps.first { $0.id == id }?.state
  }

  // @feature:onboarding.get-started
  @Test func beginsWithTheFirstTask() async throws {
    let s = await session()
    await s.startLocal()
    let none = try await steps(s) { !$0.begun }
    #expect(!none.shown)
    await s.add("Renew the passport", from: .other)
    let m = try await steps(s) { $0.shown && $0.fresh.isEmpty }
    // No notifications without iOS's: that step isn't offered.
    #expect(m.steps.map(\.id) == ["task", "showcase", "date", "devices", "backup", "import"])
    #expect(state(m, "task") == "done")
    #expect(m.card == "showcase")
    // Other devices aren’t the card on the first day, only in the list.
    #expect(state(m, "devices") == "open")
    #expect(m.dateTask != nil)

    s.first.skip("showcase")
    #expect(try await steps(s) { $0.done == 2 }.card == "date")
    await s.add("Water the plants tomorrow", from: .other)
    try await steps(s) { state($0, "date") == "done" }
    s.close()

    // What was done stays so, also after a restart.
    let again = await session()
    let kept = try await steps(again) { $0.shown }
    #expect(state(kept, "showcase") == "skipped")
    #expect(state(kept, "date") == "done")
  }

  // @feature:onboarding.get-started
  @Test func hidesAndComesBack() async throws {
    let s = await session()
    await s.startLocal()
    await s.add("Renew the passport", from: .other)
    try await steps(s) { $0.shown }
    s.first.hide()
    try await steps(s) { $0.hidden && !$0.shown }
    let toast = try #require(s.undoable)
    #expect(toast.kind == "startHidden")
    s.undo(toast)
    try await steps(s) { $0.shown }
    s.first.hide()
    try await steps(s) { $0.hidden }
    s.first.open()
    try await steps(s) { $0.shown }
    #expect(s.first.expanded)
  }

  // @feature:backup.local-setup
  @Test func aBackupPutOffAsksAgainAndOneMadeIsDone() async throws {
    let s = await session()
    await s.startLocal()
    for i in 1...2 { await s.add("Task \(i) tomorrow", from: .other) }
    s.first.skip("showcase")
    s.first.skip("import")
    // Asked first: where the tasks also are decides whether a backup is needed.
    try await steps(s) { state($0, "import") == "skipped" && $0.card == nil }
    s.first.onlyHere()
    try await steps(s) { $0.card == "backup" && $0.tasks == 2 }
    s.first.later()
    #expect(s.undoable?.kind == "startLater")
    try await steps(s) { $0.shown && $0.card == nil }
    for i in 3...5 { await s.add("Task \(i)", from: .other) }
    try await steps(s) { $0.card == "backup" }
    s.first.backedUp()
    try await steps(s) { $0.open == 0 }
    #expect(s.undoable?.kind == "startDone")
    #expect(!(s.first.screen?.shown ?? true))
  }

  // @feature:onboarding.get-started
  @Test func allowingNotificationsIsAStep() async throws {
    let center = Center()
    let s = await session(center)
    await s.startLocal()
    await s.add("Renew the passport", from: .other)
    try await steps(s) { $0.card == "showcase" }
    s.first.skip("showcase")
    try await steps(s) { $0.card == "reminders" }
    #expect(await s.first.allowNotifications())
    try await steps(s) { state($0, "reminders") == "done" }
  }

  // @feature:onboarding.tour
  @Test func theTourOpensItsOwnListWhileOthersAreMade() async throws {
    let s = await session()
    await s.startLocal()
    for i in 0..<5 {
      async let tour = s.takeTour(personal: "Personal")
      async let list = s.createList("Work \(i)")
      let (first, work) = await (tour, list)
      let lists = try #require(s.browse.shown.model).areas.flatMap(\.lists)
      #expect(lists.first { $0.id == work }?.name == "Work \(i)")
      #expect(first != nil && first != work)
      #expect(lists.first { $0.id == first }?.name.hasPrefix("Work") == false)
    }
  }

  // @feature:onboarding.tour
  @Test func theTourComesAndGoes() async throws {
    let s = await session()
    await s.startLocal()
    await s.add("Renew the passport", from: .other)
    try await steps(s) { $0.card == "showcase" }
    let id = try #require(await s.takeTour(personal: "Personal"))
    try await steps(s) { state($0, "showcase") == "done" }
    let list = ScreenModel<ListScreen>(.list(id), s.hub)
    let running = Task { await list.run() }
    defer { running.cancel() }
    for _ in 0..<500 where list.shown.model == nil { try await Task.sleep(for: .milliseconds(10)) }
    #expect(list.shown.model?.tour == true)
    let places = s.browse.shown.model?.areas.count ?? 0
    s.endTour(id)
    for _ in 0..<500 where s.browse.shown.model?.areas.count == places {
      try await Task.sleep(for: .milliseconds(10))
    }
    #expect((s.browse.shown.model?.areas.count ?? 0) < places)
    #expect(s.undoable?.kind == "tourEnded")
  }
}
