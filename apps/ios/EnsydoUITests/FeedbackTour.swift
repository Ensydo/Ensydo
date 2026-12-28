import XCTest

/// Settings › Feedback in the demo, which sends nothing: what's written waits in its thread.
nonisolated extension TourTests {
  // @feature:feedback.send
  // @feature:feedback.offline-queue
  // @feature:feedback.thread
  // @feature:feedback.screenshot-redact
  @MainActor func testFeedback() throws {
    // Any picture will do.
    let shot = FileManager.default.temporaryDirectory.appendingPathComponent("feedback.png")
    try XCUIScreen.main.screenshot().pngRepresentation.write(to: shot)

    let app = XCUIApplication()
    app.launchArguments = [
      "-demo", "YES", "-tab", "lists", "-settings", "yourfeedback", "-feedbackpicture", shot.path,
    ]
    app.launch()
    let write = app.buttons["write feedback"]
    XCTAssert(write.waitForExistence(timeout: 20), "no feedback page")
    write.tap()

    let field = app.field("feedback text")
    XCTAssert(field.waitForExistence(timeout: 10))
    XCTAssertFalse(app.buttons["send feedback"].isEnabled, "sends nothing at all")
    field.tap()
    field.enter("The lists could use folders")

    let black = app.buttons["black out"]
    XCTAssert(black.waitForExistence(timeout: 10), "the picture isn't there")
    black.tap()
    let picture = app.any("feedback picture")
    XCTAssert(picture.waitForExistence(timeout: 10))
    // Until the sheet stands still.
    Thread.sleep(forTimeInterval: 1)
    picture.coordinate(withNormalizedOffset: CGVector(dx: 0.2, dy: 0.2)).press(
      forDuration: 0.1,
      thenDragTo: picture.coordinate(withNormalizedOffset: CGVector(dx: 0.8, dy: 0.5)))
    XCTAssert(app.buttons["Undo"].isEnabled, "nothing was blacked out")
    app.buttons["blacked out"].tap()
    XCTAssert(picture.waitForNonExistence(timeout: 10), "the black-out never closed")

    let send = app.buttons["send feedback"]
    if !send.isHittable { app.swipeUp() }
    send.tap()
    XCTAssert(
      app.any("feedback sent").waitForExistence(timeout: 10), "nothing says that it's kept")

    let thread = app.buttons["feedback thread"].firstMatch
    XCTAssert(thread.waitForExistence(timeout: 10), "it isn't among mine")
    XCTAssert(thread.label.contains("The lists could use folders"), thread.label)
    XCTAssert(thread.label.contains("Waiting to send"), thread.label)
    XCTAssert(app.any("feedback sent").waitForNonExistence(timeout: 10))
    thread.tap()
    XCTAssert(app.field("feedback answer").waitForExistence(timeout: 10), "its thread won't open")
    XCTAssert(
      app.descendants(matching: .any).matching(
        NSPredicate(format: "label CONTAINS 'Screenshot'")).firstMatch.exists,
      "the picture isn't with it")
  }
}
