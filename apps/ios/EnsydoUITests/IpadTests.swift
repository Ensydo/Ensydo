import XCTest

/// The app on an iPad (scripts/ipad.sh runs these there, and only there).
nonisolated final class IpadTests: XCTestCase {
  override func setUp() { continueAfterFailure = false }

  @MainActor private func launch(_ arguments: [String]) -> XCUIApplication {
    let app = XCUIApplication()
    app.launchArguments = arguments
    app.start()
    return app
  }

  @MainActor private func see(_ e: XCUIElement, _ what: String, _ seconds: Double = 20) {
    XCTAssert(e.waitForExistence(timeout: seconds), "not there: \(what)")
  }

  @MainActor private func look(_ seconds: Double) { Thread.sleep(forTimeInterval: seconds) }

  @MainActor private func picture(_ name: String) throws {
    guard let out = ProcessInfo.processInfo.environment["PICTURES"] else { return }
    // The screen's, as the app's own is cut off when it lies on its side. Drawn again: the picture
    // itself lies upright and only says it's turned.
    let image = XCUIScreen.main.screenshot().image
    let upright = UIGraphicsImageRenderer(size: image.size).image { _ in image.draw(at: .zero) }
    try XCTUnwrap(upright.pngData()).write(to: URL(filePath: out).appending(path: name + ".png"))
  }

  /// Every main page, upright and on its side; some in dark too, by the app's own setting: the iPad
  /// turned dark later than its picture was taken.
  @MainActor func testPictures() throws {
    let pages: [(String, [String])] = [
      ("today", []), ("card", ["-card", "Order internet for the new flat"]),
      ("inbox", ["-tab", "inbox"]), ("upcoming", ["-tab", "upcoming"]),
      ("week", ["-tab", "upcoming", "-upcoming", "week"]),
      ("list", ["-list", "Moving to the new flat"]), ("browse", ["-tab", "lists"]),
      ("calendar", ["-tab", "calendar"]), ("routines", ["-routines", "YES", "-tab", "routines"]),
      ("settings", ["-tab", "lists", "-settings", "all"]), ("new-task", ["-add", "Paint the fence saturday"]),
    ]
    defer { XCUIDevice.shared.orientation = .portrait }
    for (side, way) in [("portrait", UIDeviceOrientation.portrait), ("landscape", .landscapeLeft)] {
      XCUIDevice.shared.orientation = way
      for (name, arguments) in pages {
        let dark = ["today", "card", "list", "browse", "settings"].contains(name)
        for theme in dark ? ["light", "dark"] : ["light"] {
          let app = launch(["-demo", "YES", "-theme", theme] + arguments)
          look(4)
          try picture("\(name)-\(side)-\(theme)")
          XCTAssertEqual(app.state, .runningForeground, "\(name) is gone")
        }
      }
    }
  }

  /// A task whose title has this in it, in whichever list is there.
  @MainActor private func row(_ app: XCUIApplication, with text: String) -> XCUIElement {
    app.descendants(matching: .any).matching(
      NSPredicate(format: "identifier BEGINSWITH 'open ' AND identifier CONTAINS %@", text)
    ).firstMatch
  }

  @MainActor private func holds(_ e: XCUIElement, _ text: String, _ what: String) {
    let there = expectation(for: NSPredicate(format: "value CONTAINS %@", text), evaluatedWith: e)
    XCTAssertEqual(
      XCTWaiter().wait(for: [there], timeout: 20), .completed, "\(what): \(e.stringValue ?? "nothing")")
  }

  @MainActor private func turn(_ way: UIDeviceOrientation) {
    XCUIDevice.shared.orientation = way
    look(2)
  }

  /// Browse, the list and the open task beside each other on its side; the list and the task upright.
  // @feature:tasks.open-details
  @MainActor func testColumns() throws {
    defer { XCUIDevice.shared.orientation = .portrait }
    turn(.landscapeLeft)
    let app = launch(["-demo", "YES", "-list", "Moving to the new flat"])
    let order = app.any("open Order internet for the new flat")
    let list = app.buttons["list Moving to the new flat"].firstMatch
    let card = app.any("task beside")
    see(order, "the list")
    see(list, "Browse beside it")
    XCTAssertLessThan(list.frame.maxX, order.frame.minX, "Browse isn't beside the list")
    XCTAssertFalse(app.tabBars.buttons["Browse"].isHittable, "the tabs are there too")
    order.tap()
    see(card, "its card")
    look(1)
    XCTAssert(order.isHittable, "the card covers the list")
    XCTAssertGreaterThanOrEqual(card.frame.minX, order.frame.maxX - 1, "the card is on the list")
    // The same page upright, without Browse.
    turn(.portrait)
    see(card, "the card, upright")
    XCTAssert(order.isHittable, "the list went away")
    XCTAssert(list.waitForNonExistence(timeout: 10), "Browse is still beside it")
    see(app.tabBars.buttons["Browse"], "the tabs")
    turn(.landscapeLeft)
    see(list, "Browse again")
    see(card, "the card, on its side again")
    // Another page is about something else.
    app.buttons["notes"].tap()
    XCTAssert(card.waitForNonExistence(timeout: 10), "the card stayed")
    XCTAssert(order.waitForNonExistence(timeout: 10), "the list stayed")

    // The card's own way out, which saves what's typed and leaves the list.
    list.tap()
    see(order, "the list again")
    order.tap()
    let title = card.descendants(matching: .any)["title"].firstMatch
    see(title, "its card again")
    look(1)
    title.tap()
    title.typeText("Zebra")
    holds(title, "Zebra", "typed")
    app.buttons["close beside"].tap()
    XCTAssert(card.waitForNonExistence(timeout: 10), "the card can't be closed")
    see(row(app, with: "Zebra"), "the list, with the title typed")

    // What's open is marked in Browse, a tile as well as a list.
    let tile = app.buttons["calendar"].firstMatch
    XCTAssertFalse(tile.isSelected, "the calendar is marked, but not open")
    tile.tap()
    XCTAssert(tile.wait(for: \.isSelected, toEqual: true, timeout: 10), "the calendar isn't marked")
    let routines = app.buttons["routines"].firstMatch
    routines.tap()
    XCTAssert(routines.wait(for: \.isSelected, toEqual: true, timeout: 10), "Routines isn't marked")
    XCTAssertFalse(tile.isSelected, "the calendar is still marked")
    // So is what Search opens on that page.
    app.buttons["search"].firstMatch.tap()
    let recent = app.buttons["recent Moving to the new flat"]
    see(recent, "the list opened last")
    recent.tap()
    see(row(app, with: "Zebra"), "the list, from Search")
    XCTAssert(list.wait(for: \.isSelected, toEqual: true, timeout: 10), "the list isn't marked")
    XCTAssertFalse(routines.isSelected, "Routines is still marked")
  }

  /// Someone new, with Browse beside the pages: the guide's last two steps point at its tiles.
  // @feature:onboarding.guide
  @MainActor func testGuideBeside() throws {
    defer { XCUIDevice.shared.orientation = .portrait }
    turn(.landscapeLeft)
    let app = launch(["-fresh", "YES", "-local", "YES", "-guide", "YES", "-tab", "inbox"])
    let says = app.staticTexts["guide says"]
    func said(_ words: String) {
      XCTAssert(
        says.wait(for: \.label, toEqual: words, timeout: 20),
        "not said: \(words), but \(says.exists ? says.label : "nothing")")
      look(1)
    }
    /// Right under or over the tile, not in the middle of the page.
    func at(_ tile: XCUIElement, _ what: String) {
      XCTAssertEqual(app.staticTexts.matching(identifier: "guide says").count, 1, "\(what): said twice")
      XCTAssertLessThan(says.frame.maxX, 310, "\(what): not in Browse")
      let gap = max(says.frame.minY - tile.frame.maxY, tile.frame.minY - says.frame.maxY)
      XCTAssert((0...80).contains(gap), "\(what): \(gap) from its tile")
    }

    said("Welcome! What’s on your mind? Write it down here.")
    app.buttons["add"].firstMatch.tap()
    said("Add a date too, if it has one.")
    app.field("new task").enter("Read a book")
    app.buttons["guide tomorrow"].tap()
    said(
      "It has a date, so it shows in Today on that day. Then save it with the button below on the right."
    )
    app.buttons["add it"].tap()
    // Beside the sheet, which stays open for the next one.
    app.coordinate(withNormalizedOffset: CGVector(dx: 0.05, dy: 0.12)).tap()
    said("Tap your task to open it.")
    app.any("open Read a book").tap()
    said("Change its date, time, repeat or reminder here.")
    app.buttons["guide ok"].tap()
    said("More is in here: move it to a list, set a deadline or priority, or delete it.")
    app.buttons["guide ok"].tap()
    app.buttons["close beside"].tap()
    said("Done? Tick the box.")
    app.buttons["check Read a book"].tap()
    said("Want to keep up a routine, like reading every day? Try Routines.")
    at(app.buttons["routines"].firstMatch, "Routines")
    try picture("guide-routines")
    app.buttons["guide ok"].tap()
    said("Or see your tasks on a calendar.")
    at(app.buttons["calendar"].firstMatch, "the calendar")
    app.buttons["calendar"].firstMatch.tap()
    XCTAssert(says.waitForNonExistence(timeout: 10), "a bubble stays")
  }

  /// A window by its bottom right corner, `x` and `y` further.
  @MainActor private func pull(_ window: XCUIElement, _ x: CGFloat, _ y: CGFloat) {
    let corner = window.coordinate(withNormalizedOffset: CGVector(dx: 1, dy: 1))
      .withOffset(CGVector(dx: -8, dy: -8))
    corner.press(
      forDuration: 0.3, thenDragTo: corner.withOffset(CGVector(dx: x, dy: y)), withVelocity: .slow,
      thenHoldForDuration: 0.5)
    look(3)
  }

  @MainActor private func widen(_ window: XCUIElement, to whole: CGRect) {
    let now = window.frame
    if now.width < whole.width - 1 || now.height < whole.height - 1 {
      pull(window, whole.width - now.width, whole.height - now.height)
    }
  }

  /// The window's own three buttons move the small title of the page under them, and of no other.
  /// With the whole screen there are none.
  @MainActor func testWindowsButtons() throws {
    defer { XCUIDevice.shared.orientation = .portrait }
    turn(.landscapeLeft)
    let app = launch(["-demo", "YES", "-long", "YES", "-list", "Moving to the new flat"])
    see(app.any("open Order internet for the new flat"), "the list")
    let window = app.windows.firstMatch
    /// Where the pages' titles begin, from the left, by the window's edge.
    @MainActor func titles(_ what: String) -> [CGFloat] {
      let edge = window.frame.minX
      let all = app.descendants(matching: .any).matching(identifier: "page title")
        .allElementsBoundByIndex.map(\.frame).filter { $0.width > 0 }.sorted { $0.minX < $1.minX }
      print(" | titles \(what): \(all), the window \(window.frame)")
      return all.map { $0.minX - edge }
    }
    @MainActor func scroll(at x: CGFloat, by y: CGFloat) {
      let from = window.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: 0.5))
        .withOffset(CGVector(dx: x, dy: 0))
      from.press(forDuration: 0.05, thenDragTo: from.withOffset(CGVector(dx: 0, dy: y)))
      look(2)
    }
    see(app.buttons["list Moving to the new flat"].firstMatch, "Browse beside it")
    let whole = window.frame
    addTeardownBlock { @MainActor in
      self.turn(.landscapeLeft)
      self.widen(window, to: whole)
      self.turn(.portrait)
    }
    scroll(at: 150, by: -300)
    try picture("buttons-none")
    let none = titles("the whole screen")
    XCTAssertEqual(none.count, 2)
    XCTAssertEqual(none[0], 16, accuracy: 2, "Browse's title makes room for nothing")

    pull(window, 0, -150)
    try picture("buttons-window")
    XCTAssertLessThan(window.frame.height, whole.height - 50, "the window is as high as before")
    XCTAssertGreaterThanOrEqual(window.frame.width, 1200, "no room for Browse")
    let some = titles("a window")
    XCTAssertEqual(some.count, 2, "a title is cut off")
    XCTAssertGreaterThan(some[0], 62, "Browse's title is under the window's buttons")
    XCTAssertEqual(some[1], none[1], accuracy: 8, "the list's title makes room for them too")

    widen(window, to: whole)
    try picture("buttons-again")
    _ = titles("the whole screen again")

    // A longer name has no room there, and isn't cut off: the picture shows it.
    pull(window, 0, -150)
    let german = launch([
      "-demo", "YES", "-long", "YES", "-list", "Moving to the new flat", "-AppleLanguages", "(de)",
    ])
    see(german.any("open Order internet for the new flat"), "the list, in German")
    look(2)
    scroll(at: 150, by: -300)
    try picture("buttons-german")
  }

  /// In a narrow window it's the iPhone's app: one column, the tabs, and a task's card over the
  /// list. The window is pulled smaller at its corner, as by hand.
  // @feature:tasks.open-details
  @MainActor func testNarrowWindow() throws {
    turn(.portrait)
    let app = launch(["-demo", "YES", "-long", "YES", "-list", "Moving to the new flat"])
    let order = app.any("open Order internet for the new flat")
    see(order, "the list")
    let window = app.windows.firstMatch
    let whole = window.frame
    // Also after a failure, for the tests that follow.
    addTeardownBlock { @MainActor in self.widen(window, to: whole) }
    pull(window, 400 - whole.width, -150)
    guard window.frame.width < 600 else {
      let home = XCUIApplication(bundleIdentifier: "com.apple.springboard")
      try picture("narrow-failed")
      return XCTFail("still \(window.frame), was \(whole)\n\(home.debugDescription)")
    }
    print(" | narrow: \(window.frame), was \(whole)")
    see(order, "the list, narrow")
    see(app.tabBars.buttons["Browse"], "the tabs")
    XCTAssertFalse(app.buttons["list Moving to the new flat"].exists, "Browse is beside it")
    try picture("narrow-list")
    print(" | narrow: the row \(order.frame), the bar \(app.tabBars.firstMatch.frame)")
    XCTAssertLessThanOrEqual(order.frame.width, window.frame.width, "the list is wider than the window")
    order.tap()
    look(2)
    try picture("narrow-tapped")
    let title = app.any("title")
    see(title, "its card")
    look(1)
    XCTAssertFalse(app.any("task beside").exists, "the card is a column")
    XCTAssertFalse(app.buttons["close beside"].exists, "the sheet has the column's way out")
    XCTAssertGreaterThan(title.frame.width, window.frame.width / 2, "the card isn't over the list")
    try picture("narrow-card")
    window.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.08)).tap()
    XCTAssert(title.waitForNonExistence(timeout: 10), "the card stays")
    window.swipeUp()
    look(1)
    try picture("narrow-scrolled")
    // The window's own buttons push the way back to the right, and the title with it.
    let bar = app.navigationBars.firstMatch
    let back = bar.buttons.allElementsBoundByIndex.min { $0.frame.minX < $1.frame.minX }
    let small = app.any("page title").frame
    print(" | narrow: the title \(small), the way back \(back?.frame ?? .zero), the bar \(bar.frame)")
    XCTAssertLessThan(small.height, 34, "the title isn't in the bar")
    XCTAssertGreaterThanOrEqual(small.minX, back?.frame.maxX ?? .infinity, "the title is under the way back")
    app.tabBars.buttons["Browse"].tap()
    see(app.buttons["calendar"].firstMatch, "Browse as a page")
    look(1)
    try picture("narrow-browse")

    // In dark, to look at: the window opens as narrow as it was.
    let dark = launch(["-demo", "YES", "-long", "YES", "-theme", "dark", "-list", "Moving to the new flat"])
    let again = dark.any("open Order internet for the new flat")
    see(again, "the list, in dark")
    print(" | narrow: in dark \(dark.windows.firstMatch.frame)")
    look(2)
    try picture("narrow-list-dark")
    again.tap()
    look(3)
    try picture("narrow-card-dark")
  }

  /// What's half typed beside the list stays as the iPad turns, and is saved when another task is
  /// tapped.
  // @feature:tasks.open-details
  @MainActor func testTypingBeside() throws {
    defer { XCUIDevice.shared.orientation = .portrait }
    turn(.portrait)
    let app = launch(["-demo", "YES", "-list", "Moving to the new flat"])
    let order = app.any("open Order internet for the new flat")
    let mail = app.any("open Forward the mail")
    see(order, "the list")
    order.tap()
    let title = app.any("task beside").descendants(matching: .any)["title"].firstMatch
    see(title, "its card")
    look(1)
    title.tap()
    title.typeText("Zebra")
    holds(title, "Zebra", "typed")
    turn(.landscapeLeft)
    holds(title, "Zebra", "the title, on its side")
    mail.tap()
    holds(title, "Forward the mail", "the other task")
    see(row(app, with: "Zebra"), "the title typed in the first one")

    let notes = app.field("notes")
    see(notes, "its notes")
    notes.tap()
    notes.typeText("Ask at the counter")
    turn(.portrait)
    holds(notes, "Ask at the counter", "the notes, upright")
    row(app, with: "Zebra").tap()
    holds(title, "Zebra", "the first task")
    let comment = app.field("add comment")
    see(comment, "the comment field")
    comment.tap()
    comment.typeText("They come on")
    turn(.landscapeLeft)
    holds(comment, "They come on", "the comment, on its side")
    mail.tap()
    see(app.any("Ask at the counter"), "the notes, kept")
    row(app, with: "Zebra").tap()
    holds(comment, "They come on", "the comment, kept")

    // So is one that's being changed.
    app.buttons["send comment"].tap()
    let sent = app.any("comment They come on")
    see(sent, "the comment, sent")
    sent.buttons["comment menu"].tap()
    see(app.buttons["Edit comment"], "its menu")
    app.buttons["Edit comment"].tap()
    let edited = app.field("edit comment")
    see(edited, "its text in a field")
    edited.tap()
    edited.typeText("Zulu")
    mail.tap()
    holds(title, "Forward the mail", "the other task again")
    row(app, with: "Zebra").tap()
    let changed = app.descendants(matching: .any).matching(
      NSPredicate(format: "identifier BEGINSWITH 'comment ' AND identifier CONTAINS 'Zulu'")
    ).firstMatch
    see(changed, "the changed comment, kept")

    // A page opened from the card stays open too.
    app.buttons["when"].firstMatch.tap()
    see(app.buttons["pick tomorrow"], "the When page")
    turn(.portrait)
    see(app.buttons["pick tomorrow"], "the When page, upright")
    app.buttons["pick tomorrow"].tap()
    try picture("typing-beside")
  }

  /// A notification is tapped while a drawing is open from the card beside the list: its task comes,
  /// and what was drawn is offered on its own.
  // @feature:attachments.drawing
  @MainActor func testDrawingBeside() throws {
    defer { XCUIDevice.shared.orientation = .portrait }
    turn(.landscapeLeft)
    let app = launch([
      "-demo", "YES", "-list", "Moving to the new flat", "-notified", "Collect the parcel",
    ])
    let order = app.any("open Order internet for the new flat")
    see(order, "the list")
    order.tap()
    let card = app.any("task beside")
    let title = card.descendants(matching: .any)["title"].firstMatch
    holds(title, "Order internet", "its card")
    look(1)
    // In the card's band, or behind its dots where that has no room.
    let clip = card.buttons["attach"].firstMatch
    if clip.exists {
      clip.tap()
    } else {
      card.buttons["more"].firstMatch.tap()
      let ways = app.buttons.matching(
        NSPredicate(format: "label == 'Attach a file' AND identifier != 'comment attach'")
      ).firstMatch
      see(ways, "Attach a file")
      ways.tap()
    }
    see(app.buttons["Drawing"], "Drawing")
    app.buttons["Drawing"].tap()
    let close = app.buttons["drawing close"]
    see(close, "the drawing")
    let page = app.webViews.firstMatch
    let pen = page.descendants(matching: .any)["Draw"].firstMatch
    see(pen, "the page's pen", 60)
    pen.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
    page.coordinate(withNormalizedOffset: CGVector(dx: 0.3, dy: 0.4)).press(
      forDuration: 0.05,
      thenDragTo: page.coordinate(withNormalizedOffset: CGVector(dx: 0.7, dy: 0.6)))
    XCTAssert(close.wait(for: \.label, toEqual: "Save and close", timeout: 8), "nothing is drawn")
    try picture("drawing-beside")

    XCTAssert(close.waitForNonExistence(timeout: 30), "the drawing stays over the other task")
    holds(title, "Collect the parcel", "the notification's task")
    XCTAssertFalse(card.buttons["Try again"].exists, "the drawing is offered on the other task")
    order.tap()
    holds(title, "Order internet", "the first task")
    let again = card.buttons["Try again"].firstMatch
    see(again, "what was drawn, offered")
    look(1)
    try picture("drawing-offered")
    again.tap()
    let file = card.descendants(matching: .any).matching(
      NSPredicate(format: "identifier BEGINSWITH 'file '")
    ).firstMatch
    see(file, "the drawing on its task")
  }

  /// Signed by somebody else for their own iPad: the keychain group it was built for is another
  /// team's, and there's no App Group (scripts/signed-again.entitlements). It starts, keeps its keys
  /// and its tasks, and says it can't take what other apps share.
  @MainActor func testSignedAgain() throws {
    var app = launch([])
    let start = app.buttons["get started"]
    see(start, "the start of a new app")
    start.tap()
    let add = app.buttons["add"].firstMatch
    see(add, "the pages", 60)
    add.tap()
    see(app.field("new task"), "quick add")
    app.field("new task").enter("Kept by its own keys")
    app.field("new task").typeText("\n")
    let kept = app.buttons["check Kept by its own keys"]
    see(kept, "the new task")
    app.terminate()
    app = launch([])
    see(kept, "the task after a restart", 60)
    XCTAssertFalse(start.exists, "it starts from nothing")
    try picture("signed-again-restarted")

    let page = try SharingPage(title: "How to stop a dripping tap", picture: SharingPage.leak())
    defer { page.stop() }
    XCUIDevice.shared.system.open(try page.start())
    let safari = XCUIApplication(bundleIdentifier: "com.apple.mobilesafari")
    // Rendered on the CPU here, Safari takes its time.
    if !safari.webViews.images["The leak"].waitForExistence(timeout: 90) {
      XCTFail("Safari's page isn't there\n\(safari.debugDescription)")
    }
    seeIn(safari, safari.buttons["ShareButton"].firstMatch, "Safari's Share")
    safari.buttons["ShareButton"].firstMatch.tap()
    // Once, on a slow machine, Safari opened nothing at all.
    if !safari.otherElements["ActivityListView"].waitForExistence(timeout: 30) {
      safari.buttons["ShareButton"].firstMatch.tap()
    }
    shareToEnsydo(safari)
    seeIn(
      safari, safari.descendants(matching: .any)["share refused"].firstMatch, "that it can't take it")
    try picture("signed-again-shared")
    app.activate()
    see(kept, "the app as before")
  }
}
