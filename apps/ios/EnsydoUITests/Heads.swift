import XCTest

extension XCUIApplication {
  /// Launches; with the demo, waits until its tasks are all there. They come in one after another,
  /// on a busy Mac for a quarter of a minute: a test looked for one that wasn't there yet.
  @MainActor func start() {
    let filled = XCTDarwinNotificationExpectation(notificationName: "com.ensydo.ios.demo-filled")
    launchArguments += ["-touches", "YES"]
    launchUncopied()
    guard launchArguments.contains("-demo") else { return }
    let end = XCTWaiter().wait(for: [filled], timeout: 60)
    XCTAssert(end == .completed, "the demo's tasks aren't all there")
  }

  /// Launches, as from the Home Screen, without iOS copying each line of its log to xcodebuild too. Xcode
  /// asks for the copies, and the app's main thread writes them: seconds at a time on a busy Mac. Once it
  /// didn't answer the keyboard's process for 5 s, iOS took the keyboard away. The log itself stays whole.
  @MainActor func launchUncopied() {
    if ProcessInfo.processInfo.environment["COPIED"] != "on" { launchEnvironment["OS_ACTIVITY_DT_MODE"] = "NO" }
    launch()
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
    // Pulled down past the top, not so far that Search opens.
    let from = app.coordinate(withNormalizedOffset: CGVector(dx: 0.6, dy: 0.5))
    from.press(
      forDuration: 0.05, thenDragTo: from.withOffset(CGVector(dx: 0, dy: 110)),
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

  /// A row that has scrolled to where the page's name was, directly under the bar, opens as any
  /// other: the room the name has left there takes no taps.
  @MainActor func testRowUnderTheBar() {
    let app = XCUIApplication()
    app.launchArguments = ["-demo", "YES", "-tab", "lists", "-settings", "all"]
    app.start()
    let row = app.buttons["settings notifications"]
    XCTAssert(row.waitForExistence(timeout: 20), "Notifications")
    let titles = app.staticTexts.matching(identifier: "page title")
    let title = titles.matching(NSPredicate(format: "label == 'Settings'")).firstMatch
    XCTAssert(title.waitForExistence(timeout: 10), "the page's name")
    Thread.sleep(forTimeInterval: 1.5)
    let place = title.frame.midY
    // At the top nothing lies behind the name: a tap there does nothing.
    let before = title.frame
    app.coordinate(withNormalizedOffset: .zero)
      .withOffset(CGVector(dx: before.midX, dy: place)).tap()
    Thread.sleep(forTimeInterval: 1.5)
    XCTAssertEqual(title.frame, before, "a tap on the name did something")
    XCTAssert(row.isHittable, "a tap on the name opened something")
    // The list can be taken there too, as anywhere else on the page.
    let rest = row.frame.minY
    let name = app.coordinate(withNormalizedOffset: .zero)
      .withOffset(CGVector(dx: before.midX, dy: place))
    name.press(
      forDuration: 0.05, thenDragTo: name.withOffset(CGVector(dx: 0, dy: -60)), withVelocity: 60,
      thenHoldForDuration: 0.4)
    Thread.sleep(forTimeInterval: 1)
    XCTAssertLessThan(row.frame.minY, rest - 30, "a drag begun on the name didn't scroll")
    for _ in 0..<6 where abs(row.frame.midY - place) > 4 {
      // The first points of a drag don't move the list.
      let short = place - row.frame.midY
      let way = CGVector(dx: 0, dy: short + (short < 0 ? -10 : 10))
      let from = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.7))
      from.press(
        forDuration: 0.05, thenDragTo: from.withOffset(way), withVelocity: 60,
        thenHoldForDuration: 0.4)
      Thread.sleep(forTimeInterval: 0.4)
    }
    // A tap on a list that still moves only stops it.
    var last = CGRect.null
    for _ in 0..<20 where row.frame != last {
      last = row.frame
      Thread.sleep(forTimeInterval: 0.5)
    }
    XCTAssertEqual(row.frame, last, "the list doesn't come to rest")
    let bars = app.navigationBars.allElementsBoundByIndex.map(\.frame)
    print(" | under the bar: the row \(last), the name \(title.frame), the bars \(bars)")
    XCTAssertEqual(row.frame.midY, place, accuracy: 6, "it isn't where the name was")
    XCTAssertLessThan(title.frame.midY, place - 20, "the name isn't in the bar")
    // On the spot itself: `tap()` may look for a better one.
    row.coordinate(withNormalizedOffset: CGVector(dx: 0.3, dy: 0.5)).tap()
    let page = titles.matching(NSPredicate(format: "label == 'Notifications'")).firstMatch
    XCTAssert(page.waitForExistence(timeout: 15), "its page didn't open")
    app.goBack()
    XCTAssert(row.waitForExistence(timeout: 10), "the way back")
    Thread.sleep(forTimeInterval: 1)
    XCTAssertEqual(row.frame.midY, last.midY, accuracy: 1, "the page lost its place")
    // The head's own buttons take theirs.
    let search = app.buttons["settings search"]
    XCTAssert(search.waitForExistence(timeout: 10), "the search")
    search.tap()
    let field = app.textFields["settings search field"]
    XCTAssert(field.waitForExistence(timeout: 10), "the search didn't open")
    let close = app.buttons["settings search close"]
    XCTAssert(close.waitForExistence(timeout: 10), "its Cancel")
    close.tap()
    XCTAssert(field.waitForNonExistence(timeout: 10), "the search didn't close")
    app.buttons["Done"].firstMatch.tap()
    XCTAssert(title.waitForNonExistence(timeout: 10), "Done didn't close the settings")
  }

  /// A task's row opens its card where the page's name was and beside the plus, and the plus still
  /// takes its own taps.
  @MainActor func testRowsAtTheEdges() {
    let app = XCUIApplication()
    app.launchArguments = [
      "-demo", "YES", "-long", "YES", "-list", "Moving to the new flat", "-density", "normal",
    ]
    app.start()
    let plus = app.buttons["add"].firstMatch
    XCTAssert(plus.waitForExistence(timeout: 20), "the plus")
    let title = app.staticTexts["page title"].firstMatch
    XCTAssert(title.waitForExistence(timeout: 10), "the page's name")
    Thread.sleep(forTimeInterval: 2)
    let name = title.frame.midY
    let close = app.buttons["close card"]
    for (place, level) in [("beside the plus", plus.frame.midY), ("where the name was", name)] {
      guard let row = bringRow(to: level, in: app) else { return XCTFail("no row \(place)") }
      print(" | \(place): \(level), the row \(row)")
      app.coordinate(withNormalizedOffset: .zero)
        .withOffset(CGVector(dx: 150, dy: level)).tap()
      XCTAssert(close.waitForExistence(timeout: 15), "the card of the row \(place) didn't open")
      close.tap()
      XCTAssert(close.waitForNonExistence(timeout: 15), "the card stays")
      Thread.sleep(forTimeInterval: 1)
    }
    plus.tap()
    XCTAssert(app.keyboards.firstMatch.waitForExistence(timeout: 15), "the plus did nothing")
  }

  /// Scrolls until a task's row lies at a height of the screen, well inside it.
  @MainActor private func bringRow(to level: CGFloat, in app: XCUIApplication) -> CGRect? {
    let rows = app.descendants(matching: .any).matching(
      NSPredicate(format: "identifier BEGINSWITH 'open '"))
    func there() -> CGRect? {
      rows.allElementsBoundByIndex.map(\.frame)
        .first { $0.minY + 6 < level && level < $0.maxY - 6 }
    }
    for _ in 0..<8 where there() == nil {
      // The next one from below: pulled down, a page at its top only springs back.
      guard let next = rows.allElementsBoundByIndex.map(\.frame).filter({ $0.midY > level })
        .min(by: { $0.midY < $1.midY })
      else { return nil }
      let from = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.7))
      from.press(
        forDuration: 0.05,
        thenDragTo: from.withOffset(CGVector(dx: 0, dy: max(level - next.midY, -300) - 10)),
        withVelocity: 200, thenHoldForDuration: 0.4)
      Thread.sleep(forTimeInterval: 1.5)
    }
    return there()
  }

  /// Upcoming's views and its week stay below the bar while its list goes on.
  @MainActor func testUpcomingStays() {
    let app = XCUIApplication()
    // The long one: otherwise the list ends before a row gets behind the head.
    app.launchArguments = [
      "-demo", "YES", "-long", "YES", "-tab", "upcoming", "-density", "normal",
    ]
    app.start()
    let views = app.segment("3 days")
    XCTAssert(views.waitForExistence(timeout: 20), "the views")
    Thread.sleep(forTimeInterval: 1.5)
    let title = app.staticTexts["page title"].firstMatch
    let begin = views.frame
    app.swipeUpUnlessLate("Upcoming's first swipe", moving: title)
    XCTAssert(views.isHittable, "the views went away")
    XCTAssertLessThan(views.frame.minY, begin.minY, "they didn't come up to the bar")
    XCTAssertLessThan(title.frame.maxY, views.frame.minY, "the name is on them")
    app.swipeUp(velocity: .slow)
    Thread.sleep(forTimeInterval: 1)
    hiddenRowStays(at: views.frame.maxY + 3, in: app)
    app.buttons["Go to today"].tap()
    Thread.sleep(forTimeInterval: 1.5)
    XCTAssertEqual(views.frame.minY, begin.minY, accuracy: 1, "it isn't back at the top")
  }

  /// A row behind the part that stays, between the views and the week, can't be seen: a tap there
  /// doesn't open it. Nor is it among the app's elements, so another row says how far it went.
  @MainActor private func hiddenRowStays(at gap: CGFloat, in app: XCUIApplication) {
    func drag(_ way: CGFloat, from y: CGFloat) {
      let from = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: y))
      // The first points of a drag don't move the list.
      from.press(
        forDuration: 0.05,
        thenDragTo: from.withOffset(CGVector(dx: 0, dy: way + (way < 0 ? -10 : 10))),
        withVelocity: 200, thenHoldForDuration: 0.4)
      Thread.sleep(forTimeInterval: 1.5)
    }
    // The list may be at its end, where it goes no further up: back by more than the way below.
    drag(300, from: 0.4)
    let rows = app.descendants(matching: .any).matching(
      NSPredicate(format: "identifier BEGINSWITH 'open '")
    ).allElementsBoundByIndex.map { (id: $0.identifier, frame: $0.frame) }
      .filter { $0.frame.minY > gap + 60 }.sorted { $0.frame.minY < $1.frame.minY }
    guard rows.count > 2 else { return XCTFail("too few rows") }
    let first = rows[0].frame
    let other = rows[2]
    drag(gap - first.midY, from: 0.7)
    let went = app.descendants(matching: .any)[other.id].firstMatch.frame.minY - other.frame.minY
    let middle = first.midY + went
    print(" | behind the head: \(gap), the row's middle \(middle), its height \(first.height)")
    XCTAssertEqual(middle, gap, accuracy: first.height / 2 - 3, "no row behind the head")
    app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: 150, dy: gap)).tap()
    XCTAssertFalse(
      app.buttons["close card"].waitForExistence(timeout: 3), "a hidden row took the tap")
  }
}
