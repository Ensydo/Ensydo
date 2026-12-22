import XCTest

/// An account in the simulator, against a real server on the Mac (inspect/inspect.sh, which also
/// plays the account's other device). Without one there's nothing to log in to: skipped.
nonisolated final class AccountTests: XCTestCase {
  override func setUp() { continueAfterFailure = false }

  // @feature:account.login
  // @feature:account.login-other-server
  // @feature:sync.live
  @MainActor func testLogInAndSync() throws {
    let env = ProcessInfo.processInfo.environment
    guard let server = env["ENSYDO_SERVER"], let email = env["ENSYDO_EMAIL"],
      let password = env["ENSYDO_PASSWORD"]
    else { throw XCTSkip("no server") }

    var app = XCUIApplication()
    app.launchArguments = ["-server", server]
    app.launch()
    let home = XCUIApplication(bundleIdentifier: "com.apple.springboard")
    XCTAssert(app.buttons["sign in"].waitForExistence(timeout: 30), "no welcome page")
    app.buttons["sign in"].tap()

    // The password mistyped first: it says so and stays open.
    let field = app.textFields["email"]
    XCTAssert(field.waitForExistence(timeout: 15), "no email field")
    field.tap()
    field.enter(email)
    let secret = app.secureTextFields["password"]
    secret.tap()
    secret.enter("wrong")
    app.buttons["sign in now"].tap()
    XCTAssert(app.staticTexts["problem"].waitForExistence(timeout: 60), "a wrong password went by")
    secret.tap()
    secret.enter(password)
    app.buttons["sign in now"].tap()

    // The account's tasks. What iOS asks meanwhile (save the password, notifications) lies above.
    let theirs = app.buttons["check Call the dentist"]
    for _ in 0..<60 where !theirs.exists || !theirs.isHittable {
      for (from, name) in [(home, "Allow"), (home, "Not Now"), (app, "Not Now")] {
        let button = from.buttons[name]
        if button.exists { button.tap() }
      }
      Thread.sleep(forTimeInterval: 1)
    }
    XCTAssert(theirs.isHittable, "the account's tasks never came")

    // Both ways: the other device answers this task with one of its own.
    app.buttons["add"].firstMatch.tap()
    XCTAssert(app.textFields["new task"].waitForExistence(timeout: 15), "no quick add")
    app.textFields["new task"].enter("Added on the iPhone")
    app.textFields["new task"].typeText("\n")
    app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.12)).tap()
    XCTAssert(
      app.buttons["check Added on the other device"].waitForExistence(timeout: 120),
      "nothing came from the other device")

    // Still logged in after a restart.
    app.terminate()
    app = XCUIApplication()
    app.launch()
    XCTAssert(
      app.buttons["check Added on the other device"].waitForExistence(timeout: 30),
      "logged out by a restart")
  }
}
