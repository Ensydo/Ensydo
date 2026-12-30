import XCTest

extension XCUIApplication {
  /// Launches; with the demo, waits until its tasks are all there. They come in one after another,
  /// on a busy Mac for a quarter of a minute: a test looked for one that wasn't there yet.
  @MainActor func start() {
    let filled = XCTDarwinNotificationExpectation(notificationName: "com.ensydo.ios.demo-filled")
    launch()
    guard launchArguments.contains("-demo") else { return }
    let end = XCTWaiter().wait(for: [filled], timeout: 60)
    XCTAssert(end == .completed, "the demo's tasks aren't all there")
  }

  /// One of a page's views, in iOS' switcher.
  @MainActor func segment(_ name: String) -> XCUIElement {
    segmentedControls.buttons[name].firstMatch
  }

  /// The way back in the bar, at its left. A page under a sheet has a bar too.
  @MainActor var back: XCUIElement? {
    navigationBars.buttons.allElementsBoundByIndex.first {
      $0.exists && $0.isHittable && $0.frame.minX < 40
    }
  }

  @MainActor func goBack() {
    for _ in 0..<30 {
      if let back { return back.tap() }
      Thread.sleep(forTimeInterval: 0.5)
    }
    XCTFail("no way back")
  }
}

nonisolated extension TourTests {
  /// A page's name goes along with the finger into the bar, past its buttons, and out again.
  @MainActor func testTitleMoves() throws {
    let app = XCUIApplication()
    // The density is said, as another test may have left its own.
    app.launchArguments = [
      "-demo", "YES", "-long", "YES", "-list", "Moving to the new flat", "-density", "normal",
    ]
    app.start()
    let title = app.staticTexts["page title"].firstMatch
    XCTAssert(title.waitForExistence(timeout: 20), "no name")
    Thread.sleep(forTimeInterval: 1.5)
    let back = try XCTUnwrap(app.back, "no way back").frame
    let menu = app.buttons["list menu"].frame
    let begin = title.frame
    XCTAssertGreaterThan(begin.minY, back.maxY - 4, "it begins beside the button")

    /// Slowly, without a swing at the end.
    func drag(_ way: CGFloat) {
      let from = app.coordinate(withNormalizedOffset: CGVector(dx: 0.6, dy: 0.6))
      from.press(
        forDuration: 0.05, thenDragTo: from.withOffset(CGVector(dx: 0, dy: way)),
        withVelocity: 40, thenHoldForDuration: 0.4)
      Thread.sleep(forTimeInterval: 0.4)
      XCTAssertFalse(title.frame.intersects(back), "the name is on the back button")
      XCTAssertFalse(title.frame.intersects(menu), "the name is on the menu")
    }
    drag(-36)
    let between = title.frame
    XCTAssertLessThan(between.minY, begin.minY - 8, "it didn't go along")
    XCTAssertLessThan(between.height, begin.height, "it's as large as before")
    drag(-120)
    let end = title.frame
    XCTAssertEqual(end.midY, back.midY, accuracy: 3, "it isn't in line with the buttons")
    XCTAssertGreaterThan(end.minX, back.maxX, "it isn't beside the way back")
    XCTAssertLessThan(end.minX, back.maxX + 48, "it isn't left aligned")
    drag(-200)
    XCTAssertEqual(title.frame, end, "it went on")
    drag(200)
    drag(180)
    XCTAssertEqual(title.frame.minY, begin.minY, accuracy: 1, "it isn't back")
    // Pulled down past the top.
    let from = app.coordinate(withNormalizedOffset: CGVector(dx: 0.6, dy: 0.5))
    from.press(
      forDuration: 0.05, thenDragTo: from.withOffset(CGVector(dx: 0, dy: 160)),
      withVelocity: 120, thenHoldForDuration: 0.5)
    Thread.sleep(forTimeInterval: 1)
    XCTAssertEqual(title.frame.minY, begin.minY, accuracy: 1, "it isn't back from the pull")

    app.goBack()
    let search = app.buttons["search"].firstMatch
    XCTAssert(search.waitForExistence(timeout: 10), "Browse")
    Thread.sleep(forTimeInterval: 1)
    app.swipeUp(velocity: .slow)
    Thread.sleep(forTimeInterval: 0.8)
    app.swipeDown(velocity: .slow)
    Thread.sleep(forTimeInterval: 1)

    // In dark, for the video.
    app.launchArguments += ["-theme", "dark"]
    app.start()
    XCTAssert(title.waitForExistence(timeout: 20), "no name in dark")
    Thread.sleep(forTimeInterval: 1.5)
    drag(-160)
    Thread.sleep(forTimeInterval: 1)
    drag(180)
  }

  /// Upcoming's views and its week stay below the bar while its list goes on.
  @MainActor func testUpcomingStays() {
    let app = XCUIApplication()
    app.launchArguments = ["-demo", "YES", "-tab", "upcoming", "-density", "normal"]
    app.start()
    let views = app.segment("3 days")
    XCTAssert(views.waitForExistence(timeout: 20), "the views")
    Thread.sleep(forTimeInterval: 1.5)
    let title = app.staticTexts["page title"].firstMatch
    let begin = views.frame
    app.swipeUp(velocity: .slow)
    Thread.sleep(forTimeInterval: 1)
    XCTAssert(views.isHittable, "the views went away")
    XCTAssertLessThan(views.frame.minY, begin.minY, "they didn't come up to the bar")
    XCTAssertLessThan(title.frame.maxY, views.frame.minY, "the name is on them")
    app.swipeUp(velocity: .slow)
    Thread.sleep(forTimeInterval: 1)
    app.buttons["Go to today"].tap()
    Thread.sleep(forTimeInterval: 1.5)
    XCTAssertEqual(views.frame.minY, begin.minY, accuracy: 1, "it isn't back at the top")
  }
}

extension XCUIElement {
  /// Taps it once it lies still. A tap goes where the element was when it was looked up: one still
  /// sliding in has moved on by then, and what's behind it got the tap.
  @MainActor func tapAtRest() {
    var last = frame
    for _ in 0..<50 {
      Thread.sleep(forTimeInterval: 0.2)
      let now = frame
      if now == last { return tap() }
      last = now
    }
    XCTFail("\(self) doesn't come to rest")
  }
}
