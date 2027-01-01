import Foundation
import Synchronization
import XCTest

/// Ask, with a small model of the test's own on this Mac: what Ollama would answer.
nonisolated extension TourTests {
  @MainActor private func see(_ e: XCUIElement, _ what: String, _ seconds: Double = 20) {
    XCTAssert(e.waitForExistence(timeout: seconds), "not there: \(what)")
  }

  /// Scrolls until it can be tapped, and taps it.
  @MainActor private func tap(_ e: XCUIElement, _ what: String, in app: XCUIApplication) {
    see(e, what)
    for _ in 0..<6 where !e.isHittable { app.swipeUp(velocity: .slow) }
    e.tapAtRest()
  }

  /// The same for a row further down a long list, which isn't there at all until it's scrolled to.
  @MainActor private func tapBelow(_ e: XCUIElement, _ what: String, in app: XCUIApplication) {
    for _ in 0..<6 where !(e.exists && e.isHittable) { app.swipeUp(velocity: .slow) }
    tap(e, what, in: app)
  }

  /// In Settings: Ollama at the model's address, with the model from its list.
  @MainActor private func pick(_ model: PretendModel, in app: XCUIApplication) {
    tap(app.any("ask provider"), "where it runs", in: app)
    tap(app.buttons["Ollama"].firstMatch, "Ollama", in: app)
    let address = app.textFields["ask address"]
    see(address, "its address")
    // At its end, so that all of it can be deleted.
    address.coordinate(withNormalizedOffset: CGVector(dx: 0.97, dy: 0.5)).tap()
    let there = (address.stringValue ?? "").count
    address.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: there))
    address.enter(model.base)
    tap(app.buttons["ask load"], "Load the list", in: app)
    see(app.any("ask model pick"), "its models")
    tap(app.buttons["ask save"], "Save", in: app)
    see(app.staticTexts["ask status"], "that it's saved")
    XCTAssertEqual(app.staticTexts["ask status"].label, "Saved. Ask uses Ollama on this device.")
  }

  /// The sheet on top: one it covers can have a "Done" too.
  @MainActor private func closeTop(_ app: XCUIApplication) {
    see(app.buttons["Done"].firstMatch, "Done")
    let all = app.buttons.matching(identifier: "Done").allElementsBoundByIndex
    guard let top = all.last(where: \.isHittable) else { return XCTFail("no Done to tap") }
    top.tapAtRest()
  }

  @MainActor private func openSettings(_ app: XCUIApplication) {
    tap(app.buttons["account"], "the account's button", in: app)
    tap(app.buttons["settings"], "the way to the settings", in: app)
  }

  /// The developer switches: in About, with seven taps on the version.
  @MainActor private func showSwitches(_ app: XCUIApplication) {
    see(app.buttons["settings general"], "Settings")
    tapBelow(app.buttons["settings about"], "About", in: app)
    let version = app.any("about version")
    see(version, "the version")
    for _ in 0..<7 { version.tap() }
  }

  /// On the switch itself, at the row's end, once the whole row is on the screen.
  @MainActor private func flip(_ e: XCUIElement, to value: String) {
    let app = XCUIApplication()
    for _ in 0..<4 where e.frame.maxY > app.frame.maxY - 50 { app.swipeUp(velocity: .slow) }
    e.coordinate(withNormalizedOffset: CGVector(dx: 0.93, dy: 0.5)).tap()
    XCTAssert(e.wait(for: \.stringValue, toEqual: value, timeout: 10), "it isn't \(value)")
  }

  @MainActor private func ask(_ question: String, in app: XCUIApplication) {
    let field = app.field("ask question")
    see(field, "the question's field")
    field.tap()
    field.enter(question)
    app.buttons["ask send"].tap()
  }

  /// Switched on in About, with seven taps on the version. Then from nothing set up to a task made,
  /// a change written and undone, and what was sent; and switched off again.
  // @feature:ask.ask
  // @feature:ask.consent
  // @feature:ask.make-tasks
  // @feature:ask.changes
  // @feature:ask.model-settings
  // @feature:ask.sent-log
  @MainActor func testAsk() throws {
    let model = try PretendModel()
    defer { model.stop() }
    let app = XCUIApplication()
    app.launchArguments = ["-demo", "YES", "-tab", "lists", "-settings", "all"]
    app.start()
    see(app.buttons["settings general"], "Settings")
    let page = app.buttons["settings ai"]
    XCTAssertFalse(page.exists, "Ask's page is there with the switch off")
    for _ in 0..<6 where !app.buttons["settings about"].isHittable {
      app.swipeUp(velocity: .slow)
      XCTAssertFalse(page.exists, "Ask's page is there with the switch off")
    }
    let on = app.switches["dev ask"]
    showSwitches(app)
    see(on, "Ask's switch")
    flip(on, to: "1")
    app.goBack()
    see(page, "Ask's page")
    closeTop(app)

    tap(app.any("list Groceries"), "the list", in: app)
    see(app.any("open Oat milk"), "its tasks")
    app.buttons["add"].press(forDuration: 1)
    tap(app.buttons["Ask"].firstMatch, "Ask in the held plus", in: app)

    // No model yet: the way to one, over the sheet, which is still there after.
    tap(app.buttons["ask setup open"], "what Ask needs", in: app)
    pick(model, in: app)
    closeTop(app)
    see(app.any("ask intro"), "what can be asked")

    ask("Plan a picnic", in: app)
    see(app.any("ask consent"), "where the tasks go")
    XCTAssertEqual(model.questions, 0, "sent before the yes")
    tap(app.buttons["ask consent send"], "Send", in: app)
    see(app.staticTexts["ask answer"], "the answer")
    XCTAssertEqual(app.staticTexts["ask answer"].label, "Two tasks for a picnic.")
    // None is ticked by itself.
    XCTAssertFalse(app.buttons["ask make add"].isEnabled, "tasks nobody ticked can be added")
    tap(app.buttons["ask make 1"], "the second task", in: app)
    tap(app.buttons["ask make add"], "Add", in: app)
    see(app.staticTexts["ask made"], "that it's added")
    XCTAssertEqual(app.staticTexts["ask made"].label, "Added 1 task")

    // The place is known now: no question before the second.
    ask("Rename the oat milk", in: app)
    tap(app.buttons["ask change"], "the change", in: app)
    see(app.staticTexts["ask changed"], "that it's changed")
    app.buttons["ask done"].tap()
    see(app.any("open Oat milk, two cartons"), "the new name in the list")

    app.buttons["add"].press(forDuration: 1)
    tap(app.buttons["Ask"].firstMatch, "Ask again", in: app)
    tap(app.buttons["ask undo last"], "Undo last Ask change", in: app)
    tap(app.buttons["ask undo go"], "Undo", in: app)
    see(app.staticTexts["ask undone"], "that it's undone")
    app.buttons["ask done"].tap()
    see(app.any("open Oat milk"), "the old name in the list")

    // Word for word, in Settings.
    app.goBack()
    openSettings(app)
    tap(page, "Ask's page", in: app)
    tapBelow(app.buttons["ask sent entry"].firstMatch, "what was sent", in: app)
    let sent = app.staticTexts["ask sent text"]
    see(sent, "the request")
    XCTAssert(sent.label.contains("Rename the oat milk"), "not the question that was sent")
    closeTop(app)
    tapBelow(app.buttons["ask sent clear"], "Clear the list", in: app)
    see(app.staticTexts["ask sent none"], "that nothing is kept")

    // Off again: its page goes with it.
    app.goBack()
    tapBelow(app.buttons["settings about"], "About", in: app)
    see(on, "Ask's switch, without the taps")
    flip(on, to: "0")
    app.goBack()
    XCTAssert(page.waitForNonExistence(timeout: 10), "Ask's page stays")
  }

  /// Search by meaning: its page comes with the switch, says where it stands, and goes off and on.
  /// (The app is built without what runs the model, so there is nothing to download or to find.)
  // @feature:search.by-meaning
  @MainActor func testMeaning() {
    let app = XCUIApplication()
    app.launchArguments = ["-demo", "YES", "-tab", "lists", "-settings", "all"]
    app.start()
    showSwitches(app)
    let finds = app.switches["dev meaning"]
    see(finds, "search by meaning's switch")
    flip(finds, to: "1")
    app.goBack()
    tap(app.buttons["settings ai"], "Assist & search", in: app)
    let on = app.switches["meaning"]
    see(on, "the setting")
    XCTAssertFalse(app.any("ask provider").exists, "Ask's settings are there with its switch off")
    let status = app.staticTexts["meaning status"]
    XCTAssert(
      status.wait(for: \.label, toEqual: "This server doesn’t offer it.", timeout: 20),
      "it says \(status.label)")
    flip(on, to: "0")
    XCTAssert(
      status.wait(for: \.label, toEqual: "Off on this device.", timeout: 10), "it says \(status.label)")
    flip(on, to: "1")
    XCTAssert(
      status.wait(for: \.label, toEqual: "This server doesn’t offer it.", timeout: 10),
      "it says \(status.label)")
  }

  /// Steps for a task, one kept and the others left.
  // @feature:tasks.suggest-steps
  @MainActor func testSuggestSteps() throws {
    let model = try PretendModel()
    defer { model.stop() }
    let app = XCUIApplication()
    app.launchArguments = [
      "-demo", "YES", "-asks", "YES", "-card", "Order internet for the new flat",
    ]
    app.start()
    func suggest() {
      see(app.buttons["more"], "the task's menu")
      app.buttons["more"].tapAtRest()
      tap(app.buttons["Suggest steps"], "Suggest steps", in: app)
    }
    suggest()
    // Gone by itself once there is a model.
    tap(app.buttons["ask setup open"], "what steps need", in: app)
    pick(model, in: app)
    closeTop(app)
    XCTAssert(app.buttons["ask setup open"].waitForNonExistence(timeout: 10), "the setup stays open")

    suggest()
    tap(app.buttons["ask consent send"], "Send", in: app)
    tap(app.buttons["step keep 0"], "the first step", in: app)
    see(app.any("open Compare the offers"), "the step as a subtask")
    see(app.staticTexts["step 0"], "the step after it")
    XCTAssertEqual(app.staticTexts["step 0"].label, "Book the technician")
    tap(app.buttons["steps discard"], "Discard", in: app)
    XCTAssert(app.staticTexts["step 0"].waitForNonExistence(timeout: 10), "the drafts stay")
    XCTAssert(app.any("open Compare the offers").exists, "the kept step went with the drafts")
  }
}

/// A model on this Mac, on a port of its own: one request at a time, each answered at once.
/// (It answers on a thread of its own: `nonisolated`, or Swift ends the tests at its first closure.)
private nonisolated final class PretendModel: Sendable {
  let base: String
  private let socket: Int32
  private let asked = Mutex(0)

  /// How many questions reached it; its list of models doesn't count.
  var questions: Int { asked.withLock { $0 } }

  init() throws {
    let fd = Darwin.socket(AF_INET, SOCK_STREAM, 0)
    var at = sockaddr_in()
    at.sin_family = sa_family_t(AF_INET)
    at.sin_addr.s_addr = inet_addr("127.0.0.1")
    var size = socklen_t(MemoryLayout<sockaddr_in>.size)
    let bound = withUnsafeMutablePointer(to: &at) {
      $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
        bind(fd, $0, size) == 0 && listen(fd, 8) == 0 && getsockname(fd, $0, &size) == 0
      }
    }
    guard bound else { throw URLError(.cannotConnectToHost) }
    socket = fd
    base = "http://127.0.0.1:\(UInt16(bigEndian: at.sin_port))/v1"
    Thread.detachNewThread { [self] in
      while true {
        let one = accept(fd, nil, nil)
        guard one >= 0 else { return }
        // Who hangs up early ends the connection, not the test.
        var quiet: Int32 = 1
        setsockopt(one, SOL_SOCKET, SO_NOSIGPIPE, &quiet, socklen_t(MemoryLayout<Int32>.size))
        let body = answer(Self.request(one))
        let said = Array(
          "HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: \(body.utf8.count)\r\nconnection: close\r\n\r\n\(body)"
            .utf8)
        _ = send(one, said, said.count, 0)
        close(one)
      }
    }
  }

  func stop() {
    shutdown(socket, SHUT_RDWR)
    close(socket)
  }

  private func answer(_ request: String) -> String {
    if request.hasPrefix("GET") { return #"{"data":[{"id":"pretend"}]}"# }
    asked.withLock { $0 += 1 }
    let said =
      if request.contains("Rename the oat milk") {
        #"{"answer":"","tasks":[],"make":[],"change":[{"task":"\#(Self.name(of: "Oat milk", in: request))","title":"Oat milk, two cartons","start":null,"deadline":null,"priority":null,"addTags":[],"removeTags":[],"list":null,"done":null}]}"#
      } else if request.contains("Plan a picnic") {
        #"{"answer":"Two tasks for a picnic.","tasks":[],"make":[{"title":"Buy strawberries","list":null,"date":null,"note":null},{"title":"Pack the blanket","list":null,"date":null,"note":"The big one"}],"change":[]}"#
      } else if request.contains("What is due") {
        #"{"answer":"Nothing much.","tasks":[],"make":[],"change":[]}"#
      } else {
        #"{"steps":["Compare the offers","Book the technician"]}"#
      }
    let whole: [String: Any] = [
      "choices": [["finish_reason": "stop", "message": ["role": "assistant", "content": said]]]
    ]
    let data = (try? JSONSerialization.data(withJSONObject: whole)) ?? Data()
    return String(decoding: data, as: UTF8.self)
  }

  /// What the request calls the task: the word before its title.
  private static func name(of title: String, in request: String) -> String {
    let row = request.range(of: "t[0-9]+: \(title)", options: .regularExpression)
    return row.map { String(request[$0].prefix { $0 != ":" }) } ?? "none"
  }

  private static func request(_ one: Int32) -> String {
    var all: [UInt8] = []
    var part = [UInt8](repeating: 0, count: 65536)
    while true {
      let text = String(decoding: all, as: UTF8.self)
      if let head = text.range(of: "\r\n\r\n") {
        let length = text[..<head.lowerBound].lowercased().components(separatedBy: "\r\n")
          .first { $0.hasPrefix("content-length:") }
          .flatMap { Int($0.dropFirst(15).trimmingCharacters(in: .whitespaces)) }
        if text[head.upperBound...].utf8.count >= length ?? 0 { return text }
      }
      let n = recv(one, &part, part.count, 0)
      guard n > 0 else { return text }
      all += part.prefix(n)
    }
  }
}
