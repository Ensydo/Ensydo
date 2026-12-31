import XCTest

nonisolated extension TourTests {
  /// Pulled down past its top, a page opens Search: not before the field is all the way down, nor by
  /// a finger that only scrolled back up. And a page that opens shows it by itself.
  // @feature:search.open-shortcut
  // @feature:search.pull-hint
  @MainActor func testPullToSearch() {
    let app = XCUIApplication()
    app.launchArguments = ["-demo", "YES", "-tab", "today", "-pullhint", "YES"]
    func hint() -> XCTDarwinNotificationExpectation {
      XCTDarwinNotificationExpectation(notificationName: "com.ensydo.ios.pull-hint")
    }
    let first = hint()
    app.start()
    XCTAssert(app.staticTexts["page title"].firstMatch.waitForExistence(timeout: 20), "no page")
    XCTAssertEqual(XCTWaiter.wait(for: [first], timeout: 20), .completed, "Today shows no hint")
    Thread.sleep(forTimeInterval: 2)
    let second = hint()
    app.tabBars.buttons["Upcoming"].tap()
    XCTAssertEqual(XCTWaiter.wait(for: [second], timeout: 20), .completed, "Upcoming shows none")
    Thread.sleep(forTimeInterval: 2)
    app.tabBars.buttons["Today"].tap()
    Thread.sleep(forTimeInterval: 1)

    let field = app.searchFields.firstMatch
    func drag(_ from: CGFloat, _ way: CGFloat) {
      let start = app.coordinate(withNormalizedOffset: CGVector(dx: 0.96, dy: from))
      start.press(
        forDuration: 0.05, thenDragTo: start.withOffset(CGVector(dx: 0, dy: way)),
        withVelocity: 300, thenHoldForDuration: 0.5)
      Thread.sleep(forTimeInterval: 1)
    }
    drag(0.3, 60)
    XCTAssertFalse(field.exists, "a short pull opened it")
    // From further down, up to the top and well past it.
    drag(0.7, -160)
    drag(0.25, 480)
    XCTAssertFalse(field.exists, "a finger that scrolled up to the top opened it")
    /// With nothing typed, the field's end is the page's.
    func leave(_ how: String, to tab: String = "Today") {
      Thread.sleep(forTimeInterval: 1)
      // iOS' own button beside the field, whose name changes with its version.
      app.coordinate(withNormalizedOffset: .zero)
        .withOffset(CGVector(dx: app.frame.width * 0.905, dy: field.frame.midY)).tap()
      XCTAssert(field.waitForNonExistence(timeout: 10), "still in Search, opened by \(how)")
      XCTAssert(app.tabBars.buttons[tab].isSelected, "not back on \(tab)")
    }
    drag(0.3, 400)
    XCTAssert(field.waitForExistence(timeout: 10), "the pull didn't open Search")
    leave("a pull")
    app.buttons["search"].firstMatch.tap()
    XCTAssert(field.waitForExistence(timeout: 10), "its button didn't open Search")
    leave("its button")
    // Only Search goes, not the page below it.
    app.tabBars.buttons["Browse"].tap()
    let list = app.any("list Groceries").firstMatch
    XCTAssert(list.waitForExistence(timeout: 10), "no list in Browse")
    for _ in 0..<4 where !list.isHittable { app.swipeUp(velocity: .slow) }
    list.tap()
    let task = app.any("open Oat milk")
    XCTAssert(task.waitForExistence(timeout: 10), "the list didn't open")
    app.buttons["search"].firstMatch.tap()
    XCTAssert(field.waitForExistence(timeout: 10), "its button didn't open Search on the list")
    leave("the list's button", to: "Browse")
    XCTAssert(task.waitForExistence(timeout: 5), "the list went with Search")
  }

  /// The control in Control Center, chosen in iOS' own gallery: it opens the app with a new task.
  // @feature:capture.quick-settings-tile
  @MainActor func testNewTaskControl() {
    let home = XCUIApplication(bundleIdentifier: "com.apple.springboard")
    let app = XCUIApplication()
    func see(_ e: XCUIElement, _ what: String) {
      if e.waitForExistence(timeout: 20) { return }
      print(home.debugDescription)
      XCTFail("not there: \(what)")
    }
    func openControls() {
      let corner = home.coordinate(withNormalizedOffset: CGVector(dx: 0.92, dy: 0.005))
      corner.press(
        forDuration: 0.05,
        thenDragTo: home.coordinate(withNormalizedOffset: CGVector(dx: 0.92, dy: 0.6)))
      Thread.sleep(forTimeInterval: 2)
    }
    app.launchArguments = ["-demo", "YES"]
    app.start()
    XCUIDevice.shared.press(.home)
    Thread.sleep(forTimeInterval: 2)
    openControls()
    // An empty place, held.
    home.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.93)).press(forDuration: 2)
    let more = home.buttons["Add a Control"].firstMatch
    see(more, "Control Center being edited")
    more.tap()
    let search = home.searchFields.firstMatch
    see(search, "the controls' gallery")
    search.tap()
    search.typeText("Ensydo")
    let ours = home.descendants(matching: .any).matching(
      NSPredicate(format: "label BEGINSWITH 'New task'")).firstMatch
    see(ours, "Ensydo's control in the gallery")
    Thread.sleep(forTimeInterval: 1)
    ours.tap()
    Thread.sleep(forTimeInterval: 2)
    // Closed while it was edited, opened again, then used.
    XCUIDevice.shared.press(.home)
    Thread.sleep(forTimeInterval: 2)
    openControls()
    see(ours, "the control in Control Center")
    ours.tap()
    see(app.descendants(matching: .any)["new task"].firstMatch, "the new task's sheet")
    Thread.sleep(forTimeInterval: 1)
  }
}
