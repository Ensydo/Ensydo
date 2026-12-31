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

  // TRIAL, never to land: the card's "Got it", over and over.
  @MainActor func testGuidePressed() {
    let app = XCUIApplication()
    app.launchArguments = [
      "-fresh", "YES", "-local", "YES", "-guide", "YES", "-tab", "inbox", "-guidelog", "YES",
      "-touches", "YES",
    ]
    app.launch()
    let says = app.staticTexts["guide says"]
    func said(_ words: String, _ time: Double = 20) -> Bool {
      says.wait(for: \.label, toEqual: words, timeout: time)
    }
    func log() -> [String] {
      let text = (try? String(contentsOfFile: "/tmp/ensydo-guide.log", encoding: .utf8)) ?? ""
      return text.split(separator: "\n").map(String.init)
    }
    XCTAssert(said("Welcome! What’s on your mind? Write it down here."))
    app.buttons["add"].firstMatch.tap()
    app.field("new task").enter("Read a book")
    app.buttons["guide tomorrow"].tap()
    app.buttons["add it"].tap()
    app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.12)).tap()
    var lost = 0, took = 0
    for round in 0..<40 {
      guard said("Tap your task to open it.") else {
        print(" | GUIDE round \(round): no first bubble, \(says.exists ? says.label : "nothing")")
        break
      }
      app.any("open Read a book").tap()
      guard said("Change its date, time, repeat or reminder here.") else {
        print(" | GUIDE round \(round): no bubble on the card")
        break
      }
      Thread.sleep(forTimeInterval: [0, 0.3, 1, 2][round % 4])
      let before = log().count
      app.buttons["guide ok"].tap()
      let went = said(
        "More is in here: move it to a list, set a deadline or priority, or delete it.", 6)
      if went { took += 1 } else { lost += 1 }
      let touch = Touch.all.last
      Touch.tell("guide round \(round) took \(went)", touch)
      let lines = log()
      let down = touch?.down ?? 0
      for line in lines.dropFirst(max(0, before - 12)).prefix(went ? 0 : 80) {
        let parts = line.split(separator: " ", maxSplits: 1)
        let at = (Double(parts[0]) ?? 0) - down
        print(" | LOG \(String(format: "%+.3f", at)) \(parts.last ?? "")")
      }
      app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.08)).tap()
    }
    print(" | GUIDE took \(took) lost \(lost)")
  }
}
