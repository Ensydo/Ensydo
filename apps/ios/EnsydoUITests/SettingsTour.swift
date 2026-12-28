import XCTest

/// Settings: the search beside its name.
nonisolated extension TourTests {
  // @feature:settings.sections-nav
  @MainActor func testSettingsSearch() {
    let app = XCUIApplication()
    app.launchArguments = ["-demo", "YES", "-tab", "lists", "-settings", "all"]
    app.launch()
    let look = app.buttons["settings search"]
    XCTAssert(look.waitForExistence(timeout: 20), "no search beside the name")
    let field = app.textFields["settings search field"]
    XCTAssertFalse(field.exists, "the field is there before it's asked for")
    look.tap()
    XCTAssert(field.waitForExistence(timeout: 5), "the button doesn't turn into the field")
    XCTAssert(look.waitForNonExistence(timeout: 5), "the button stays beside the field")
    // The keyboard is up by itself.
    XCTAssert(app.keyboards.firstMatch.waitForExistence(timeout: 10), "nothing can be typed yet")
    field.typeText("tags")
    let found = app.buttons.containing(NSPredicate(format: "label CONTAINS 'Tags'")).firstMatch
    XCTAssert(found.waitForExistence(timeout: 10), "Tags isn't found")
    XCTAssertFalse(app.staticTexts["Connections"].exists, "the groups are still there")
    Thread.sleep(forTimeInterval: 1)
    app.buttons["settings search close"].tap()
    XCTAssert(look.waitForExistence(timeout: 5), "the button doesn't come back")
    XCTAssert(app.staticTexts["Connections"].waitForExistence(timeout: 5), "the pages stay away")
  }
}
