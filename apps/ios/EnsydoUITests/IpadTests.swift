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
