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
    app.launchArguments = ["-server", server, "-toast", "30", "-touches", "YES"]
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
    // The field takes the keyboard by itself, on a busy Mac seconds after the sheet is there.
    XCTAssert(app.keyboards.firstMatch.waitForExistence(timeout: 30), "no keyboard for the new task")
    app.field("new task").enter("Added on the iPhone")
    app.field("new task").typeText("\n")
    // @feature:updates.own-devices
    // What it changed is said at the top for a few seconds: a tap shows more.
    let news = app.buttons["own news"]
    XCTAssert(news.waitForExistence(timeout: 120), "nothing said what the other device changed")
    // iOS's own banner about what's overdue can lie over it, and takes a tap while it leaves.
    let banner = home.descendants(matching: .any)
      .matching(NSPredicate(format: "label CONTAINS 'overdue'")).firstMatch
    XCTAssert(banner.waitForNonExistence(timeout: 30), "iOS's banner stays")
    Thread.sleep(forTimeInterval: 1)
    news.tap()
    // One look says both, that it opened and what it says.
    let said = app.buttons.matching(identifier: "news")
      .matching(NSPredicate(format: "label CONTAINS 'Added on the other device'")).firstMatch
    XCTAssert(said.waitForExistence(timeout: 15), "the news didn't open, or says something else")
    XCTAssert(scrolled(app, to: "check Added on the other device", 120), "nothing came from the other device")

    // Still logged in after a restart.
    app.terminate()
    app = XCUIApplication()
    app.launch()
    XCTAssert(scrolled(app, to: "check Added on the other device", 30), "logged out by a restart")
  }

  /// Whether it comes within `seconds`. It may be further down than the screen shows, where a list
  /// has no rows yet.
  @MainActor private func scrolled(_ app: XCUIApplication, to id: String, _ seconds: Double) -> Bool {
    let row = app.buttons[id]
    let end = Date.now.addingTimeInterval(seconds)
    while Date.now < end {
      if row.waitForExistence(timeout: 3) { return true }
      app.swipeUp()
    }
    return row.exists
  }

  // @feature:account.login-other-server
  /// Another server's address: one with no Ensydo isn't taken, one that answers is said on the page,
  /// and the way back leads to the page before, with what was typed still there.
  @MainActor func testAnotherServer() throws {
    guard let server = ProcessInfo.processInfo.environment["ENSYDO_SERVER"] else {
      throw XCTSkip("no server")
    }
    let app = XCUIApplication()
    app.launchArguments = [
      "-fresh", "YES", "-server", "http://localhost:9", "-typedpassword", "YES",
    ]
    app.launch()
    func see(_ e: XCUIElement, _ what: String) { seePastQuestions(e, what, in: app) }
    see(app.buttons["sign in"], "the start screen")
    app.buttons["sign in"].tapAtRest()
    let email = app.textFields["email"]
    see(email, "the email field")
    email.tapAtRest()
    email.enter("ana@example.com")
    XCTAssertFalse(app.buttons["change server"].exists, "a server is named that nobody chose")

    app.buttons["more ways"].tapAtRest()
    see(app.buttons["another server"], "the way to another server")
    app.buttons["another server"].tapAtRest()
    let address = app.textFields["server"]
    see(address, "the address's field")
    address.tapAtRest()
    address.enter("http://localhost:9")
    app.buttons["use server"].tap()
    see(app.staticTexts["problem"], "that there's no Ensydo")
    func left() -> Bool { address.stringValue?.contains("localhost:9") == true }
    for _ in 0..<5 where left() {
      // At the end, whatever is in it.
      address.coordinate(withNormalizedOffset: CGVector(dx: 0.95, dy: 0.5)).tap()
      address.typeText(
        String(repeating: XCUIKeyboardKey.delete.rawValue, count: (address.stringValue ?? "").count))
    }
    XCTAssertFalse(left(), "the wrong address can't be deleted")
    address.enter(server)
    app.buttons["use server"].tap()
    see(app.staticTexts["chosen server"], "which server it is now")
    XCTAssertEqual(email.stringValue, "ana@example.com", "the email address is lost")

    // Swiped back from the edge, as every page.
    app.coordinate(withNormalizedOffset: .init(dx: 0, dy: 0.5))
      .press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: .init(dx: 0.9, dy: 0.5)))
    see(app.buttons["get started"], "the start screen again")
  }

  // @feature:account.login
  /// The recovery key asked for after a two-step code: the way back is the login, as the code that
  /// was taken doesn't work again.
  @MainActor func testBackFromRecoveryKey() {
    let app = XCUIApplication()
    app.launchArguments = ["-fresh", "YES", "-signin", "unlock"]
    app.launch()
    func see(_ e: XCUIElement, _ what: String) { seePastQuestions(e, what, in: app) }
    see(app.staticTexts["Enter your recovery key"].firstMatch, "the recovery key's page")
    app.coordinate(withNormalizedOffset: .init(dx: 0, dy: 0.5))
      .press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: .init(dx: 0.9, dy: 0.5)))
    see(app.buttons["more ways"], "the login")
  }

  // @feature:account.sign-up
  // @feature:account.delete
  // @feature:backup.recovery-key
  // @feature:onboarding.start-choice
  // @feature:settings.privacy-security
  // @feature:account.login
  // @feature:share.routines
  // @feature:account.passkeys
  /// A new account in a throwaway profile: its recovery key kept, the phone lost and the account's
  /// task back on a new one, its settings opened, and deleted.
  @MainActor func testSignUpAndDelete() throws {
    guard let server = ProcessInfo.processInfo.environment["ENSYDO_SERVER"] else {
      throw XCTSkip("no server")
    }
    var app = XCUIApplication()
    app.launchArguments = [
      "-fresh", "YES", "-signin", "signup", "-server", server, "-typedpassword", "YES",
    ]
    app.launch()
    /// Waits for it, past what iOS asks meanwhile (save the password, notifications).
    func see(_ e: XCUIElement, _ what: String) {
      seePastQuestions(e, what, in: app)
    }
    let password = "a long Enough one 42"
    let address = "ios-new-\(Int.random(in: 100_000...999_999))@example.test"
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
    func answered() { answerPasswordQuestion(in: app) }
    fill("sign up now")

    // Its recovery key: another one isn't taken.
    let shown = app.descendants(matching: .any)["key"].firstMatch
    see(shown, "the recovery key")
    answered()
    let key = try XCTUnwrap(shown.value as? String)
    // iOS's question about the password can come once the key is read.
    see(app.buttons["key saved"], "that the key is saved")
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

    // A task, and the account's sheet says it's on the server.
    app.buttons["add"].firstMatch.tap()
    let task = app.field("new task")
    see(task, "quick add")
    task.enter("Kept through a lost phone")
    task.typeText("\n")
    let kept = "check Kept through a lost phone"
    see(app.buttons[kept], "the new task")
    func account() {
      app.tabBars.buttons["Browse"].tap()
      see(app.buttons["account"], "the account's button")
      app.buttons["account"].tap()
    }
    account()
    see(app.staticTexts["Everything is on the server."], "that it's synced")

    // Every start of a throwaway profile is an empty one with no keys: the phone is lost.
    app.terminate()
    app = XCUIApplication()
    app.launchArguments = [
      "-fresh", "YES", "-signin", "YES", "-server", server, "-typedpassword", "YES", "-passkeys",
      "sample",
    ]
    app.launch()
    // The other ways in are on a sheet of their own.
    // @feature:account.login-passkey
    see(app.buttons["more ways"], "the way to the other ways")
    app.buttons["more ways"].tap()
    see(app.buttons["sign in with a passkey"], "the passkey's button")
    app.buttons["Cancel"].tap()
    XCTAssert(
      app.buttons["sign in with a passkey"].waitForNonExistence(timeout: 15), "the sheet stays")
    fill("sign in now")
    see(app.buttons[kept], "the task on the new phone")
    answered()

    // A routine shared with an address nobody has: they'd get an email, which this server can't
    // send. That's said once the sheets it was shared from have closed.
    app.tabBars.buttons["Browse"].tap()
    see(app.buttons["routines"], "the way to the routines")
    app.buttons["routines"].tap()
    see(app.buttons["add routine"], "the Routines page")
    app.buttons["add routine"].tap()
    let name = app.textFields["routine name"]
    see(name, "the new routine")
    name.tap()
    name.enter("Water the plants")
    app.buttons["save routine"].tap()
    let routine = app.descendants(matching: .any)["open Water the plants"].firstMatch
    see(routine, "the routine")
    routine.tap()
    see(app.buttons["share routine"], "its Share button")
    app.buttons["share routine"].tap()
    let whom = app.textFields["share routine email"]
    see(whom, "whom to share it with")
    whom.tap()
    whom.enter("nobody-\(address)")
    app.buttons["Add"].tap()
    let share = app.buttons["share routine now"]
    XCTAssert(share.wait(for: \.isEnabled, toEqual: true, timeout: 30), "it can't be shared")
    share.tap()
    let failed = app.staticTexts.matching(
      NSPredicate(format: "label BEGINSWITH %@", "Not everyone could be invited"))
    XCTAssert(failed.firstMatch.waitForExistence(timeout: 30), "that nobody was invited")
    // In a list of its own now, it's another routine: the sheet of the one before is closed.
    XCTAssert(app.buttons["share routine"].waitForNonExistence(timeout: 15), "its sheet stays")
    see(routine, "the routine, still there")

    // Settings › Privacy & security, and the account deleted there.
    account()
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
    // Two made-up passkeys: removing one is asked about first.
    reach("remove passkey one")
    see(app.alerts["Remove this passkey?"], "the question")
    app.alerts.buttons["Cancel"].tap()
    XCTAssert(app.alerts.firstMatch.waitForNonExistence(timeout: 15), "the question stays")
    for _ in 0..<3 where !app.buttons["add passkey"].exists { app.swipeUp() }
    see(app.buttons["add passkey"], "the way to add one")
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
