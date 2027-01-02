import XCTest

/// A task another device deletes for good while the phone is offline and changes it: the changes are
/// kept under Drafts. inspect/inspect.sh gives the account, takes the server away once a task
/// "Gone elsewhere" is there (a file `away` in the folder it names), and brings it back without the
/// task once a file `changed` is there. Without them: skipped.
nonisolated final class DraftsTests: XCTestCase {
  override func setUp() { continueAfterFailure = false }

  // @feature:history.drafts
  // @feature:tasks.unsaved-drafts
  @MainActor func testChangesToATaskDeletedElsewhereAreKept() throws {
    let env = ProcessInfo.processInfo.environment
    guard let server = env["ENSYDO_SERVER"], let email = env["ENSYDO_DRAFTS_EMAIL"],
      let password = env["ENSYDO_PASSWORD"], let signals = env["ENSYDO_SIGNALS"]
    else { throw XCTSkip("no server") }
    let folder = URL(filePath: signals)
    let app = XCUIApplication()
    app.launchArguments = [
      "-fresh", "YES", "-signin", "YES", "-server", server, "-typedpassword", "YES",
    ]
    app.launchUncopied()
    func see(_ e: XCUIElement, _ what: String) {
      seePastQuestions(e, what, in: app)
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
    answerPasswordQuestion(in: app)

    see(app.buttons["add"].firstMatch, "the plus")
    app.buttons["add"].firstMatch.tap()
    let task = app.field("new task")
    see(task, "a new task")
    task.enter("Gone elsewhere")
    task.typeText("\n")
    see(app.any("open Gone elsewhere"), "the task")
    app.any("open Gone elsewhere").tap()
    let title = app.field("title")
    see(title, "its card")
    let away = folder.appending(path: "away").path
    for _ in 0..<120 where !FileManager.default.fileExists(atPath: away) {
      Thread.sleep(forTimeInterval: 1)
    }
    XCTAssert(FileManager.default.fileExists(atPath: away), "the server never went away")

    title.tap()
    title.typeText(" again ")
    // It's written a second after the last key.
    Thread.sleep(forTimeInterval: 3)
    // Where in the title the tap put the cursor isn't what's looked at here.
    let name = (title.stringValue ?? "").trimmingCharacters(in: .whitespaces)
    XCTAssert(name.contains("Gone elsewhere") && name.contains("again"), "its title is: \(name)")
    try Data().write(to: folder.appending(path: "changed"))

    // The card of a task that's gone goes by itself, and a note says what was kept.
    let show = app.buttons["show draft"]
    see(show, "the note of what was kept")
    XCTAssertFalse(title.exists, "the card of a deleted task is still open")
    show.tap()
    let draft = app.any("draft \(name)")
    see(draft, "the draft")
    XCTAssert(draft.label.contains("Renamed"), "it doesn't say what was changed: \(draft.label)")
    let picture = XCTAttachment(screenshot: app.screenshot())
    picture.name = "Drafts"
    picture.lifetime = .keepAlways
    add(picture)

    app.buttons["restore draft"].tap()
    see(app.staticTexts["No drafts."], "that none is left")
    app.tabBars.buttons["Inbox"].tap()
    see(app.any("open \(name)"), "the task, back in its list")
    XCTAssertEqual(
      app.descendants(matching: .any).matching(identifier: "open \(name)").count, 1)
  }
}
