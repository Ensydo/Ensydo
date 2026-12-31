import Foundation
import Synchronization
import Testing

@testable import EnsydoKit

/// Ask through the session and the real core, to a made-up model server on this machine.
@MainActor
struct AskRealTests {
  private let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
  private let today = {
    let f = DateFormatter()
    f.locale = Locale(identifier: "en_US_POSIX")
    f.dateFormat = "yyyy-MM-dd"
    return f.string(from: Date())
  }()

  /// Answers as its question wants it, and keeps what it was sent.
  private final class Model: Sendable {
    private let kept: Kept
    let host: TinyHost
    final class Kept: Sendable { let all = Mutex<[String]>([]) }

    init(today: String) throws {
      let kept = Kept()
      self.kept = kept
      host = try TinyHost(whole: true) { request in
        kept.all.withLock { $0.append(request) }
        let body =
          request.hasPrefix("GET")
          ? #"{"data":[{"id":"fake"}]}"# : Model.answer(request, today).text
        return
          "HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: \(body.utf8.count)\r\n\r\n\(body)"
      }
    }
    var asked: [String] { kept.all.withLock { $0 } }
    var base: String { host.url + "/v1" }

    static func answer(_ request: String, _ today: String) -> JSON {
      let content =
        if request.contains("Rename") {
          #"{"answer":"","tasks":[],"make":[],"change":[{"task":"t1","title":"Pack the bag","start":"\#(today)","deadline":null,"priority":"high","addTags":[],"removeTags":[],"list":null,"done":null}]}"#
        } else if request.contains("Plan the trip") {
          #"{"answer":"Two tasks.","tasks":[],"make":[{"title":"Buy tickets","list":null,"date":null,"note":null},{"title":"Pack","list":null,"date":"\#(today)","note":"Warm things"}]}"#
        } else {
          #"{"steps":["Find the passport","Book the train today #trip"]}"#
        }
      return [
        "choices": [
          ["finish_reason": "stop", "message": ["role": "assistant", "content": .string(content)]]
        ]
      ]
    }
  }

  private func session() async throws -> Session {
    let s = Session(keys: MemoryKeys(), folder: folder)
    await s.start()
    await s.startLocal()
    try await wait("Ask's setup") { s.ask.setup != nil }
    return s
  }

  private func wait(_ what: String, _ there: () -> Bool) async throws {
    for _ in 0..<1500 {
      if there() { return }
      try await Task.sleep(for: .milliseconds(10))
    }
    Issue.record("never: \(what)")
  }

  private func pick(_ s: Session, _ model: Model) async throws {
    s.ask.pick(.ollama)
    s.ask.address(model.base)
    s.ask.model = "fake"
    s.ask.save()
    try await wait("saved") { s.ask.setup?.choice != nil }
  }

  private func todays(_ s: Session) -> Int {
    s.browse.shown.model?.smart.first { $0.id == "today" }?.count.today ?? 0
  }

  // @feature:ask.ask
  // @feature:ask.make-tasks
  @Test func aQuestionMakesTheTickedTasks() async throws {
    let model = try Model(today: today)
    defer { model.host.stop() }
    let s = try await session()
    try await pick(s, model)
    let talk = s.ask.talk
    talk.draft = "Plan the trip"
    talk.send()
    let ex = try #require(talk.exchanges.first)
    try await wait("the question") { if case .asks = ex.reply { true } else { false } }
    #expect(model.asked.isEmpty, "nothing before the yes")
    talk.agree(ex)
    try await wait("the answer") { if case .answer = ex.reply { true } else { false } }
    guard case .answer(let answer) = ex.reply else { return }
    #expect(answer.text == "Two tasks.")
    #expect(answer.make.map(\.title) == ["Buy tickets", "Pack"])
    talk.pick(ex, 1)
    talk.make(ex)
    try await wait("made") { ex.made == [1] }
    try await wait("in Today") { todays(s) == 1 }
    // The next question goes with the tasks there are now: the ticked one, not the other.
    talk.draft = "And now?"
    talk.send()
    try await wait("the second") { model.asked.count == 2 }
    #expect(model.asked.last?.contains("Pack") == true)
    #expect(model.asked.last?.contains("Buy tickets") == false)
    s.close()
  }

  // @feature:ask.changes
  @Test func tickedChangesAreWrittenAndUndone() async throws {
    let model = try Model(today: today)
    defer { model.host.stop() }
    let s = try await session()
    try await pick(s, model)
    _ = try #require(await s.add("Pack", from: .other))
    let talk = s.ask.talk
    talk.draft = "Rename it and do it today"
    talk.send()
    let ex = try #require(talk.exchanges.first)
    try await wait("the question") { if case .asks = ex.reply { true } else { false } }
    talk.agree(ex)
    try await wait("the changes") { ex.changes != nil }
    let changes = try #require(ex.changes)
    #expect(changes.tasks.first?.fields.map(\.after.id) == ["title", "start", "priority"])
    changes.pick(0, 0)
    #expect(todays(s) == 0)
    talk.change(ex)
    try await wait("changed") { changes.written == 1 }
    try await wait("in Today") { todays(s) == 1 }

    try await wait("it can be undone") { talk.last != nil }
    talk.startUndo()
    try await wait("what it would put back") { talk.last?.changes.tasks.first?.fields.count == 2 }
    talk.undo()
    try await wait("undone") { talk.undone == 1 }
    try await wait("out of Today") { todays(s) == 0 }
    try await wait("nothing more to undo") { talk.last == nil }
    s.close()
  }

  // @feature:tasks.suggest-steps
  // @feature:ask.consent
  // @feature:ask.sent-log
  @Test func stepsGoOutOnlyAfterTheYesAndAreInWhatWasSent() async throws {
    let model = try Model(today: today)
    defer { model.host.stop() }
    let s = try await session()
    let ask = s.ask
    let task = try #require(await s.add("Trip to Rome", from: .other))
    func asks() -> Bool { if case .asks = ask.drafts[task] { true } else { false } }
    func steps() -> [String]? { if case .steps(let all) = ask.drafts[task] { all } else { nil } }

    // No model: the setup, nothing sent.
    ask.suggest(task)
    try await wait("the setup") { ask.needsSetup != nil }

    ask.pick(.ollama)
    ask.address(model.base)
    ask.key = "fake-token"
    ask.loadModels()
    try await wait("the list") { ask.models == ["fake"] }
    ask.save()
    try await wait("saved") { if case .saved = ask.status { true } else { false } }
    #expect(ask.keyKept)
    #expect(model.asked.count == 1)
    #expect(model.asked.first?.contains("Rome") == false, "the list needs no task")

    ask.suggest(task)
    try await wait("the question") { asks() }
    #expect(model.asked.count == 1, "nothing before the yes")
    ask.agree(task)
    try await wait("the steps") { steps() != nil }
    #expect(steps() == ["Find the passport", "Book the train today #trip"])
    #expect(model.asked.count == 2)
    let withKey = model.asked.last?.contains("Bearer fake-token") == true
    #expect(withKey)
    #expect(model.asked.last?.contains("Trip to Rome") == true)

    ask.loadSent()
    try await wait("what was sent") { ask.sent?.count == 1 }
    ask.open(try #require(ask.sent?.first))
    try await wait("its text") { ask.opened?.text != nil }
    #expect(ask.opened?.text?.contains("Trip to Rome") == true)
    let keyLogged = ask.opened?.text?.contains("fake-token") == true
    #expect(!keyLogged)

    // A step kept is a subtask word for word: the next request names it so, without a question.
    for step in ask.keep(task, 1) { s.keepStep(of: task, step) }
    try await wait("the subtask") {
      #expect(!asks(), "asked again")
      guard steps() != nil else { return false }
      if model.asked.last?.contains("Book the train today #trip") == true { return true }
      ask.drop(task)
      ask.suggest(task)
      return false
    }
    let requests = model.asked.count

    // Removing the model takes the yes and the key along.
    ask.remove()
    try await wait("removed") { ask.setup?.choice == nil }
    try await pick(s, model)
    #expect(ask.setup?.key == false)
    ask.drop(task)
    ask.suggest(task)
    try await wait("asked again") { asks() }
    #expect(model.asked.count == requests)
    s.close()
    #expect(ask.setup == nil && ask.drafts.isEmpty)
  }
}
