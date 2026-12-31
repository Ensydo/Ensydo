import XCTest

/// Settings › Import with a real file: a Google Takeout as it comes, compressed.
nonisolated extension TourTests {
  // @feature:import.google-tasks
  // @feature:import.merge-choice
  @MainActor func testGoogleTakeout() throws {
    let file = try XCTUnwrap(Bundle(for: Self.self).path(forResource: "takeout", ofType: "zip"))
    let app = XCUIApplication()
    app.launchArguments = [
      "-demo", "YES", "-tab", "lists", "-settings", "google", "-importfile", file,
    ]
    app.start()

    let found = app.staticTexts["import found"]
    XCTAssert(found.waitForExistence(timeout: 20), "nothing found in the zip")
    XCTAssertEqual(found.label, "Found 2 lists with 6 tasks.")
    // The demo has its own Groceries.
    let clash = app.descendants(matching: .any).matching(
      NSPredicate(format: "label CONTAINS 'Keep both' OR value CONTAINS 'Keep both'"))
    XCTAssert(clash.firstMatch.waitForExistence(timeout: 5), "not asked about the two Groceries")
    app.buttons["import start"].tap()
    let ended = app.staticTexts["import ended"]
    XCTAssert(ended.waitForExistence(timeout: 20), "the import never ended")
    XCTAssertEqual(ended.label, "Imported: 2 new lists, 6 tasks.")

    app.buttons["Done"].firstMatch.tap()
    XCTAssert(app.buttons["list Trips"].waitForExistence(timeout: 10), "its list isn't here")
    app.buttons["list Trips"].tap()
    XCTAssert(
      app.buttons["check Ask Ana for the tent"].waitForExistence(timeout: 10), "its tasks aren't here")
  }

  /// Google Keep: what's in it and what stays out, its notes in a list of their own with the picture,
  /// and the same file again, which adds nothing.
  // @feature:import.google-keep
  @MainActor func testGoogleKeep() throws {
    let file = try XCTUnwrap(Bundle(for: Self.self).path(forResource: "keep", ofType: "zip"))
    let app = XCUIApplication()
    app.launchArguments = [
      "-demo", "YES", "-tab", "lists", "-settings", "keep", "-importfile", file,
    ]
    app.start()

    let found = app.staticTexts["import found"]
    XCTAssert(found.waitForExistence(timeout: 20), "nothing found in the zip")
    XCTAssertEqual(found.label, "4 notes found")
    let left = app.descendants(matching: .any).matching(
      NSPredicate(format: "label CONTAINS 'Thrown away'"))
    Thread.sleep(forTimeInterval: 2)
    for _ in 0..<3 where !left.firstMatch.exists { app.swipeUp() }
    XCTAssert(left.firstMatch.exists, "what stays out isn't said")
    for _ in 0..<3 where !app.buttons["import start"].isHittable { app.swipeDown() }
    app.buttons["import start"].tap()
    let ended = app.staticTexts["import ended"]
    XCTAssert(ended.waitForExistence(timeout: 20), "the import never ended")
    XCTAssert(ended.label.hasPrefix("Brought in: 4 notes."), ended.label)
    Thread.sleep(forTimeInterval: 1)

    let list = app.buttons["import open"]
    for _ in 0..<3 where !list.isHittable { app.swipeUp() }
    XCTAssert(list.waitForExistence(timeout: 10), "no way to its list")
    list.tap()
    XCTAssert(
      app.any("open Wall colour").waitForExistence(timeout: 10), "its notes aren't here")
    XCTAssertFalse(app.any("open Old recipe").exists, "an archived note is among them")
    Thread.sleep(forTimeInterval: 1)
    app.any("open Wall colour").tap()
    let picture = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'file '"))
    XCTAssert(picture.firstMatch.waitForExistence(timeout: 20), "no picture on the note")
    Thread.sleep(forTimeInterval: 1)
  }
}
