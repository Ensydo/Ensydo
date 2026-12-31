import XCTest

/// Links that open the app. A real one needs associated domains, which a simulator build hasn't: the
/// app is started with it, and takes it from there as from iOS.
nonisolated extension TourTests {
  // @feature:views.url-links
  // @feature:comments.links
  @MainActor func testLinks() {
    let app = XCUIApplication()
    app.launchArguments = ["-demo", "YES", "-tab", "today", "-link", "comment,/upcoming,/t/00000000,/settings/tags"]
    app.start()
    /// The next of them comes, with the app open.
    func next() {
      CFNotificationCenterPostNotification(
        CFNotificationCenterGetDarwinNotifyCenter(), CFNotificationName("com.ensydo.ios.next-link" as CFString),
        nil, nil, true)
    }
    // The card comes over its list, at the comment.
    let comment = app.descendants(matching: .any)["comment We meet at the north gate"].firstMatch
    XCTAssert(comment.waitForExistence(timeout: 30), "no card")
    let seen = NSPredicate { _, _ in
      MainActor.assumeIsolated { app.frame.contains(comment.frame) && comment.isHittable }
    }
    wait(for: [XCTNSPredicateExpectation(predicate: seen, object: nil)], timeout: 10)
    Thread.sleep(forTimeInterval: 1)

    // A comment's own link can be copied.
    let ticket = app.descendants(matching: .any)["comment Tickets: https://example.com/lake"].firstMatch
    ticket.buttons["comment menu"].tap()
    let copy = app.buttons["Copy link in this comment"]
    XCTAssert(copy.waitForExistence(timeout: 5), "its link can't be copied")
    copy.tap()
    XCTAssert(copy.waitForNonExistence(timeout: 5), "the menu stayed")
    app.buttons["close card"].tap()
    XCTAssert(comment.waitForNonExistence(timeout: 10), "the card didn't close")

    // One that comes while something is half written waits until that's done.
    app.buttons["add"].firstMatch.tap()
    let field = app.field("new task")
    XCTAssert(field.waitForExistence(timeout: 15), "no new task")
    field.enter("Mend the fence")
    next()
    Thread.sleep(forTimeInterval: 4)
    XCTAssert(field.exists, "the link closed what was being written")
    app.buttons["add it"].tap()
    XCTAssert(field.waitForNonExistence(timeout: 15), "the new task didn't close")
    XCTAssert(
      app.buttons["Upcoming"].firstMatch.wait(for: \.isSelected, toEqual: true, timeout: 30),
      "the link was forgotten")

    next()
    let gone = NSPredicate(format: "label CONTAINS %@", "isn’t shared with you")
    XCTAssert(
      app.descendants(matching: .any).matching(gone).firstMatch.waitForExistence(timeout: 30),
      "a link to nothing says nothing")

    next()
    let title = app.staticTexts.matching(NSPredicate(format: "identifier == 'page title' AND label == 'Tags'"))
    XCTAssert(title.firstMatch.waitForExistence(timeout: 30), "not in Settings' tags")
  }
}
