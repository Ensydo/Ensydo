import XCTest

/// A connected keyboard's keys. The simulator's own keyboard counts as none, so the app is told.
nonisolated extension TourTests {
  // @feature:keys.new-task
  // @feature:keys.title-fields
  // @feature:keys.complete-date-priority
  // @feature:keys.task-menu-keys
  // @feature:keys.search-palette
  // @feature:keys.global
  // @feature:keys.shortcuts-dialog
  // @feature:keys.calendar
  // @feature:keys.layout
  // @feature:keys.new-note-habit-section
  @MainActor func testKeys() {
    let app = XCUIApplication()
    app.launchArguments = ["-demo", "YES", "-tab", "today", "-keyboard", "YES", "-toast", "20"]
    app.start()
    func see(_ e: XCUIElement, _ what: String) {
      XCTAssert(e.waitForExistence(timeout: 15), "no \(what)")
    }
    func look(_ seconds: Double) { Thread.sleep(forTimeInterval: seconds) }
    see(app.buttons["check Water the plants"], "the demo's Today")
    look(1)

    // The overview, and Escape closes it.
    app.typeKey("/", modifierFlags: .shift)
    let overview = app.staticTexts["keys"]
    see(overview, "the keys' overview")
    look(1.5)
    escape()
    XCTAssert(overview.waitForNonExistence(timeout: 10), "Escape didn't close the overview")
    look(1)

    // T: a new task. Shift+Return writes the next one, Command+Return adds and closes.
    app.typeKey("t", modifierFlags: [])
    let field = app.field("new task")
    see(field, "a new task")
    app.typeText("Oil the gate")
    app.typeKey("\n", modifierFlags: .shift)
    let empty = NSPredicate { _, _ in
      MainActor.assumeIsolated { field.exists && !"\(field.value ?? "")".contains("gate") }
    }
    wait(for: [XCTNSPredicateExpectation(predicate: empty, object: nil)], timeout: 10)
    app.typeText("Rake the leaves")
    app.typeKey("\n", modifierFlags: .command)
    XCTAssert(field.waitForNonExistence(timeout: 15), "Command+Return didn't add and close")
    see(app.buttons["check Oil the gate"], "the first task")
    see(app.buttons["check Rake the leaves"], "the second task")
    look(1)

    // The open task's: its priority, where it goes, and done.
    app.any("open Rake the leaves").tap()
    see(app.buttons["when"], "the card")
    look(1)
    app.typeKey("1", modifierFlags: [])
    see(app.buttons["Low"].firstMatch, "the priority of 1")
    app.typeKey("m", modifierFlags: [])
    let place = app.buttons["Groceries"].firstMatch
    see(place, "where it can go")
    look(1)
    escape()
    XCTAssert(place.waitForNonExistence(timeout: 10), "Escape didn't close the lists")
    XCTAssert(app.buttons["when"].exists, "Escape closed the card too")
    look(1)

    // R: a comment, which Command+Return sends; the card stays.
    app.typeKey("r", modifierFlags: [])
    let comment = app.field("add comment")
    see(comment, "the comment field")
    look(1)
    app.typeText("Before the frost")
    app.typeKey("\n", modifierFlags: .command)
    see(app.any("comment Before the frost"), "the comment")
    XCTAssert(app.buttons["when"].exists, "Command+Return closed the card too")
    // Escape over a comment half changed: it's gone on with when the card is open again.
    app.any("comment Before the frost").buttons["comment menu"].tap()
    app.buttons["Edit comment"].tap()
    let words = app.field("edit comment")
    see(words, "the comment's words")
    look(1)
    app.typeText("s come")
    escape()
    XCTAssert(app.buttons["when"].waitForNonExistence(timeout: 10), "Escape didn't close the card")
    app.any("open Rake the leaves").tap()
    see(words, "the comment being changed")
    XCTAssertEqual(words.stringValue, "Before the frosts come")
    words.tap()
    look(1)
    app.typeKey("\n", modifierFlags: .command)
    see(app.any("comment Before the frosts come"), "the changed comment")
    look(1)

    // T with the card open: it goes, and a new task comes. An empty one is closed by Escape.
    escape()
    XCTAssert(app.buttons["when"].waitForNonExistence(timeout: 10), "Escape didn't close the card")
    app.any("open Rake the leaves").tap()
    see(app.buttons["when"], "the card")
    look(1)
    app.typeKey("t", modifierFlags: [])
    see(field, "a new task from the card")
    look(1)
    escape()
    XCTAssert(field.waitForNonExistence(timeout: 10), "Escape didn't close the new task")
    look(1)

    // H: a new routine. I: a new task in the Inbox.
    app.typeKey("h", modifierFlags: [])
    see(app.any("routine name"), "a new routine")
    look(1)
    escape()
    XCTAssert(app.any("routine name").waitForNonExistence(timeout: 10), "Escape didn't close it")
    look(1)
    app.typeKey("i", modifierFlags: [])
    see(field, "a new task for the Inbox")
    look(1)
    escape()
    XCTAssert(field.waitForNonExistence(timeout: 10), "Escape didn't close the new task")
    look(1)

    app.any("open Rake the leaves").tap()
    see(app.buttons["when"], "the card")
    look(1)
    app.typeKey("c", modifierFlags: [])
    XCTAssert(app.buttons["when"].waitForNonExistence(timeout: 10), "C didn't finish the task")
    XCTAssert(app.buttons["check Rake the leaves"].waitForNonExistence(timeout: 10), "still on Today")
    app.typeKey("z", modifierFlags: .command)
    see(app.buttons["check Rake the leaves"], "the task after Command+Z")
    look(1)

    // The calendar's views.
    app.tabBars.buttons["Upcoming"].tap()
    look(1.5)
    app.typeKey("3", modifierFlags: [])
    XCTAssert(app.segment("Month").wait(for: \.isSelected, toEqual: true, timeout: 10), "3 isn't the month")
    look(1)
    app.typeKey("a", modifierFlags: [])
    XCTAssert(app.segment("List").wait(for: \.isSelected, toEqual: true, timeout: 10), "A isn't the list")
    app.tabBars.buttons["Today"].tap()
    look(1.5)

    // F filters the page. A letter in the field is a letter.
    app.typeKey("f", modifierFlags: [])
    look(1)
    app.typeText("rake t")
    XCTAssertFalse(field.exists, "a letter typed into the filter opened a new task")

    // Search, from the field too.
    app.typeKey("k", modifierFlags: .command)
    see(app.searchFields.firstMatch, "Search")
    look(1)
  }

  // @feature:keys.layout
  // @feature:keys.new-note-habit-section
  @MainActor func testKeysOnAList() {
    let app = XCUIApplication()
    app.launchArguments = ["-demo", "YES", "-list", "Groceries", "-keyboard", "YES"]
    app.start()
    func see(_ e: XCUIElement, _ what: String) {
      XCTAssert(e.waitForExistence(timeout: 15), "no \(what)")
    }
    func look(_ seconds: Double) { Thread.sleep(forTimeInterval: seconds) }
    see(app.any("open Oat milk"), "the list")
    look(1)

    // B: as a board, L: as a list again.
    app.typeKey("b", modifierFlags: [])
    see(app.buttons["add column"], "the board")
    look(1)
    app.typeKey("l", modifierFlags: [])
    XCTAssert(app.buttons["add column"].waitForNonExistence(timeout: 10), "L isn't the list")
    look(1)

    // S: a new section.
    app.typeKey("s", modifierFlags: [])
    let name = app.alerts.textFields.firstMatch
    see(name, "the new section's name")
    app.alerts.buttons["Cancel"].tap()
    XCTAssert(name.waitForNonExistence(timeout: 10), "still asked")
    look(1)

    // While tasks are being selected, T adds none, in the Inbox neither.
    app.any("open Oat milk").swipeLeft()
    app.buttons["Select"].tap()
    see(app.staticTexts["selection count"], "the bar")
    look(1)
    app.typeKey("t", modifierFlags: [])
    look(2)
    XCTAssertFalse(app.field("new task").exists, "T added a task while selecting")
  }

  /// Escape on the connected keyboard. The simulator loses `typeKey(.escape)`, and `.return` too (as
  /// "\n" that one arrives), before the app hears of it. So it's sent as XCUIDevice sends its own
  /// buttons: usage 0x29 of the keyboard's page.
  @MainActor private func escape() {
    let (make, send) = (
      NSSelectorFromString("deviceEventWithPage:usage:duration:"), NSSelectorFromString("performDeviceEvent:error:")
    )
    typealias Make = @convention(c) (AnyObject, Selector, UInt32, UInt32, Double) -> AnyObject?
    typealias Send = @convention(c) (AnyObject, Selector, AnyObject, UnsafeMutablePointer<NSError?>?) -> Bool
    let device = XCUIDevice.shared
    guard let kind: AnyClass = NSClassFromString("XCDeviceEvent"), let maker = class_getClassMethod(kind, make),
      device.responds(to: send),
      let event = unsafeBitCast(method_getImplementation(maker), to: Make.self)(kind, make, 0x07, 0x29, 0.05)
    else { return XCTFail("XCTest can't press Escape this way any more") }
    var error: NSError?
    XCTAssert(
      unsafeBitCast(device.method(for: send), to: Send.self)(device, send, event, &error),
      "Escape wasn't sent: \(error?.localizedDescription ?? "")")
  }
}
