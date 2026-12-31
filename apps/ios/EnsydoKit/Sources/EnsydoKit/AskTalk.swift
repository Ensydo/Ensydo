import Foundation
import Observation

/// What came of a question.
public enum AskReply: Hashable, Sendable {
  case busy
  /// Before the first request to a place.
  case asks(AskConsent)
  case answer(AskOutcome.Answer)
  /// Nil: this device's store failed, nothing was sent.
  case failed(AskFailure?)
}

/// Changes to tasks as they're shown, before → after with a tick per field: an answer's, or what
/// undoing the last ones would do. Ticked at first as the core says; written only as ticked.
@MainActor @Observable
public final class AskChanges {
  public private(set) var tasks: [AskTaskChange]
  public fileprivate(set) var writing = false
  /// Written: so many tasks.
  public fileprivate(set) var written: Int?
  /// Not everything could be written.
  public fileprivate(set) var failed = false
  /// Something wasn't as shown any more: it's shown as it is now, unticked, and nothing was written.
  public fileprivate(set) var stale = false

  init(_ tasks: [AskTaskChange]) { self.tasks = tasks }

  public var open: Bool { !writing && written == nil }
  /// How many tasks have something ticked.
  public var ticked: Int { tasks.count { $0.fields.contains(where: \.on) } }
  /// Whether there's anything to tick.
  public var any: Bool { tasks.contains { !$0.fields.isEmpty } }

  /// A field of a task ticked or not, by their places.
  public func pick(_ task: Int, _ field: Int) {
    guard open, tasks.indices.contains(task), tasks[task].fields.indices.contains(field) else {
      return
    }
    tasks[task].fields[field].on.toggle()
  }

  /// The tasks sent as they are by now: their unticked fields stay as they were.
  fileprivate func renew(_ sent: [Int], _ now: [AskTaskChange]) {
    for (i, now) in zip(sent, now) {
      let was = tasks[i]
      var next = now
      next.fields =
        now.list == nil
        ? []
        : was.fields.compactMap { f in
          f.on ? now.fields.first { $0.after.id == f.after.id } : f
        }
      next.left = now.left + was.left
      tasks[i] = next
    }
    stale = true
  }

  fileprivate func wrote(_ count: Int, left: Int) {
    written = count
    failed = left > 0
  }
}

/// The last change, and what undoing it would put back.
@MainActor
public struct AskUndo {
  public let at: Int64
  public let changes: AskChanges
}

/// One question of the conversation, its reply, and the tasks made of it.
@MainActor @Observable
public final class AskExchange: Identifiable {
  public let question: String
  public fileprivate(set) var reply = AskReply.busy
  /// The suggested tasks ticked to be made, by their place in the answer. None is until the person
  /// ticks it.
  public fileprivate(set) var picked: Set<Int> = []
  public fileprivate(set) var made: Set<Int> = []
  public fileprivate(set) var making = false
  /// Not all of the ticked ones could be written on this device.
  public fileprivate(set) var makeFailed = false
  /// The changes the answer proposes; nil: none.
  public fileprivate(set) var changes: AskChanges?
  /// A list was shared since the answer: its tasks say so now, unticked, and nothing was made.
  public fileprivate(set) var nowShared = false

  init(_ question: String) { self.question = question }

  fileprivate var waits: Bool {
    switch reply {
    case .busy, .asks: true
    default: false
    }
  }
}

/// Ask's conversation: the core reads the tasks, asks the model and writes the tasks made; this
/// holds the questions and their answers while the app runs. Nothing of it is kept, or logged.
// @feature:ask.ask
// @feature:ask.make-tasks
@MainActor @Observable
public final class AskTalk {
  /// Oldest first.
  public private(set) var exchanges: [AskExchange] = []
  /// The question being typed.
  public var draft = ""
  /// The last change, while it can be undone.
  public private(set) var last: AskUndo?
  /// What undoing it would do is shown.
  public private(set) var undoing = false
  /// Undone: so many tasks. Said until the next change or question.
  public private(set) var undone: Int?

  @ObservationIgnored private let next: () -> Int64
  @ObservationIgnored private let event: (String, [String: JSON]) -> Bool
  /// The requests under way: number → its question's, → the picked tasks being made, → the changes
  /// being written or the last one asked for.
  @ObservationIgnored private var questions: [Int64: AskExchange] = [:]
  @ObservationIgnored private var makes: [Int64: (AskExchange, [Int])] = [:]
  @ObservationIgnored private var writes: [Int64: (AskOutcome?) -> Void] = [:]

  init(next: @escaping () -> Int64, event: @escaping (String, [String: JSON]) -> Bool) {
    self.next = next
    self.event = event
  }

  /// A question is on its way, or asks first: one at a time.
  public var waiting: Bool { exchanges.contains(where: \.waits) }

  public func send() {
    let question = draft.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !question.isEmpty, !waiting else { return }
    let ex = AskExchange(question)
    guard ask(ex) else { return }
    exchanges.append(ex)
    draft = ""
    undone = nil
  }

  /// The yes before the first request to a place: it's kept, then it's asked again.
  public func agree(_ ex: AskExchange) {
    guard case .asks(let consent) = ex.reply else { return }
    _ = event("agree", consent.yes)
    again(ex)
  }

  /// Try again, after a failure.
  public func retry(_ ex: AskExchange) {
    if case .failed = ex.reply, !waiting { again(ex) }
  }

  /// Stop, or Cancel on the question before the first request: it's back in the field, unless
  /// another is typed there.
  public func stop() {
    let calls = questions.keys.sorted()
    questions = [:]
    for call in calls { _ = event("stop", ["call": .int(call)]) }
    exchanges.filter(\.waits).forEach(takeBack)
  }

  /// A suggested task ticked or not.
  public func pick(_ ex: AskExchange, _ at: Int) {
    guard !ex.making, !ex.made.contains(at) else { return }
    ex.picked.formSymmetricDifference([at])
  }

  /// Makes the ticked tasks of the answer: exactly those, as they were shown.
  public func make(_ ex: AskExchange) {
    guard case .answer(let answer) = ex.reply, !ex.making else { return }
    let picked = answer.make.indices.filter(ex.picked.contains)
    guard !picked.isEmpty else { return }
    let call = next()
    makes[call] = (ex, picked)
    ex.makeFailed = false
    ex.nowShared = false
    ex.making = event(
      "make", ["call": .int(call), "tasks": .array(picked.map { answer.make[$0].json })])
    if !ex.making {
      makes[call] = nil
      ex.makeFailed = true
    }
  }

  // @feature:ask.changes
  /// Writes the ticked changes of the answer: exactly those, as they were shown.
  public func change(_ ex: AskExchange) {
    guard let changes = ex.changes else { return }
    undone = nil
    write("change", changes) { [weak self] _ in self?.loadLast() }
  }

  /// Asks whether there's a change to undo; it's shown as it would be put back now.
  public func loadLast() {
    let call = next()
    writes[call] = { [weak self] outcome in
      // (Not while it's being undone: that ends by asking again.)
      guard let self, case .last(let at, let tasks) = outcome, last?.changes.writing != true else {
        return
      }
      let now = AskChanges(tasks)
      // (Some of it couldn't be undone: still said beside what's left.)
      now.failed = undoing && last?.at == at && last?.changes.failed == true
      last = undoing || !tasks.isEmpty ? AskUndo(at: at, changes: now) : nil
    }
    if !event("lastChange", ["call": .int(call)]) { writes[call] = nil }
  }

  /// "Undo last Ask change": what it would do shows, read again first.
  public func startUndo() {
    guard last != nil else { return }
    undoing = true
    undone = nil
    loadLast()
  }

  public func cancelUndo() {
    guard last?.changes.writing != true else { return }
    undoing = false
    loadLast()
  }

  /// Undoes the ticked fields of the last change.
  public func undo() {
    guard let undo = last, undoing else { return }
    write("undoChange", undo.changes, ["at": .int(undo.at)]) { [weak self] outcome in
      guard let self else { return }
      var ended = outcome == .gone  // Another change was the last one by now, or it's too old.
      if case .undone = outcome {
        ended = !undo.changes.failed
        // (It can be undone again for what's left: shown as it is by now.)
        if !ended {
          undo.changes.written = nil
          loadLast()
        }
      }
      guard ended else { return }
      undoing = false
      undone = undo.changes.written
      last = nil
      loadLast()
    }
  }

  /// Sends what's ticked; `then` once the core has said how it went.
  private func write(
    _ name: String, _ changes: AskChanges, _ more: [String: JSON] = [:],
    then: @escaping (AskOutcome?) -> Void
  ) {
    let sent = changes.tasks.indices.filter { changes.tasks[$0].fields.contains(where: \.on) }
    guard changes.open, !sent.isEmpty else { return }
    let call = next()
    let tasks = JSON.array(sent.map { changes.tasks[$0].json })
    changes.failed = false
    changes.stale = false
    changes.writing = true
    writes[call] = { outcome in
      changes.writing = false
      switch outcome {
      case .changed(let left), .undone(let left): changes.wrote(sent.count, left: left)
      case .stale(let now): changes.renew(sent, now)
      case .gone: break
      default: changes.failed = true
      }
      then(outcome)
    }
    if !event(name, more.merging(["call": .int(call), "tasks": tasks]) { $1 }) {
      writes.removeValue(forKey: call)?(nil)
    }
  }

  /// A request ended; false: it isn't of the conversation.
  func ended(_ call: Int64, _ outcome: AskOutcome?) -> Bool {
    if let then = writes.removeValue(forKey: call) {
      then(outcome)
    } else if let ex = questions.removeValue(forKey: call) {
      answered(ex, outcome)
    } else if let (ex, picked) = makes.removeValue(forKey: call) {
      made(ex, picked, outcome)
    } else {
      return false
    }
    return true
  }

  private func answered(_ ex: AskExchange, _ outcome: AskOutcome?) {
    switch outcome {
    case .answer(let answer):
      ex.reply = .answer(answer)
      ex.changes = answer.change.isEmpty && answer.more == 0 ? nil : AskChanges(answer.change)
    case .needsConsent(let consent): ex.reply = .asks(consent)
    case .failed(let failure): ex.reply = .failed(failure)
    case .noModel:
      // None any more: the sheet shows the way to one once the core has said so.
      takeBack(ex)
      _ = event("open", [:])
    case .stopped: takeBack(ex)
    default: ex.reply = .failed(nil)
    }
  }

  private func made(_ ex: AskExchange, _ picked: [Int], _ outcome: AskOutcome?) {
    ex.making = false
    if case .nowShared(let lists) = outcome, case .answer(var answer) = ex.reply {
      ex.nowShared = true
      for i in answer.make.indices where answer.make[i].list.map({ lists.contains($0.id) }) == true {
        answer.make[i].list?.shared = true
        ex.picked.remove(i)
      }
      ex.reply = .answer(answer)
      return
    }
    // The first ones were made where writing one failed: those aren't made twice.
    var count = 0
    if case .made(let n) = outcome { count = n }
    let made = Set(picked.prefix(count))
    ex.made.formUnion(made)
    ex.picked.subtract(made)
    ex.makeFailed = made.count < picked.count
  }

  /// The account's gone: so is all of it.
  func clear() {
    exchanges = []
    (questions, makes, writes) = ([:], [:], [:])
    (last, undoing, undone) = (nil, false, nil)
    draft = ""
  }

  private func takeBack(_ ex: AskExchange) {
    exchanges.removeAll { $0 === ex }
    if draft.allSatisfy(\.isWhitespace) { draft = ex.question }
  }

  private func again(_ ex: AskExchange) { ex.reply = ask(ex) ? .busy : .failed(nil) }

  private func ask(_ ex: AskExchange) -> Bool {
    let call = next()
    let earlier = exchanges.prefix { $0 !== ex }.compactMap { e -> JSON? in
      guard case .answer(let answer) = e.reply, !answer.text.allSatisfy(\.isWhitespace) else {
        return nil
      }
      return ["question": .string(e.question), "answer": .string(answer.text)]
    }
    questions[call] = ex
    let sent = event(
      "question",
      ["call": .int(call), "question": .string(ex.question), "earlier": .array(earlier)])
    if !sent { questions[call] = nil }
    return sent
  }
}

extension AskConsent {
  /// The yes to it, as the core's `agree` takes it.
  var yes: [String: JSON] {
    [
      "provider": .string(provider.rawValue), "base": .string(base),
      "shared": .array(shared.map { .string($0.id) }),
    ]
  }
}
