import XCTest

/// Where the cursor is in a card's title, by where and how it's tapped.
nonisolated extension TourTests {
  // @feature:tasks.title
  @MainActor func testCursorTapped() { typeAfterTheTitle(at: nil, byRow: false) }
  @MainActor func testCursorMiddle() { typeAfterTheTitle(at: 0.5, byRow: false) }
  @MainActor func testCursorRowTapped() { typeAfterTheTitle(at: nil, byRow: true) }
  @MainActor func testCursorRowRight() { typeAfterTheTitle(at: 0.9, byRow: true) }

  @MainActor private func typeAfterTheTitle(at x: Double?, byRow: Bool) {
    let app = XCUIApplication()
    app.launchArguments = ["-demo", "YES"] + (byRow ? [] : ["-card", "Water the plants"])
    app.launch()
    if byRow {
      let row = app.any("open Water the plants")
      XCTAssert(row.waitForExistence(timeout: 30), "no row")
      for _ in 0..<6 where !row.isHittable { app.swipeUp() }
      row.tap()
    }
    let title = app.field("title")
    XCTAssert(title.waitForExistence(timeout: 30), "no card")
    Thread.sleep(forTimeInterval: 2)
    let middle = title.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).screenPoint
    print("CURSOR frame \(title.frame) middle \(middle) debug \(title.debugDescription.prefix(1200))")
    if let x {
      title.coordinate(withNormalizedOffset: CGVector(dx: x, dy: 0.5)).tap()
    } else {
      title.tap()
    }
    Thread.sleep(forTimeInterval: 1)
    title.typeText(" today")
    XCTAssertEqual(title.stringValue, "Water the plants today")
  }
}
