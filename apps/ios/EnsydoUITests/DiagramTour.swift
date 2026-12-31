import XCTest

nonisolated extension TourTests {
  // @feature:tasks.description-diagrams
  @MainActor func testDiagrams() {
    let app = XCUIApplication()
    app.launchArguments = ["-demo", "YES", "-tab", "today", "-link", "diagram"]
    app.start()
    let diagram = app.buttons["diagram"].firstMatch
    XCTAssert(diagram.waitForExistence(timeout: 60), "no diagram")
    XCTAssert(diagram.frame.height > 100 && app.frame.width >= diagram.frame.maxX, "\(diagram.frame)")
    // The one with a mistake shows its text.
    XCTAssert(app.staticTexts["diagram failed"].waitForExistence(timeout: 20), "the mistake isn't told")
    Thread.sleep(forTimeInterval: 0.5)

    diagram.tap()
    let alone = app.images["diagram alone"].firstMatch
    XCTAssert(alone.waitForExistence(timeout: 10), "not on its own")
    let small = alone.frame.width
    alone.doubleTap()
    Thread.sleep(forTimeInterval: 1)
    XCTAssert(alone.frame.width > small * 1.5, "not larger")
    app.buttons["diagram done"].tap()
    XCTAssert(alone.waitForNonExistence(timeout: 5), "still there")

    app.buttons["diagram edit"].firstMatch.tap()
    XCTAssert(app.keyboards.firstMatch.waitForExistence(timeout: 10), "its text can't be written")
    XCTAssert(diagram.waitForNonExistence(timeout: 5), "still a picture")
  }
}
