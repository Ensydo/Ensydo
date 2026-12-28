import XCTest

nonisolated extension TourTests {
  // @feature:settings.licenses
  @MainActor func testLicenses() {
    let app = XCUIApplication()
    app.launchArguments = ["-demo", "YES", "-tab", "lists", "-settings", "licenses"]
    app.launch()
    let package = app.buttons["license"].firstMatch
    XCTAssert(package.waitForExistence(timeout: 20), "no package is listed")
    package.tap()
    XCTAssert(
      app.staticTexts.matching(NSPredicate(format: "label CONTAINS[c] 'permission'")).firstMatch
        .waitForExistence(timeout: 10), "its license has no text")
  }
}
