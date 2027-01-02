import XCTest

/// A login the server ends while a new task is half typed, under a task's open card, and while a
/// calendar is being added. inspect/inspect.sh gives the account and ends its login once a task
/// "End this login" and a file `typed` in the folder it names are there, then once a task ends in
/// "End it again", then once a file `end` is in the folder. Each time it then leaves a file `ended-1`,
/// `ended-2`, `ended-3` there. Without them: skipped.
nonisolated final class LockTests: XCTestCase {
  override func setUp() { continueAfterFailure = false }

  /// A red one shows every touch since the app started.
  override func tearDown() {
    guard (testRun?.failureCount ?? 0) > 0 else { return }
    for (n, touch) in Touch.all.enumerated() { Touch.tell("LockTests, touch \(n + 1)", touch) }
  }

  // @feature:account.login
  // @feature:tasks.unsaved-drafts
  @MainActor func testAnEndedLoginLocksAndLosesNothing() throws {
    let env = ProcessInfo.processInfo.environment
    guard let server = env["ENSYDO_SERVER"], let email = env["ENSYDO_ENDED_EMAIL"],
      let password = env["ENSYDO_PASSWORD"], let signals = env["ENSYDO_SIGNALS"]
    else { throw XCTSkip("no server") }
    let app = XCUIApplication()
    app.launchArguments = [
      "-fresh", "YES", "-signin", "YES", "-server", server, "-typedpassword", "YES",
      "-touches", "YES",
    ]
    app.launchUncopied()
    /// Waits for it, past what iOS asks meanwhile (save the password, notifications).
    func see(_ e: XCUIElement, _ what: String) {
      seePastQuestions(e, what, in: app)
    }
    func answered() { answerPasswordQuestion(in: app) }
    /// The server has ended the login, and the app has had the time to hear of it.
    func ended(_ time: Int) {
      let file = URL(filePath: signals).appending(path: "ended-\(time)").path
      for _ in 0..<120 where !FileManager.default.fileExists(atPath: file) {
        Thread.sleep(forTimeInterval: 1)
      }
      XCTAssert(FileManager.default.fileExists(atPath: file), "the login was never ended")
      Thread.sleep(forTimeInterval: 25)
    }
    let task = app.field("new task")
    func newTask() {
      see(app.buttons["add"].firstMatch, "the plus")
      app.buttons["add"].firstMatch.tap()
      see(task, "a new task")
      // The field takes it by itself, a moment after the sheet is there.
      XCTAssert(app.keyboards.firstMatch.waitForExistence(timeout: 15), "no keyboard for the new task")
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
    try Data().write(to: URL(filePath: signals).appending(path: "typed"))
    ended(1)
    XCTAssert(task.exists, "locked over what's being typed")
    XCTAssertEqual(task.stringValue, "Half a thou")

    // Closed without adding it: now it locks, by itself.
    let before = Touch.all.count
    app.coordinate(withNormalizedOffset: .init(dx: 0.5, dy: 0.12)).tap()
    Thread.sleep(forTimeInterval: 1)
    Touch.tell("beside the new task", Touch.all.dropFirst(before).last)
    see(app.buttons["remove ended"], "the start screen of an ended login")
    XCTAssert(app.staticTexts[email].exists, "it doesn't say whose")
    let picture = XCTAttachment(screenshot: app.screenshot())
    picture.lifetime = .keepAlways
    add(picture)

    func again() {
      app.buttons["sign in"].tap()
      see(secret, "the password's field")
      secret.tap()
      secret.enter(password)
      app.buttons["sign in now"].tap()
      see(app.tabBars.buttons["Browse"], "the app itself again")
      answered()
    }
    again()
    newTask()
    XCTAssertEqual(task.stringValue, "Half a thou", "the half typed task is lost")
    task.typeText("\n")

    // A card writes what's typed by itself, so it doesn't hold the lock: it goes, its words stay.
    see(app.any("open Half a thou"), "the task")
    app.any("open Half a thou").tap()
    let title = app.field("title")
    see(title, "its card")
    let notes = app.field("notes")
    notes.tap()
    notes.enter("Take the blue folder")
    title.tap()
    title.typeText(" End it again\n")
    see(app.buttons["remove ended"], "the start screen, with the card gone")
    XCTAssertFalse(title.exists, "the card lies over the start screen")
    again()
    // Where in the title the tap put the cursor isn't what's looked at here.
    let renamed = app.descendants(matching: .any).matching(
      NSPredicate(
        format: "identifier BEGINSWITH 'open ' AND identifier CONTAINS 'Half a thou' "
          + "AND identifier CONTAINS 'End it again'")
    ).firstMatch
    see(renamed, "the task with its new title")
    renamed.tap()
    see(app.any("Take the blue folder"), "the note typed before the lock")
    app.buttons["close card"].tap()

    // A calendar's link is nowhere else until it's added: the lock waits.
    see(app.tabBars.buttons["Browse"], "the tabs")
    app.tabBars.buttons["Browse"].tap()
    for way in ["open settings", "settings calendars", "add calendar"] {
      let row = app.any(way)
      _ = row.waitForExistence(timeout: 15)
      for _ in 0..<6 where !(row.exists && row.isHittable) { app.swipeUp() }
      see(row, way)
      row.tap()
    }
    let link = app.any("calendar link")
    see(link, "the calendar's link")
    link.tap()
    link.enter("https://example.com/half")
    try Data().write(to: URL(filePath: signals).appending(path: "end"))
    ended(3)
    XCTAssert(link.exists, "locked over a calendar being added")
    XCTAssertEqual(link.stringValue, "https://example.com/half")
    app.buttons["Cancel"].firstMatch.tap()
    see(app.buttons["remove ended"], "the start screen, once the calendar is given up")
  }
}
