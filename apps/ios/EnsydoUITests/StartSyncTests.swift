import XCTest

/// Get started's step about other devices, on a phone used without an account. inspect/inspect.sh
/// gives the server. Without one: skipped.
nonisolated final class StartSyncTests: XCTestCase {
  override func setUp() { continueAfterFailure = false }

  // @feature:onboarding.get-started
  // @feature:sync.start
  @MainActor func testTheDevicesStepBringsTheTasksIntoAnAccount() throws {
    guard let server = ProcessInfo.processInfo.environment["ENSYDO_SERVER"] else {
      throw XCTSkip("no server")
    }
    let password = "a long Enough one 42"
    let address = "ios-step-\(Int.random(in: 100_000...999_999))@example.test"
    let title = "Renew the passport"
    var app = XCUIApplication()
    func see(_ e: XCUIElement, _ what: String) { seePastQuestions(e, what, in: app) }
    func tap(_ id: String) {
      let button = app.buttons[id].firstMatch
      _ = button.waitForExistence(timeout: 15)
      for _ in 0..<4 where !app.clear(button) { app.swipeUp() }
      see(button, id)
      button.tap()
    }
    func fill(_ button: String) {
      let email = app.textFields["email"]
      see(email, "the email field")
      email.tap()
      email.enter(address)
      let secret = app.secureTextFields["password"]
      secret.tap()
      secret.enter(password)
      app.buttons[button].tap()
    }
    func start(_ more: String...) {
      app.terminate()
      app = XCUIApplication()
      app.launchArguments =
        ["-fresh", "YES", "-server", server, "-typedpassword", "YES", "-tab", "inbox"] + more
      app.launch()
    }

    start("-local", "YES")
    see(app.buttons["add"].firstMatch, "the plus")
    app.buttons["add"].firstMatch.tap()
    let task = app.field("new task")
    see(task, "quick add")
    task.enter(title)
    task.typeText("\n")
    see(app.buttons["check \(title)"], "the new task")

    // All its steps, then the one about other devices.
    tap("start fold")
    tap("start row")
    let step = app.buttons["start devices"]
    _ = step.waitForExistence(timeout: 15)
    for _ in 0..<4 where !app.clear(step) { app.swipeUp() }
    see(step, "the step about other devices")
    let picture = XCTAttachment(screenshot: app.screenshot())
    picture.name = "devices-step"
    picture.lifetime = .keepAlways
    add(picture)
    step.tap()
    // The tasks wait for the account, and can be had back.
    see(app.buttons["keep local"], "the way back")
    tap("sign in")
    fill("sign up now")
    try keepRecoveryKey(in: app)
    XCTAssert(app.buttons["check \(title)"].waitForExistence(timeout: 30), "the task didn't come along")
    // The step is answered.
    XCTAssertFalse(app.buttons["start devices"].exists, "still asked about other devices")

    // The other device: a new phone.
    Thread.sleep(forTimeInterval: 5)
    start("-signin", "YES")
    fill("sign in now")
    see(app.tabBars.buttons["Browse"], "the app itself")
    answerPasswordQuestion(in: app)
    XCTAssert(
      app.buttons["check \(title)"].waitForExistence(timeout: 60), "the task isn't on the other device")
  }
}
