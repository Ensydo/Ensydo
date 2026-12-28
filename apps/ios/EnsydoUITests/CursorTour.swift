import XCTest

/// Where the cursor is in a card's title.
nonisolated extension TourTests {
  // @feature:tasks.title
  // @feature:tasks.notes
  @MainActor func testCursorInTheTitle() {
    typeAfterTheTitle(coming: "straight")
  }

  @MainActor func testCursorFromTheNotes() {
    typeAfterTheTitle(coming: "notes")
  }

  @MainActor func testCursorInTheTitleOneField() {
    typeAfterTheTitle(coming: "straight", "-onefield", "YES")
  }

  @MainActor func testCursorFromTheNotesOneField() {
    typeAfterTheTitle(coming: "notes", "-onefield", "YES")
  }

  /// A tap to the right of a title's words puts the cursor behind them.
  @MainActor private func typeAfterTheTitle(coming from: String, _ more: String...) {
    let app = XCUIApplication()
    app.launchArguments = ["-demo", "YES", "-card", "Water the plants"] + more
    app.launch()
    let title = app.field("title")
    XCTAssert(title.waitForExistence(timeout: 30), "no card")
    if from == "notes" {
      let notes = app.field("notes")
      XCTAssert(notes.waitForExistence(timeout: 10), "no notes")
      notes.tap()
      notes.typeText("The big can")
    }
    title.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.5)).tap()
    title.typeText(" today")
    XCTAssertEqual(title.stringValue, "Water the plants today")
  }
}
