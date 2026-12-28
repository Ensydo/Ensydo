import XCTest

/// Settings › Help: the tour starts from there too.
nonisolated extension TourTests {
  // @feature:settings.help
  // @feature:onboarding.tour
  @MainActor func testTourFromHelp() {
    let app = XCUIApplication()
    app.launchArguments = ["-demo", "YES", "-tab", "lists", "-settings", "help"]
    app.launch()
    let tour = app.buttons["take the tour"]
    XCTAssert(tour.waitForExistence(timeout: 20), "Help has no tour")
    tour.tap()
    XCTAssert(tour.waitForNonExistence(timeout: 20), "Settings stay open")
    XCTAssert(app.buttons["end tour"].waitForExistence(timeout: 10), "no tour's list is open")
  }
  // @feature:onboarding.help-tips
  @MainActor func testTipFromHelp() {
    let app = XCUIApplication()
    app.launchArguments = ["-demo", "YES", "-tab", "today", "-settings", "help"]
    app.launch()
    let attempt = app.buttons["try swipe"]
    XCTAssert(app.buttons["take the tour"].waitForExistence(timeout: 20), "no Help")
    // The list has only the rows near the screen.
    for _ in 0..<6 where !(attempt.exists && attempt.isHittable) { app.swipeUp() }
    XCTAssert(attempt.exists, "Help has no tips")
    attempt.tap()
    let says = app.staticTexts["tip says"]
    XCTAssert(says.waitForExistence(timeout: 10), "nothing points at a task")
    XCTAssert(says.label.contains("To the right"), says.label)
    Thread.sleep(forTimeInterval: 1)
    app.buttons["tip ok"].tap()
    XCTAssert(says.waitForNonExistence(timeout: 5), "the bubble stays")
  }
}
