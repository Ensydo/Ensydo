import Foundation
import Testing

@testable import EnsydoKit

/// What `Ask` makes of the core's notes, and what it sends: no core here (AskRealTests has it).
@MainActor
final class AskTests {
  private let ask = Ask()
  private var sent: [JSON] = []
  private var talk: AskTalk { ask.talk }

  init() throws {
    attach()
    try said(#"{"call":"askSetup","choice":null,"key":false}"#)
    sent = []
  }

  private func attach() {
    ask.attach { [unowned self] in
      sent.append(.object($0))
      return true
    }
  }

  private func said(_ call: String, failed: Bool = false) throws {
    ask.note(try #require(AskNote(try JSON(text: call), failed: failed)))
  }
  private func refused() throws {
    let last = try #require(sent.last)
    ask.note(try #require(AskNote(refused: last)))
  }
  private var names: [String] { sent.compactMap { $0["event"]?.string } }
  private var lastCall: Int64 { sent.last { $0["call"] != nil }?["call"]?.int ?? -1 }
  private func ended(_ outcome: String, _ call: Int64? = nil) throws {
    try said(#"{"call":"ask","asked":\#(call ?? lastCall),"outcome":\#(outcome)}"#)
  }

  private let picked =
    #"{"call":"askSetup","choice":{"provider":"ollama","base":"http://127.0.0.1:1/v1","model":"m"},"key":true}"#
  private let asks =
    #"{"outcome":"needsConsent","provider":"ollama","base":"http://127.0.0.1:1/v1","host":"127.0.0.1:1","home":"this","shared":[{"id":"l1","name":"Trip"}]}"#

  // MARK: The settings

  // @feature:ask.model-settings
  @Test func theCoresNotesReachAskAlsoWhenItsStoreFailed() throws {
    let failed = try JSON(text: #"{"call":"ask","asked":3,"outcome":null}"#)
    #expect(AskNote(failed, failed: true) == .ended(3, nil))
    #expect(AskNote(["call": "lists"], failed: false) == nil)
  }

  // @feature:ask.model-settings
  @Test func aTypedKeyIsForgottenOnceSaved() throws {
    ask.pick(.anthropic)
    ask.key = " typed-key "
    ask.save()
    let went = sent.last?["key"]?["value"] == "typed-key"
    #expect(names == ["choose"] && went)
    try said(
      #"{"call":"askSetup","choice":{"provider":"anthropic","base":"https://api.anthropic.com","model":"claude-opus-5-5"},"key":true}"#)
    let forgotten = ask.key.isEmpty
    #expect(forgotten)
    #expect(ask.keyKept)
    #expect(ask.status == .saved("Anthropic"))
    // Nothing typed: the one that's kept.
    ask.save()
    #expect(sent.last?["key"] == ["kind": "kept"])
  }

  // @feature:ask.model-settings
  @Test func aKeyIsOnlyKeptForThePlaceItWasSavedFor() throws {
    // As at a start: the first word on what's set up fills the form.
    ask.detach()
    attach()
    try said(picked)
    #expect(ask.keyKept)
    ask.address("http://127.0.0.1:2/v1")
    #expect(!ask.keyKept)
    ask.pick(.mistral)
    #expect(!ask.keyKept)
    // Back: what's saved for it, not its defaults.
    ask.pick(.ollama)
    #expect(ask.base == "http://127.0.0.1:1/v1")
    #expect(ask.model == "m")
    #expect(ask.keyKept)
  }

  // @feature:ask.model-settings
  @Test func aRefusedOrFailedSaveKeepsWhatWasTyped() throws {
    ask.pick(.other)
    ask.address("ftp://x")
    ask.model = "m"
    ask.key = "k"
    ask.save()
    try said(#"{"call":"askSetup","choice":null,"key":false,"problem":"address"}"#)
    #expect(ask.status == .wrong(.address))
    #expect(ask.key == "k")
    ask.save()
    try said(#"{"call":"askSetup","choice":null,"key":false}"#, failed: true)
    #expect(ask.status == .failed(nil))
    #expect(ask.base == "ftp://x")
  }

  // @feature:ask.model-settings
  @Test func theListPicksAModelItHasAndAnotherAddressDropsIt() throws {
    ask.pick(.ollama)
    ask.loadModels()
    #expect(ask.status == .busy)
    try ended(#"{"outcome":"models","models":["a","b"]}"#)
    #expect(ask.model == "a")
    #expect(ask.status == nil)
    ask.loadModels()
    let late = lastCall
    ask.address("http://other:1/v1")
    #expect(names.last == "stop")
    // The last place's answer comes too late.
    try ended(#"{"outcome":"models","models":["c"]}"#, late)
    #expect(ask.models.isEmpty)
  }

  // @feature:ask.model-settings
  @Test func leavingTheSettingsForgetsWhatWasNotSaved() throws {
    ask.detach()
    attach()
    try said(picked)
    ask.pick(.mistral)
    ask.key = "k"
    ask.loadModels()
    ask.leaveSettings()
    #expect(names.last == "stop")
    #expect(ask.key.isEmpty)
    #expect(ask.provider == .ollama)
    #expect(ask.status == nil)
  }

  // MARK: What was sent

  // @feature:ask.sent-log
  @Test func nothingOfTheAccountStaysAfterItsCoreClosed() throws {
    try said(picked)
    ask.key = "k"
    ask.suggest("t")
    let call = lastCall
    try said(
      #"{"call":"askSent","entries":[{"slot":0,"at":5,"provider":"ollama","base":"http://127.0.0.1:1/v1","model":"m"}]}"#)
    ask.open(try #require(ask.sent?.first))
    try said(#"{"call":"askRequest","slot":0,"at":5,"prompt":{"system":"s","user":"u"}}"#)
    #expect(ask.opened?.text == "s\n\nu")
    ask.detach()
    #expect(ask.setup == nil && ask.sent == nil && ask.opened == nil && ask.provider == nil)
    #expect(ask.key.isEmpty)
    try ended(#"{"outcome":"steps","steps":["a"]}"#, call)
    #expect(ask.drafts.isEmpty)
  }

  // @feature:ask.sent-log
  @Test func aListThatCannotBeReadIsSaidUntilItIsCleared() throws {
    try said(#"{"call":"askSent","entries":[]}"#, failed: true)
    #expect(ask.sentFailed && ask.sent == nil)
    ask.clearSent()
    try said(#"{"call":"askSent","entries":[]}"#)
    #expect(!ask.sentFailed && ask.sent == [])
  }

  // @feature:ask.sent-log
  @Test func whatWasSentShowsTheConversationThatWentAlong() throws {
    let note = AskNote(
      try JSON(
        text:
          #"{"call":"askRequest","slot":1,"at":2,"prompt":{"system":"S","earlier":[{"question":"Q1","answer":"A1"}],"user":"Q2"}}"#
      ), failed: false)
    #expect(note == .request(slot: 1, at: 2, text: "S\n\nQ1\n\nA1\n\nQ2"))
  }

  // MARK: Steps

  // @feature:tasks.suggest-steps
  // @feature:ask.consent
  @Test func stepsAskFirstAndGoOutOnlyAfterTheYes() throws {
    ask.suggest("t")
    ask.suggest("t")  // Once at a time.
    #expect(names == ["steps"])
    try ended(asks)
    ask.agree("t")
    #expect(names == ["steps", "agree", "steps"])
    #expect(sent[1]["shared"] == ["l1"])
    try said(#"{"call":"askSetup","choice":null,"key":false}"#)
    try ended(#"{"outcome":"steps","steps":["a","b","c"]}"#)
    #expect(ask.keep("t", 1) == ["b"])
    #expect(ask.drafts["t"] == .steps(["a", "c"]))
    ask.drop("t", 0)
    #expect(ask.keep("t") == ["c"])
    #expect(ask.drafts["t"] == nil)
    #expect(ask.keep("t").isEmpty)
  }

  // @feature:tasks.suggest-steps
  @Test func aNoOrAStopSendsNothingMoreAndALateAnswerIsDropped() throws {
    ask.suggest("t")
    try ended(asks)
    ask.drop("t")
    #expect(names == ["steps"])
    ask.suggest("t")
    let call = lastCall
    ask.drop("t")
    #expect(names.last == "stop")
    try ended(#"{"outcome":"steps","steps":["a"]}"#, call)
    #expect(ask.drafts["t"] == nil)
  }

  // @feature:tasks.suggest-steps
  @Test func withNoModelTheSetupShowsAndAFailureSaysWhy() throws {
    ask.suggest("t")
    try ended(#"{"outcome":"noModel"}"#)
    #expect(ask.needsSetup == "t" && ask.drafts["t"] == nil)
    ask.suggest("t")
    try ended(#"{"outcome":"failed","kind":"rate","message":null}"#)
    #expect(ask.drafts["t"] == .failed(AskFailure(kind: "rate", message: nil)))
  }

  // MARK: The conversation

  private func question(_ text: String) throws -> AskExchange {
    talk.draft = text
    talk.send()
    return try #require(talk.exchanges.last)
  }
  private let plan = """
    {"outcome":"answer","text":"Three tasks.","tasks":[{"id":"t1","title":"Move","list":"Home"}],"make":[
    {"title":"Boxes","list":{"id":"l1","name":"Trip","shared":true},"date":"2027-01-04","note":"Big ones"},
    {"title":"Van","list":null,"date":null,"note":null},{"title":"Keys","list":null,"date":null,"note":null}]}
    """

  // @feature:ask.ask
  @Test func aQuestionGoesWithTheAnsweredOnesBeforeIt() throws {
    _ = try question(" What's due? ")
    #expect(sent.last?["question"] == "What's due?")
    #expect(talk.draft.isEmpty)
    // One at a time.
    talk.draft = "And then?"
    talk.send()
    #expect(talk.exchanges.count == 1)
    try ended(#"{"outcome":"answer","text":"Two things.","tasks":[],"make":[]}"#)
    _ = try question("Broken")
    try ended(#"{"outcome":"failed","kind":"rate","message":null}"#)
    _ = try question("Which first?")
    #expect(sent.last?["earlier"] == [["question": "What's due?", "answer": "Two things."]])
  }

  // @feature:ask.consent
  @Test func aQuestionAsksFirstAndCancelPutsItBack() throws {
    _ = try question("What's due?")
    try ended(asks)
    talk.stop()
    #expect(talk.draft == "What's due?" && talk.exchanges.isEmpty)
    #expect(names == ["question"], "nothing went out")
    let again = try question("What's due?")
    try ended(asks)
    guard case .asks(let consent) = again.reply else { Issue.record("not asked"); return }
    #expect(consent.home == "this" && consent.host == "127.0.0.1:1")
    talk.agree(again)
    #expect(names == ["question", "question", "agree", "question"])
    #expect(sent[2]["shared"] == ["l1"])
    #expect(again.reply == .busy)
  }

  // @feature:ask.ask
  @Test func aStoppedQuestionsAnswerComesTooLateAndWithoutAModelItsBackInTheField() throws {
    _ = try question("One")
    let late = lastCall
    talk.draft = "Another"
    talk.stop()
    #expect(names.last == "stop")
    #expect(talk.draft == "Another", "what's typed stays")
    try ended(plan, late)
    #expect(talk.exchanges.isEmpty)
    _ = try question("Two")
    try ended(#"{"outcome":"noModel"}"#)
    #expect(talk.draft == "Two")
    #expect(ask.needsSetup == nil, "its sheet says so itself")
    #expect(names.last == "open")
  }

  // @feature:ask.make-tasks
  @Test func onlyTickedTasksAreMadeAndNoneTwice() throws {
    let ex = try question("Plan the move")
    try ended(plan)
    #expect(ex.picked.isEmpty, "none is ticked at first")
    talk.make(ex)
    #expect(names.last == "question")
    talk.pick(ex, 2)
    talk.pick(ex, 0)
    talk.make(ex)
    #expect(names.last == "make")
    let tasks = try #require(sent.last?["tasks"]?.array)
    #expect(
      tasks == [
        [
          "title": "Boxes", "list": ["id": "l1", "name": "Trip", "shared": true],
          "date": "2027-01-04", "note": "Big ones",
        ], ["title": "Keys", "list": nil, "date": nil, "note": nil],
      ])
    talk.make(ex)
    #expect(names.count { $0 == "make" } == 1, "once at a time")
    // Writing the second one failed: the first isn't made again.
    try ended(#"{"outcome":"made","ids":["n1"]}"#)
    #expect(ex.made == [0] && ex.picked == [2] && ex.makeFailed)
    talk.make(ex)
    #expect(sent.last?["tasks"]?.array?.first?["title"] == "Keys")
    try ended(#"{"outcome":"made","ids":["n2"]}"#)
    #expect(ex.made == [0, 2] && !ex.makeFailed)
  }

  // @feature:ask.make-tasks
  @Test func aListSharedSinceTheAnswerIsSaidAndItsTasksAreUnticked() throws {
    let ex = try question("Plan the move")
    try ended(plan.replacingOccurrences(of: "true", with: "false"))
    talk.pick(ex, 0)
    talk.pick(ex, 1)
    talk.make(ex)
    try ended(#"{"outcome":"nowShared","lists":["l1"]}"#)
    #expect(ex.nowShared && !ex.making && !ex.makeFailed)
    #expect(ex.picked == [1] && ex.made.isEmpty)
    // Ticked again, it goes along as shared: the person was told.
    talk.pick(ex, 0)
    talk.make(ex)
    #expect(!ex.nowShared)
    #expect(sent.last?["tasks"]?.array?.first?["list"]?["shared"] == true)
  }

  // MARK: Changes

  private static func field(
    _ before: String, _ after: String, on: Bool = true, why: String = "null"
  ) -> String { #"{"before":\#(before),"after":\#(after),"on":\#(on),"why":\#(why),"along":0}"# }
  private let renamed = field(
    #"{"field":"title","value":"Van"}"#, #"{"field":"title","value":"Book the van"}"#)
  private let moved = field(
    #"{"field":"start","value":null}"#,
    #"{"field":"start","value":{"date":"2027-01-04","time":null}}"#, why: #""series""#)
  private let shared = field(
    #"{"field":"list","value":{"id":"l0","name":"Inbox","shared":false}}"#,
    #"{"field":"list","value":{"id":"l1","name":"Trip","shared":true}}"#, on: false,
    why: #""sharing""#)
  private func task(
    _ id: String, _ fields: String..., list: String = #"{"id":"l0","name":"Inbox","shared":false}"#
  ) -> String {
    #"{"id":"\#(id)","title":"\#(id)","list":\#(list),"people":[],"fields":[\#(fields.joined(separator: ","))],"left":[]}"#
  }
  private func proposes(_ tasks: String...) -> String {
    #"{"outcome":"answer","text":"","tasks":[],"make":[],"change":[\#(tasks.joined(separator: ","))],"more":0}"#
  }
  private func last(_ at: Int, _ tasks: String...) -> String {
    #"{"outcome":"last","at":\#(at),"tasks":[\#(tasks.joined(separator: ","))]}"#
  }

  // @feature:ask.changes
  @Test func onlyTickedFieldsAreChangedExactlyAsShown() throws {
    let ex = try question("Sort out the move")
    try ended(proposes(task("t1", renamed, shared), task("t2", moved), task("t3", shared)))
    let changes = try #require(ex.changes)
    #expect(changes.ticked == 2, "a move into another circle isn't ticked")
    changes.pick(0, 0)
    changes.pick(0, 1)
    talk.change(ex)
    talk.change(ex)
    #expect(names.count { $0 == "change" } == 1, "once at a time")
    let tasks = try #require(sent.last?["tasks"]?.array)
    #expect(tasks.map { $0["id"] } == ["t1", "t2"])
    let asSaid = try JSON(text: shared.replacingOccurrences(of: #""on":false"#, with: #""on":true"#))
    #expect(tasks[0]["fields"] == .array([asSaid]))
    #expect(tasks[1]["fields"] == .array([try JSON(text: moved)]))
    changes.pick(1, 0)
    #expect(changes.ticked == 2, "nothing's picked while it's written")
    try ended(#"{"outcome":"changed","ids":["t1","t2"],"left":0}"#)
    #expect(changes.written == 2 && !changes.failed && !changes.open)
    #expect(names.last == "lastChange", "then whether it can be undone")
  }

  // @feature:ask.changes
  @Test func whatChangedSinceIsShownAsItIsNowUntickedAndNothingIsWritten() throws {
    let ex = try question("Sort out the move")
    try ended(proposes(task("t1", renamed), task("t2", moved, shared), task("t3", moved)))
    let changes = try #require(ex.changes)
    changes.pick(0, 0)
    talk.change(ex)
    let now = Self.field(
      #"{"field":"start","value":{"date":"2027-01-02","time":"09:00"}}"#,
      #"{"field":"start","value":{"date":"2027-01-04","time":null}}"#, on: false,
      why: #""changed""#)
    try ended(#"{"outcome":"stale","tasks":[\#(task("t2", now)),\#(task("t3", list: "null"))]}"#)
    #expect(changes.stale && changes.open && changes.written == nil && changes.ticked == 0)
    #expect(changes.tasks.map(\.fields.count) == [1, 2, 0], "the one that wasn't sent stays")
    #expect(changes.tasks[1].fields[0].before == .start(AskDue(date: "2027-01-02", time: "09:00")))
    // Ticked again, it's written over.
    changes.pick(1, 0)
    talk.change(ex)
    #expect(!changes.stale)
    #expect(sent.last?["tasks"]?.array?.count == 1)
  }

  // @feature:ask.changes
  @Test func theLastChangeIsUndoneOnlyOnceConfirmed() throws {
    talk.loadLast()
    try ended(last(5, task("t1", renamed)))
    let count = names.count
    talk.undo()
    #expect(names.count == count, "not before it's shown")
    talk.startUndo()
    #expect(names.last == "lastChange", "read again first")
    try ended(last(5, task("t1", renamed), task("t2", moved)))
    talk.last?.changes.pick(1, 0)
    talk.undo()
    #expect(names.last == "undoChange" && sent.last?["at"] == 5)
    #expect(sent.last?["tasks"]?.array?.count == 1)
    try ended(#"{"outcome":"undone","ids":["t1"],"left":0}"#)
    #expect(talk.undone == 1 && !talk.undoing)
    try ended(last(0))
    #expect(talk.last == nil)
    #expect(talk.undone == 1, "still said")
  }

  // @feature:ask.changes
  @Test func whatCouldNotBeUndoneIsShownAgainAndCancelLeavesItAll() throws {
    talk.loadLast()
    try ended(last(5, task("t1", shared)))
    talk.startUndo()
    try ended(last(5, task("t1", shared)))
    talk.last?.changes.pick(0, 0)
    talk.undo()
    try ended(#"{"outcome":"undone","ids":[],"left":1}"#)
    try ended(last(5, task("t1", shared)))
    #expect(talk.undoing && talk.last?.changes.failed == true && talk.last?.changes.open == true)
    talk.cancelUndo()
    #expect(!talk.undoing)
    #expect(names.count { $0 == "undoChange" } == 1)
  }

  // @feature:ask.changes
  @Test func aChangeTheCoreIsntGivenCanBeTriedAgain() throws {
    let ex = try question("Sort out the move")
    try ended(proposes(task("t1", renamed)))
    talk.change(ex)
    try refused()
    #expect(ex.changes?.failed == true && ex.changes?.open == true)
    talk.change(ex)
    #expect(names.last { $0 != "lastChange" } == "change")
    #expect(ex.changes?.failed == false)
  }

  // @feature:ask.ask
  @Test func theConversationGoesWithTheAccount() throws {
    talk.loadLast()
    try ended(last(5, task("t1", renamed)))
    talk.startUndo()
    _ = try question("What's due?")
    try ended(plan)
    talk.draft = "typed"
    ask.detach()
    #expect(talk.exchanges.isEmpty && talk.draft.isEmpty && talk.last == nil && !talk.undoing)
  }

  // @feature:ask.ask
  @Test func aQuestionTheCoreIsntGivenFailsInsteadOfWaiting() throws {
    let ex = try question("What's due?")
    try refused()
    #expect(ex.reply == .failed(nil))
    talk.retry(ex)
    try ended(plan)
    talk.pick(ex, 1)
    talk.make(ex)
    try refused()
    #expect(ex.makeFailed)
    #expect(ex.picked == [1], "still ticked")
  }

  @Test func aPlaceIsNamedByItsHostAndPort() {
    #expect(askHost(" http://127.0.0.1:1/v1 ") == "127.0.0.1:1")
    #expect(askHost("https://api.anthropic.com") == "api.anthropic.com")
    #expect(askHost("typed so far") == "typed so far")
  }
}
