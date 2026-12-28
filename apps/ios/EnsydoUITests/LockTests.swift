import XCTest

/// A login the server ends while a new task is half typed. inspect/inspect.sh gives the account and
/// ends its login once the account's task "End this login" is there. Without them: skipped.
nonisolated final class LockTests: XCTestCase {
  override func setUp() { continueAfterFailure = false }

  // @feature:account.login
  @MainActor func testAnEndedLoginLocksAndLosesNothing() throws {
    let env = ProcessInfo.processInfo.environment
    guard let server = env["ENSYDO_SERVER"], let email = env["ENSYDO_ENDED_EMAIL"],
      let password = env["ENSYDO_PASSWORD"]
    else { throw XCTSkip("no server") }
    let app = XCUIApplication()
    app.launchArguments = [
      "-fresh", "YES", "-signin", "YES", "-server", server, "-typedpassword", "YES",
    ]
    app.launch()
    /// Waits for it, past what iOS asks meanwhile (save the password, notifications).
    func see(_ e: XCUIElement, _ what: String) {
      seePastQuestions(e, what, in: app)
    }
    /// iOS asks to save the password up to seconds later, and not every time.
    func answered() {
      let no = app.buttons["Not Now"]
      if no.waitForExistence(timeout: 10) { no.tap() }
    }
    let task = app.field("new task")
    func newTask() {
      see(app.buttons["add"].firstMatch, "the plus")
      app.buttons["add"].firstMatch.tap()
      see(task, "a new task")
    }

    let address = app.textFields["email"]
    see(address, "the email field")
    address.tap()
    address.enter(email)
    let secret = app.secureTextFields["password"]
    secret.tap()
    secret.enter(password)
    app.buttons["sign in now"].tap()
    see(app.tabBars.buttons["Browse"], "the app itself")
    answered()

    newTask()
    task.enter("End this login")
    task.typeText("\n")
    // At once the next one, which the end finds half typed.
    newTask()
    task.enter("Half a thou")
    Thread.sleep(forTimeInterval: 25)
    XCTAssert(task.exists, "locked over what's being typed")
    XCTAssertEqual(task.stringValue, "Half a thou")

    // Closed without adding it: now it locks, by itself.
    app.coordinate(withNormalizedOffset: .init(dx: 0.5, dy: 0.12)).tap()
    see(app.buttons["remove ended"], "the start screen of an ended login")
    XCTAssert(app.staticTexts[email].exists, "it doesn't say whose")
    let picture = XCTAttachment(screenshot: app.screenshot())
    picture.lifetime = .keepAlways
    add(picture)

    app.buttons["sign in"].tap()
    see(secret, "the password's field")
    secret.tap()
    secret.enter(password)
    app.buttons["sign in now"].tap()
    see(app.tabBars.buttons["Browse"], "the app itself again")
    answered()
    newTask()
    XCTAssertEqual(task.stringValue, "Half a thou", "the half typed task is lost")
  }
}
