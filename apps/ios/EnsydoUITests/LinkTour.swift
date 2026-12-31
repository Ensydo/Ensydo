import XCTest

/// Links that open the app. A real one needs associated domains, which a simulator build hasn't: the
/// app is started with it, and takes it from there as from iOS.
nonisolated extension TourTests {
  // @feature:views.url-links
  // @feature:comments.links
  @MainActor func testLinks() {
    let app = XCUIApplication()
    func open(_ link: String, in seconds: Int = 0) {
      app.terminate()
      app.launchArguments = ["-demo", "YES", "-tab", "today", "-link", link, "-linkin", "\(seconds)"]
      app.start()
    }
    // The card comes over its list, at the comment.
    open("comment")
    let comment = app.descendants(matching: .any)["comment We meet at the north gate"].firstMatch
    XCTAssert(comment.waitForExistence(timeout: 30), "no card")
    let seen = NSPredicate { _, _ in
      MainActor.assumeIsolated { app.frame.contains(comment.frame) && comment.isHittable }
    }
    wait(for: [XCTNSPredicateExpectation(predicate: seen, object: nil)], timeout: 10)
    Thread.sleep(forTimeInterval: 3)

    // A comment's own link can be copied.
    let ticket = app.descendants(matching: .any)["comment Tickets: https://example.com/lake"].firstMatch
    ticket.buttons["comment menu"].tap()
    XCTAssert(app.buttons["Copy link in this comment"].waitForExistence(timeout: 5), "its link can't be copied")

    open("/upcoming")
    XCTAssert(
      app.buttons["Upcoming"].firstMatch.wait(for: \.isSelected, toEqual: true, timeout: 30), "not on Upcoming")

    // One that comes while something is half written waits until that's done.
    open("/upcoming", in: 20)
    app.buttons["add"].firstMatch.tap()
    let field = app.field("new task")
    XCTAssert(field.waitForExistence(timeout: 15), "no new task")
    field.enter("Mend the fence")
    Thread.sleep(forTimeInterval: 25)
    XCTAssert(field.exists, "the link closed what was being written")
    app.buttons["add it"].tap()
    XCTAssert(field.waitForNonExistence(timeout: 15), "the new task didn't close")
    XCTAssert(
      app.buttons["Upcoming"].firstMatch.wait(for: \.isSelected, toEqual: true, timeout: 30),
      "the link was forgotten")

    open("/settings/tags")
    let title = app.staticTexts.matching(NSPredicate(format: "identifier == 'page title' AND label == 'Tags'"))
    XCTAssert(title.firstMatch.waitForExistence(timeout: 30), "not in Settings' tags")

    open("/t/00000000")
    let gone = NSPredicate(format: "label CONTAINS %@", "isn’t shared with you")
    XCTAssert(
      app.descendants(matching: .any).matching(gone).firstMatch.waitForExistence(timeout: 30),
      "a link to nothing says nothing")
  }
}
