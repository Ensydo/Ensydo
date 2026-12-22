import XCTest

/// The app driven as a user does, against the real core in the simulator. The video in Review is
/// the first test's (scripts/shots.sh), so it waits a moment where a person would look.
nonisolated final class TourTests: XCTestCase {
  override func setUp() { continueAfterFailure = false }

  @MainActor private func launch(_ arguments: String...) -> XCUIApplication {
    let app = XCUIApplication()
    app.launchArguments = arguments
    app.launch()
    return app
  }

  @MainActor private func look(_ seconds: Double = 1) { Thread.sleep(forTimeInterval: seconds) }

  @MainActor private func see(_ e: XCUIElement, _ what: String) {
    XCTAssert(e.waitForExistence(timeout: 15), "not there: \(what)")
  }

  // @feature:tasks.complete
  // @feature:tasks.undo
  // @feature:tasks.add
  // @feature:tasks.quick-add-parsing
  // @feature:tasks.open-details
  // @feature:tasks.due-date
  // @feature:views.today
  // @feature:views.upcoming
  @MainActor func testTour() {
    let app = launch("-demo", "YES")
    let plants = app.buttons["check Water the plants"]
    see(plants, "the demo's Today")
    look(2)

    // Ticked off, gone from the open ones, and back with Undo.
    plants.tap()
    see(app.buttons["undo"], "the toast")
    look(1.2)
    app.buttons["undo"].tap()
    look(1.2)

    // A task typed with its day and tag lands on Today.
    app.buttons["add"].firstMatch.tap()
    let field = app.textFields["new task"]
    see(field, "quick add")
    field.typeText("Water the tomatoes tonight #garden")
    look(1.2)
    app.buttons["add it"].tap()
    look(0.8)
    // It stays open for the next one; a tap on the page above closes it.
    app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.12)).tap()
    XCTAssert(field.waitForNonExistence(timeout: 15), "quick add still open")
    see(app.buttons["check Water the tomatoes"], "the new task on Today")
    look(1.5)

    // Its card: a new day, then closed.
    app.descendants(matching: .any)["open Water the tomatoes"].firstMatch.tap()
    see(app.buttons["when"], "the card")
    look(1.2)
    app.buttons["when"].tap()
    look(0.8)
    app.buttons["Tomorrow"].tap()
    look(1.2)
    app.buttons["close card"].tap()
    look(0.8)

    // Moved to tomorrow, so it's on Upcoming.
    app.tabBars.buttons["Upcoming"].tap()
    see(app.buttons["check Water the tomatoes"], "the task on Upcoming")
    look(1.5)

    // The lists, and one of them.
    app.tabBars.buttons["Lists"].tap()
    look(1.2)
    app.buttons["list Moving to the new flat"].tap()
    see(app.buttons["check Label the boxes by room"], "the list's tasks")
    look(1.2)
    app.swipeUp()
    look(0.6)
    app.buttons["check Put up the shelves"].tap()
    look(1.8)
  }

  // @feature:onboarding.local-mode
  // @feature:tasks.instant-edits
  /// Without an account: Get started, a first task, and it's still there after a restart. The
  /// profile's key goes through the real Keychain.
  @MainActor func testLocalProfileSurvivesARestart() {
    var app = launch()
    let start = app.buttons["get started"]
    if start.waitForExistence(timeout: 10) { start.tap() }
    let title = "Kept \(Int.random(in: 1000...9999))"
    see(app.buttons["add"].firstMatch, "Today")
    app.buttons["add"].firstMatch.tap()
    see(app.textFields["new task"], "quick add")
    app.textFields["new task"].typeText(title + "\n")
    see(app.buttons["check \(title)"], "the new task")
    app.terminate()
    app = launch()
    see(app.buttons["check \(title)"], "the task after a restart")
  }
}
