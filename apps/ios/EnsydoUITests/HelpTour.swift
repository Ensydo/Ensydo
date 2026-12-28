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
}
