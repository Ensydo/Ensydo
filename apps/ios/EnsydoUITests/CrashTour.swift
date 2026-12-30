import XCTest

/// After a crash: said once, and its report goes only after a yes.
nonisolated extension TourTests {
  // @feature:feedback.crash-report
  // @feature:updates.card-swipe-away
  @MainActor func testCrashReport() {
    let app = XCUIApplication()
    app.launchArguments = ["-demo", "YES", "-crash", "YES", "-tab", "today"]
    app.start()
    let offer = app.buttons["offer crash report"]
    XCTAssert(offer.waitForExistence(timeout: 30), "the crash isn't said")
    let tapped = offer.tapAtRest()
    let details = app.buttons["crash details"]
    XCTAssert(
      details.waitForExistence(timeout: 10),
      "no report is asked about: tapped \(tapped), its button \(offer.exists ? "\(offer.frame)" : "gone")")
    XCTAssert(offer.waitForNonExistence(timeout: 5), "its card stays")
    details.tap()
    let lines = app.staticTexts["crash lines"]
    XCTAssert(lines.waitForExistence(timeout: 5), "what's in it isn't shown")
    XCTAssert(lines.label.hasPrefix("at Ensydo +0x"), lines.label)
    // The demo has no server: it says so, and it can be tried again.
    app.buttons["send crash report"].tap()
    XCTAssert(app.staticTexts["problem"].waitForExistence(timeout: 10), "a failure isn't said")
    XCTAssert(app.buttons["send crash report"].exists, "it can't be tried again")
    app.buttons["Not now"].tap()
    XCTAssert(details.waitForNonExistence(timeout: 5), "the sheet stays")

    // Said again after a new start, it can be swiped away.
    app.terminate()
    app.start()
    XCTAssert(offer.waitForExistence(timeout: 30), "the crash isn't said")
    offer.swipeDown()
    XCTAssert(offer.waitForNonExistence(timeout: 5), "the card can't be swiped away")
  }
}
