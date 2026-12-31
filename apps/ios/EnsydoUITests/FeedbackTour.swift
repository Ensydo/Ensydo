import Vision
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
    app.start()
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

  /// The one the app takes itself: grey, with a switch for the text, and the form's only after Done.
  // @feature:feedback.screenshot-take
  @MainActor func testFeedbackTakesAScreenshot() throws {
    /// What can be read in the picture as it's shown.
    func read(_ picture: XCUIElement) throws -> String {
      let request = VNRecognizeTextRequest()
      request.minimumTextHeight = 0.005
      let image = try XCTUnwrap(picture.screenshot().image.cgImage)
      try VNImageRequestHandler(cgImage: image).perform([request])
      return (request.results ?? []).compactMap { $0.topCandidates(1).first?.string }
        .joined(separator: "\n")
    }
    let app = XCUIApplication()
    // Over a list with its tasks.
    app.launchArguments = ["-demo", "YES", "-list", "Groceries", "-settings", "yourfeedback", "-feedback", "YES"]
    app.start()
    let take = app.buttons["take screenshot"]
    XCTAssert(take.waitForExistence(timeout: 20), "no form")
    take.tap()
    let picture = app.any("feedback picture")
    XCTAssert(picture.waitForExistence(timeout: 30), "nothing was taken")
    let text = app.switches["show own text"]
    XCTAssertEqual(text.value as? String, "0", "the text shows at first")
    Thread.sleep(forTimeInterval: 2)
    let grey = try read(picture)
    XCTAssert(grey.contains("Upcoming"), "the app's own text is gone: \(grey)")
    XCTAssertFalse(
      grey.localizedCaseInsensitiveContains("Groceries"), "a list's name can be read: \(grey)")
    XCTAssertFalse(grey.localizedCaseInsensitiveContains("Oat milk"), "a task can be read: \(grey)")
    text.switches.firstMatch.tap()
    let on = NSPredicate(format: "value == '1'")
    wait(for: [XCTNSPredicateExpectation(predicate: on, object: text)], timeout: 5)
    Thread.sleep(forTimeInterval: 2)
    let full = try read(picture)
    XCTAssert(
      full.localizedCaseInsensitiveContains("Groceries"), "the list's name doesn't show: \(full)")
    XCTAssert(full.localizedCaseInsensitiveContains("Oat milk"), "the tasks don't show: \(full)")
    text.switches.firstMatch.tap()
    app.buttons["Cancel"].firstMatch.tap()
    XCTAssert(take.waitForExistence(timeout: 10), "it's the form's without Done")

    take.tap()
    XCTAssert(picture.waitForExistence(timeout: 30), "nothing was taken again")
    Thread.sleep(forTimeInterval: 1)
    app.buttons["blacked out"].tap()
    XCTAssert(app.buttons["black out"].waitForExistence(timeout: 15), "it isn't in the form")
    XCTAssertFalse(take.exists)
    Thread.sleep(forTimeInterval: 1)
  }
}
