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

  /// "Done", with Undo: swiped away by its button it's only gone, and a tap on it still undoes.
  // @feature:updates.card-swipe-away
  // @feature:tasks.undo
  @MainActor func testSwipedUndo() {
    let app = XCUIApplication()
    app.launchArguments = ["-demo", "YES", "-toast", "60", "-tab", "today"]
    app.start()
    let check = app.buttons["check Water the plants"].firstMatch
    let undo = app.buttons["undo"].firstMatch
    XCTAssert(check.waitForExistence(timeout: 30), "no task")
    check.tap()
    XCTAssert(undo.waitForExistence(timeout: 10), "no Undo")
    XCTAssert(check.waitForNonExistence(timeout: 10), "the ticked task stays")
    undo.tapAtRest()
    XCTAssert(check.waitForExistence(timeout: 10), "a tap doesn't undo it")
    XCTAssert(undo.waitForNonExistence(timeout: 10), "it's undone and still offered")
    XCTAssert(check.label.hasPrefix("Complete"), "it's undone and still ticked")

    check.tapAtRest()
    XCTAssert(undo.waitForExistence(timeout: 10), "no Undo")
    XCTAssert(check.waitForNonExistence(timeout: 10), "the ticked task stays")
    Thread.sleep(forTimeInterval: 1)
    let start = undo.coordinate(withNormalizedOffset: .init(dx: 0.5, dy: 0.5))
    start.press(forDuration: 0.05, thenDragTo: start.withOffset(.init(dx: -160, dy: 0)))
    XCTAssert(undo.waitForNonExistence(timeout: 5), "it can't be swiped away by its button")
    XCTAssertFalse(check.waitForExistence(timeout: 3), "the swipe undid it")
  }

  /// Whether a crash is asked about can be changed without an account too.
  // @feature:settings.privacy-security
  // @feature:feedback.crash-report
  @MainActor func testCrashReportSwitches() {
    let app = XCUIApplication()
    app.launchArguments = ["-demo", "YES", "-settings", "privacy"]
    app.start()
    let asks = app.switches["ask reports"]
    let line = app.staticTexts.matching(
      NSPredicate(format: "label CONTAINS %@", "Ensydo asks before sending a report")
    ).firstMatch
    XCTAssert(line.waitForExistence(timeout: 30), "it isn't said that a report is asked about")
    XCTAssert(asks.waitForExistence(timeout: 5), "no switch without an account")
    XCTAssertEqual(asks.value as? String, "1")
    asks.switches.firstMatch.tap()
    XCTAssert(line.waitForNonExistence(timeout: 10), "it still says it asks")
    XCTAssertEqual(asks.value as? String, "0")
  }

  /// A change from another device: a tap opens its line into the card, and either can be swiped away.
  // @feature:updates.own-devices
  // @feature:updates.card-swipe-away
  @MainActor func testOwnNews() {
    let app = XCUIApplication()
    app.launchArguments = ["-demo", "YES", "-ownnews", "YES", "-toast", "60", "-tab", "today"]
    app.start()
    let line = app.buttons["own news"]
    let card = app.buttons["news"]
    func swipeAway(_ element: XCUIElement) {
      let start = element.coordinate(withNormalizedOffset: .init(dx: 0.4, dy: 0.5))
      start.press(forDuration: 0.05, thenDragTo: start.withOffset(.init(dx: 160, dy: 0)))
    }
    XCTAssert(line.waitForExistence(timeout: 30), "the news isn't said")
    line.tap()
    XCTAssert(card.waitForExistence(timeout: 5), "a tap doesn't open the line")
    XCTAssertFalse(line.exists, "the line stays beside its card")
    swipeAway(card)
    XCTAssert(card.waitForNonExistence(timeout: 5), "the card can't be swiped away")
    XCTAssertFalse(app.buttons["close card"].waitForExistence(timeout: 2), "a swipe opened its task")

    app.terminate()
    app.start()
    XCTAssert(line.waitForExistence(timeout: 30), "the news isn't said")
    swipeAway(line)
    XCTAssert(line.waitForNonExistence(timeout: 5), "the line can't be swiped away")
    XCTAssertFalse(card.exists, "a swipe opened it")

    // The card's X only closes it.
    app.terminate()
    app.start()
    XCTAssert(line.waitForExistence(timeout: 30), "the news isn't said")
    line.tap()
    XCTAssert(card.waitForExistence(timeout: 5), "a tap doesn't open the line")
    app.buttons["close news"].tap()
    XCTAssert(card.waitForNonExistence(timeout: 5), "the X doesn't close the card")
    XCTAssertFalse(app.buttons["close card"].waitForExistence(timeout: 2), "the X opened its task")

    // A tap on the card does open its task.
    app.terminate()
    app.start()
    XCTAssert(line.waitForExistence(timeout: 30), "the news isn't said")
    line.tap()
    XCTAssert(card.waitForExistence(timeout: 5), "a tap doesn't open the line")
    card.tap()
    XCTAssert(
      app.buttons["close card"].waitForExistence(timeout: 5), "a tap doesn't open the task")
  }
}
