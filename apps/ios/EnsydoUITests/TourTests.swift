import XCTest

final class TourTests: XCTestCase {
  @MainActor func testTour() {
    let app = XCUIApplication()
    app.launch()
    XCTAssert(app.staticTexts.firstMatch.waitForExistence(timeout: 20))
  }
}
