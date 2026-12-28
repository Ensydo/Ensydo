import XCTest

/// The guide for someone new, all of it on a task of their own.
nonisolated extension TourTests {
  // @feature:onboarding.guide
  @MainActor func testGuide() {
    let app = XCUIApplication()
    app.launchArguments = ["-fresh", "YES", "-local", "YES", "-guide", "YES", "-tab", "inbox"]
    app.launch()
    let says = app.staticTexts["guide says"]
    func said(_ words: String) {
      let there = says.wait(for: \.label, toEqual: words, timeout: 20)
      XCTAssert(there, "not said: \(words), but \(says.exists ? says.label : "nothing")")
      Thread.sleep(forTimeInterval: 1)
    }
    func ok() { app.buttons["guide ok"].tap() }

    said("Welcome! What’s on your mind? Write it down here.")
    app.buttons["add"].firstMatch.tap()
    said("Add a date too, if it has one.")
    app.field("new task").enter("Read a book")
    app.buttons["guide tomorrow"].tap()
    said(
      "It has a date, so it shows in Today on that day. Then save it with the button below on the right."
    )
    app.buttons["add it"].tap()
    // Quick add stays open for the next one.
    app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.12)).tap()
    said("Tap your task to open it.")
    app.any("open Read a book").tap()
    said("Change its date, time, repeat or reminder here.")
    ok()
    said("More is in here: move it to a list, set a deadline or priority, or delete it.")
    ok()
    app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.08)).tap()
    said("Done? Tick the box.")
    app.buttons["check Read a book"].tap()
    said("Want to keep up a routine, like reading every day? Try Routines.")
    ok()
    said("Your lists, a calendar and more are all in Browse. Tap it to have a look.")
    app.buttons["Browse"].firstMatch.tap()
    said("Or see your tasks on a calendar.")
    app.any("calendar").tap()
    XCTAssert(
      app.staticTexts["That’s the basics. Get started, in your Inbox, has the rest."]
        .waitForExistence(timeout: 10), "it doesn't end")
    XCTAssert(says.waitForNonExistence(timeout: 5), "a bubble stays")
  }
}
