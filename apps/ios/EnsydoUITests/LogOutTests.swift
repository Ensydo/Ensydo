import XCTest

/// Logging out: it's always asked, Cancel keeps everything, and what the server doesn't have yet is
/// asked about once more. inspect/inspect.sh gives the account, takes the server away once a file
/// `stop` is in the folder it names (then a file `stopped` is there) and brings it back once a file
/// `go` is. Without them: skipped.
nonisolated final class LogOutTests: XCTestCase {
  override func setUp() { continueAfterFailure = false }

  /// A red one shows every touch since the app started.
  override func tearDown() {
    guard (testRun?.failureCount ?? 0) > 0 else { return }
    for (n, touch) in Touch.all.enumerated() { Touch.tell("LogOutTests, touch \(n + 1)", touch) }
  }

  // @feature:account.logout
  @MainActor func testLoggingOutAsksAndLosesNothingUnasked() throws {
    let env = ProcessInfo.processInfo.environment
    guard let server = env["ENSYDO_SERVER"], let email = env["ENSYDO_DRAFTS_EMAIL"],
      let password = env["ENSYDO_PASSWORD"], let signals = env["ENSYDO_SIGNALS"]
    else { throw XCTSkip("no server") }
    let folder = URL(filePath: signals)
    let app = XCUIApplication()
    app.launchArguments = [
      "-fresh", "YES", "-signin", "YES", "-server", server, "-typedpassword", "YES",
      "-touches", "YES",
    ]
    app.launch()
    func see(_ e: XCUIElement, _ what: String) {
      seePastQuestions(e, what, in: app)
    }
    let secret = app.secureTextFields["password"]
    func logIn() {
      let address = app.textFields["email"]
      see(address, "the email field")
      address.tap()
      address.enter(email)
      secret.tap()
      secret.enter(password)
      app.buttons["sign in now"].tap()
      see(app.tabBars.buttons["Browse"], "the app itself")
      answerPasswordQuestion(in: app)
    }
    func add(_ name: String) {
      see(app.buttons["add"].firstMatch, "the plus")
      app.buttons["add"].firstMatch.tap()
      let task = app.field("new task")
      see(task, "a new task")
      task.enter(name)
      task.typeText("\n")
      see(app.any("open \(name)"), "the task \(name)")
    }
    func account() {
      app.tabBars.buttons["Browse"].tap()
      see(app.buttons["account"], "the account's button")
      app.buttons["account"].tap()
    }
    let question = app.alerts["Log out?"]
    func ask() {
      let row = app.buttons["Log out"].firstMatch
      _ = row.waitForExistence(timeout: 15)
      for _ in 0..<6 where !(row.exists && row.isHittable) { app.swipeUp() }
      see(row, "Log out")
      row.tap()
      XCTAssert(question.waitForExistence(timeout: 15), "it logs out without asking")
    }

    logIn()
    add("Kept through a log-out")
    account()
    see(app.staticTexts["Everything is on the server."], "that it's synced")

    // Cancel: nothing happens to the login or to the tasks.
    ask()
    let picture = XCTAttachment(screenshot: app.screenshot())
    picture.name = "Log out"
    picture.lifetime = .keepAlways
    self.add(picture)
    question.buttons["Cancel"].tap()
    XCTAssert(question.waitForNonExistence(timeout: 15), "the question stays")
    Thread.sleep(forTimeInterval: 3)
    XCTAssertFalse(app.buttons["get started"].exists, "Cancel logged out")
    app.buttons["Done"].tap()
    app.tabBars.buttons["Inbox"].tap()
    see(app.any("open Kept through a log-out"), "the task, after Cancel")

    // Something only the phone has: after the first question comes the one that counts it.
    try Data().write(to: folder.appending(path: "stop"))
    let stopped = folder.appending(path: "stopped").path
    for _ in 0..<30 where !FileManager.default.fileExists(atPath: stopped) {
      Thread.sleep(forTimeInterval: 1)
    }
    XCTAssert(FileManager.default.fileExists(atPath: stopped), "the server never went away")
    add("Only on the phone")
    account()
    ask()
    question.buttons["Log out"].tap()
    // It tries the server first, which takes as long as a request may.
    let lose = app.buttons["Log out and lose them"]
    XCTAssert(lose.waitForExistence(timeout: 200), "it doesn't say what's not synced yet")
    XCTAssertFalse(app.buttons["get started"].exists, "it's logged out already")
    try Data().write(to: folder.appending(path: "go"))
    lose.tap()
    see(app.buttons["get started"], "the start screen")
    XCTAssertFalse(
      app.staticTexts["Your last change wasn’t saved."].exists, "it says a change was lost")

    // The account has what was synced. With nothing open one question is all.
    app.buttons["sign in"].tap()
    logIn()
    app.tabBars.buttons["Inbox"].tap()
    see(app.any("open Kept through a log-out"), "the synced task, back from the server")
    XCTAssertFalse(app.any("open Only on the phone").exists, "what was given up is back")
    account()
    see(app.staticTexts["Everything is on the server."], "that it's synced")
    ask()
    question.buttons["Log out"].tap()
    see(app.buttons["get started"], "the start screen")
  }
}
