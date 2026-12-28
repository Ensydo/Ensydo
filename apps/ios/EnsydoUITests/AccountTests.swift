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

    // The account's tasks. What iOS asks meanwhile (save the password, notifications) lies above, and
    // the password's question can come seconds after the tasks: it's waited for, or it would cover the
    // field typed into next. It doesn't come every time.
    let theirs = app.buttons["check Call the dentist"]
    var asked = false
    var quiet = 0
    for _ in 0..<90 {
      for (from, name) in [(home, "Allow"), (home, "Not Now"), (app, "Not Now")] {
        let button = from.buttons[name]
        if button.exists {
          button.tap()
          asked = asked || name == "Not Now"
        }
      }
      if theirs.exists && theirs.isHittable {
        quiet += 1
        if asked || quiet > 20 { break }
      }
      Thread.sleep(forTimeInterval: 1)
    }
    XCTAssert(theirs.isHittable, "the account's tasks never came")

    // Both ways: the other device answers this task with one of its own.
    app.buttons["add"].firstMatch.tap()
    XCTAssert(app.field("new task").waitForExistence(timeout: 15), "no quick add")
    app.field("new task").enter("Added on the iPhone")
    app.field("new task").typeText("\n")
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

  // @feature:account.sign-up
  // @feature:account.delete
  // @feature:backup.recovery-key
  // @feature:onboarding.start-choice
  // @feature:settings.privacy-security
  /// A new account in a throwaway profile: its recovery key kept, its settings opened, and deleted.
  @MainActor func testSignUpAndDelete() throws {
    guard let server = ProcessInfo.processInfo.environment["ENSYDO_SERVER"] else {
      throw XCTSkip("no server")
    }
    let app = XCUIApplication()
    app.launchArguments = [
      "-fresh", "YES", "-signin", "signup", "-server", server, "-typedpassword", "YES",
    ]
    app.launch()
    let home = XCUIApplication(bundleIdentifier: "com.apple.springboard")
    /// Waits for it, past what iOS asks meanwhile (save the password, notifications).
    func see(_ e: XCUIElement, _ what: String) {
      for _ in 0..<60 {
        if e.exists && e.isHittable { return }
        for (from, name) in [(home, "Allow"), (home, "Not Now"), (app, "Not Now")] {
          let button = from.buttons[name]
          if button.exists { button.tap() }
        }
        Thread.sleep(forTimeInterval: 1)
      }
      XCTFail("not there: \(what)")
    }
    let password = "a long Enough one 42"
    let email = app.textFields["email"]
    see(email, "the email field")
    email.tap()
    email.enter("ios-new-\(Int.random(in: 100_000...999_999))@example.test")
    let secret = app.secureTextFields["password"]
    secret.tap()
    secret.enter(password)
    app.buttons["sign up now"].tap()

    // Its recovery key: another one isn't taken.
    let shown = app.descendants(matching: .any)["key"].firstMatch
    see(shown, "the recovery key")
    let key = try XCTUnwrap(shown.value as? String)
    app.buttons["key saved"].tap()
    let typed = app.field("recovery key")
    see(typed, "the field for the key")
    typed.tap()
    typed.typeText("ABCD")
    app.buttons["key done"].tap()
    see(app.staticTexts["problem"], "that it's another key")
    typed.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 4) + key)
    app.buttons["key done"].tap()
    see(app.tabBars.buttons["Browse"], "the app itself")

    // Settings › Privacy & security, and the account deleted there.
    app.tabBars.buttons["Browse"].tap()
    see(app.buttons["account"], "the account's button")
    app.buttons["account"].tap()
    see(app.buttons["settings"], "the way to the settings")
    app.buttons["settings"].tap()
    func reach(_ id: String) {
      let row = app.buttons[id]
      _ = row.waitForExistence(timeout: 15)
      for _ in 0..<6 where !(row.exists && row.isHittable) { app.swipeUp() }
      see(row, id)
      row.tap()
    }
    reach("settings privacy")
    reach("delete account")
    let current = app.secureTextFields["password"]
    see(current, "the password's field")
    current.tap()
    current.enter(password)
    let word = app.field("word")
    word.tap()
    word.enter("DELETE")
    app.swipeUp()
    app.buttons["delete account now"].tap()
    see(app.buttons["get started"], "the start screen")
  }
}
