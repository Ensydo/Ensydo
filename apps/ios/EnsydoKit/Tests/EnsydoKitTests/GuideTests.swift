import Foundation
import Testing

@testable import EnsydoKit

/// The guide for someone new over the real core, as the app's session drives it.
@MainActor
struct GuideTests {
  private let keys = MemoryKeys()
  private let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)

  private func session(begins: Bool = true) async -> Session {
    let s = Session(keys: keys, folder: folder, notices: nil)
    s.guide.begins = begins
    await s.start()
    return s
  }

  private func wait(_ s: Session, _ what: Comment? = nil, until: () -> Bool) async throws {
    for _ in 0..<1000 {
      if until() { return }
      try await Task.sleep(for: .milliseconds(10))
    }
    Issue.record(what ?? "stuck at \(String(describing: s.guide.beat)), \(String(describing: s.guide.task))")
  }

  // @feature:onboarding.guide
  @Test func leadsThroughTheFirstTask() async throws {
    let s = await session()
    await s.startLocal()
    let guide = s.guide
    try await wait(s) { guide.beat == .add }
    #expect(guide.bubble([.plus])?.says == .welcome)
    guide.typing()
    #expect(guide.bubble([.plus])?.says == .add)

    let id = try #require(await s.add("Call Anna", from: .other))
    try await wait(s) { guide.beat == .open && guide.task?.id == id }
    #expect(guide.bubble([.row, .check])?.mark == .row)
    // Out of sight: nothing at first, then where it is.
    #expect(guide.bubble([]) == nil)
    #expect(guide.bubble([], missing: .away)?.button == .show)
    #expect(guide.task?.listName == nil)

    guide.opened(id)
    try await wait(s) { guide.beat == .when }
    #expect(guide.bubble(card: id, [.when, .more])?.says == .whenUndated)
    #expect(guide.bubble(card: "another", [.when, .more]) == nil)
    // Closed before that was on screen: it's to be opened again.
    guide.closed(id)
    #expect(guide.bubble([.row])?.says == .open)
    guide.opened(id)
    guide.showedWhen()
    guide.ok(.when)
    try await wait(s) { guide.beat == .more }
    #expect(guide.bubble(card: id, [.when, .more])?.mark == .more)
    #expect(guide.bubble([.row])?.says == .open)
    guide.closed(id)
    try await wait(s) { guide.beat == .finish }
    #expect(guide.bubble([.row, .check])?.mark == .check)

    s.complete([id])
    try await wait(s) { guide.beat == .routines }
    #expect(guide.bubble([.routines, .browse])?.mark == .routines)
    guide.ok(.routines)
    try await wait(s) { guide.beat == .calendar }
    #expect(guide.bubble([.routines, .browse])?.mark == .browse)
    #expect(guide.bubble([.routines, .browse, .calendar], browsing: true)?.mark == .calendar)
    guide.went()
    try await wait(s) { !guide.running }
    #expect(s.undoable?.kind == "guideDoneAway")
    #expect(s.undoable?.canUndo == false)
    #expect(s.problem == nil)
    s.close()

    // Over for good.
    let again = await session()
    try await wait(again) { again.first.screen?.begun == true }
    try await Task.sleep(for: .milliseconds(200))
    #expect(!again.guide.running)
  }

  // @feature:onboarding.guide
  @Test func skippedItComesBackWithUndoAndFromHelp() async throws {
    let s = await session()
    await s.startLocal()
    try await wait(s) { s.guide.beat == .add }
    let id = try #require(await s.add("Water the plants every sunday", from: .other))
    try await wait(s) { s.guide.task?.id == id }
    #expect(s.guide.task?.isRepeating == true)
    s.guide.skip()
    try await wait(s) { !s.guide.running && s.undoable != nil }
    let toast = try #require(s.undoable)
    #expect(toast.kind == "guideSkipped" && toast.canUndo)
    s.undo(toast)
    try await wait(s) { s.guide.beat == .open && s.guide.taskId == id }
    s.guide.skip()
    try await wait(s) { !s.guide.running }
    s.guide.restart()
    try await wait(s) { s.guide.beat == .add }
    #expect(s.guide.bubble([.plus])?.says == .welcome)
  }

  // @feature:onboarding.guide
  @Test func oneThatRepeatsTickedOffLeadsOnToo() async throws {
    let s = await session()
    await s.startLocal()
    try await wait(s) { s.guide.beat == .add }
    let id = try #require(await s.add("Water the plants every sunday", from: .other))
    try await wait(s) { s.guide.beat == .open && s.guide.task?.isRepeating == true }
    let other = try #require(await s.add("Call Anna", from: .other))
    s.complete([other])
    try await Task.sleep(for: .milliseconds(200))
    #expect(s.guide.beat == .open)
    s.complete([id])
    try await wait(s) { s.guide.beat == .routines }
  }

  // @feature:onboarding.guide
  @Test func aTrashedTaskLeadsBackAndARestartGoesOn() async throws {
    let s = await session()
    await s.startLocal()
    try await wait(s) { s.guide.beat == .add }
    let id = try #require(await s.add("Call Anna", from: .other))
    try await wait(s) { s.guide.beat == .open && s.guide.task != nil }
    s.trash([id])
    try await wait(s) { s.guide.beat == .add }
    try await wait(s) { s.undoable?.kind == "trashed" }
    s.undo(try #require(s.undoable))
    try await wait(s) { s.guide.beat == .open && s.guide.taskId == id }
    s.close()
    #expect(!s.guide.running)

    let again = await session()
    try await wait(again) { again.guide.beat == .open && again.guide.task?.id == id }
  }

  // @feature:onboarding.guide
  @Test func offItOnlyBeginsFromHelp() async throws {
    let s = await session(begins: false)
    await s.startLocal()
    try await wait(s) { s.first.screen != nil }
    try await Task.sleep(for: .milliseconds(200))
    #expect(!s.guide.running)
    s.guide.restart()
    try await wait(s) { s.guide.beat == .add }
  }
}
