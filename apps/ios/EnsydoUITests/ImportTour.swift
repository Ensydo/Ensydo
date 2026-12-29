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
    app.launch()

    importTakeout(in: app)
  }

  // @feature:import.google-tasks
  /// The same file chosen in iOS's own picker, which only lends it to the app.
  @MainActor func testGoogleTakeoutFromFiles() throws {
    let file = try XCTUnwrap(Bundle(for: Self.self).path(forResource: "takeout", ofType: "zip"))
    let name = "Ensydo import"
    let folder = try onMyIPhone().appendingPathComponent(name)
    try? FileManager.default.removeItem(at: folder)
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    try FileManager.default.copyItem(
      atPath: file, toPath: folder.appendingPathComponent("takeout.zip").path)
    let app = XCUIApplication()
    app.launchArguments = ["-demo", "YES", "-tab", "lists", "-settings", "google"]
    app.launch()
    let choose = app.buttons["import file"]
    seePastQuestions(choose, "Choose…", in: app)
    choose.tap()
    pick(["takeout", name, "On My iPhone"], in: app)
    importTakeout(in: app)
  }

  /// What's found in it, imported, and there.
  @MainActor private func importTakeout(in app: XCUIApplication) {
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
}
