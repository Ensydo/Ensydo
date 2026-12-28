import XCTest

/// Settings: the way out, and the search beside its name.
nonisolated extension TourTests {
  // @feature:settings.sections-nav
  @MainActor func testSettingsSearch() {
    let app = XCUIApplication()
    app.launchArguments = ["-demo", "YES", "-tab", "lists", "-settings", "all"]
    app.launch()
    let look = app.buttons["settings search"]
    XCTAssert(look.waitForExistence(timeout: 20), "no search beside the name")
    // One way out: Done on the first page, the arrow on those after it.
    let done = app.buttons["Done"]
    XCTAssert(done.exists, "no way out")
    app.buttons["settings general"].tap()
    XCTAssert(look.waitForNonExistence(timeout: 5), "Language & region doesn't open")
    XCTAssertFalse(done.exists, "two ways out")
    app.navigationBars.buttons.firstMatch.tap()
    XCTAssert(look.waitForExistence(timeout: 5), "the arrow doesn't go back")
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
    done.tap()
    XCTAssert(done.waitForNonExistence(timeout: 5), "Settings stays open")
  }

  /// Open before the settings are there, it finds them once they are.
  // @feature:settings.sections-nav
  @MainActor func testSettingsSearchFromTheStart() {
    let app = XCUIApplication()
    app.launchArguments = [
      "-demo", "YES", "-tab", "lists", "-settings", "all", "-settingssearch", "time",
    ]
    app.launch()
    let found = app.buttons.containing(NSPredicate(format: "label CONTAINS 'Time format'"))
    XCTAssert(found.firstMatch.waitForExistence(timeout: 30), "Time format isn't found")
  }
}
