import Foundation
import Testing

@testable import EnsydoKit

/// What's half typed on a task's card, against the real core and a store on disk.
@MainActor
struct CardLinesTests {
  private let base = SessionTests()

  /// A session with one task in the Inbox.
  private func one() async throws -> (Session, inbox: String, task: String) {
    let s = try await base.started()
    let inbox = try #require(
      try await base.screen(s, .browse, as: Browse.self) { $0.inbox != nil }.inbox)
    await s.add("Water the plants", from: .other)
    let list = try await base.screen(s, .list(inbox.id), as: ListScreen.self) {
      !$0.parts.flatMap(\.rows).isEmpty
    }
    return (s, inbox.id, try #require(list.parts.flatMap(\.rows).first?.task.id))
  }

  private func opened(_ task: String, _ s: Session, former: [String] = []) async -> CardLines {
    let lines = CardLines(task, s.hub)
    for field in CardLines.Field.allCases { await lines.bring(field, former: former) }
    return lines
  }

  // @feature:tasks.open-details
  @Test func aHalfTypedLineIsThereAgainAfterTheAppEnded() async throws {
    let (s, _, task) = try await one()
    let typed = await opened(task, s)
    #expect(!typed.some)
    typed.item = "Fill the "
    typed.subtask = "Buy a"
    typed.keep()
    _ = await opened(task, s)

    let again = base.session()
    await again.start()
    let lines = await opened(task, again)
    #expect(lines.item == "Fill the ")
    #expect(lines.subtask == "Buy a")
    #expect(!(await opened("another", again)).some)
  }

  // @feature:tasks.open-details
  @Test func anAddedLineIsntThereAgain() async throws {
    let (s, _, task) = try await one()
    s.checklist(task, .mode(true))
    let typed = await opened(task, s)
    typed.item = "Fill the can"
    typed.keep()
    typed.take(.item) { s.checklist(task, .add($0)) }
    #expect(typed.item.isEmpty)
    _ = try await base.screen(s, .task(task), as: TaskCard.self) { !$0.checklist.isEmpty }
    try await Task.sleep(for: .milliseconds(200))
    #expect(!(await opened(task, s)).some)
  }

  // @feature:tasks.open-details
  // @feature:tasks.move
  @Test func aHalfTypedLineGoesWithItsTaskToAnotherList() async throws {
    let (s, _, task) = try await one()
    let list = try #require(await s.createList("Home"))
    let typed = await opened(task, s)
    typed.item = "Fill the "
    s.move([task], to: list)
    let moved = try await base.screen(s, .list(list), as: ListScreen.self) {
      !$0.parts.flatMap(\.rows).isEmpty
    }
    let id = try #require(moved.parts.flatMap(\.rows).first?.task.id)
    #expect(id != task)
    // The card it was typed on closes only now.
    typed.keep()
    let card = try await base.screen(s, .task(id), as: TaskCard.self)
    let former = try #require(card.former)
    #expect((await opened(id, s, former: former)).item == "Fill the ")
    // It's kept under the new id alone.
    #expect((await opened(id, s)).item == "Fill the ")
    #expect(!(await opened(task, s)).some)
  }

  // @feature:tasks.open-details
  @Test func whatWasTypedMeanwhileCountsNotWhatWasKept() async throws {
    let (s, _, task) = try await one()
    let first = await opened(task, s)
    first.item = "Old"
    first.keep()
    let second = CardLines(task, s.hub)
    second.item = "New"
    await second.bring(.item, former: [])
    #expect(second.item == "New")
    second.item = ""
    second.keep()
    #expect(!(await opened(task, s)).some)
  }

  // @feature:tasks.open-details
  // @feature:tasks.delete
  @Test func aDeletedTaskThatsRestoredHasItsHalfTypedLine() async throws {
    let (s, _, task) = try await one()
    let typed = await opened(task, s)
    typed.subtask = "Buy a"
    typed.keep()
    s.trash([task])
    _ = try await base.screen(s, .task(task), as: TaskCard.self) { $0.trashed == true }
    s.restore(task: task)
    _ = try await base.screen(s, .task(task), as: TaskCard.self) { $0.trashed != true }
    #expect((await opened(task, s)).subtask == "Buy a")
  }
}
