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
    app.launchArguments = ["-demo", "YES", "-tab", "today", "-keyboard", "YES"]
    app.start()
    func see(_ e: XCUIElement, _ what: String) {
      XCTAssert(e.waitForExistence(timeout: 15), "no \(what)")
    }
    func look(_ seconds: Double) { Thread.sleep(forTimeInterval: seconds) }
    see(app.buttons["check Water the plants"], "the demo's Today")
    look(1)

    // The overview, and Escape closes it.
    app.typeKey("?", modifierFlags: [])
    let overview = app.staticTexts["keys"]
    see(overview, "the keys' overview")
    look(1.5)
    app.typeKey(.escape, modifierFlags: [])
    XCTAssert(overview.waitForNonExistence(timeout: 10), "Escape didn't close the overview")
    look(1)

    // T: a new task. Shift+Return writes the next one, Command+Return adds and closes.
    app.typeKey("t", modifierFlags: [])
    let field = app.field("new task")
    see(field, "a new task")
    app.typeText("Oil the gate")
    app.typeKey(.return, modifierFlags: .shift)
    let empty = NSPredicate { _, _ in
      MainActor.assumeIsolated { field.exists && !"\(field.value ?? "")".contains("gate") }
    }
    wait(for: [XCTNSPredicateExpectation(predicate: empty, object: nil)], timeout: 10)
    app.typeText("Rake the leaves")
    app.typeKey(.return, modifierFlags: .command)
    XCTAssert(field.waitForNonExistence(timeout: 15), "Command+Return didn't add and close")
    see(app.buttons["check Oil the gate"], "the first task")
    see(app.buttons["check Rake the leaves"], "the second task")
    look(1)

    // The open task's: its priority, where it goes, and done.
    app.any("open Rake the leaves").tap()
    see(app.buttons["when"], "the card")
    look(1)
    app.typeKey("1", modifierFlags: [])
    look(1)
    app.typeKey("m", modifierFlags: [])
    let place = app.buttons["Groceries"].firstMatch
    see(place, "where it can go")
    look(1)
    app.typeKey(.escape, modifierFlags: [])
    XCTAssert(place.waitForNonExistence(timeout: 10), "Escape didn't close the lists")
    XCTAssert(app.buttons["when"].exists, "Escape closed the card too")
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
}
