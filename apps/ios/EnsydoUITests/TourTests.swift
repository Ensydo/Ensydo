import XCTest

/// The app driven as a user does, against the real core in the simulator. The video in Review is
/// the first test's (scripts/shots.sh), so it waits a moment where a person would look.
nonisolated final class TourTests: XCTestCase {
  override func setUp() { continueAfterFailure = false }

  @MainActor private func launch(_ arguments: String...) -> XCUIApplication {
    let app = XCUIApplication()
    app.launchArguments = arguments
    app.launch()
    return app
  }

  @MainActor private func look(_ seconds: Double = 1) { Thread.sleep(forTimeInterval: seconds) }

  @MainActor private func see(_ e: XCUIElement, _ what: String) {
    XCTAssert(e.waitForExistence(timeout: 15), "not there: \(what)")
  }

  // @feature:tasks.complete
  // @feature:tasks.undo
  // @feature:tasks.add
  // @feature:tasks.quick-add-parsing
  // @feature:tasks.open-details
  // @feature:tasks.due-date
  // @feature:views.today
  // @feature:views.upcoming
  @MainActor func testTour() {
    let app = launch("-demo", "YES")
    let plants = app.buttons["check Water the plants"]
    see(plants, "the demo's Today")
    look(2)

    // Ticked off, gone from the open ones, and back with Undo.
    plants.tap()
    see(app.buttons["undo"], "the toast")
    look(1.2)
    app.buttons["undo"].tap()
    look(1.2)

    // A task typed with its day and tag lands on Today.
    app.buttons["add"].firstMatch.tap()
    let field = app.field("new task")
    see(field, "quick add")
    field.enter("Water the tomatoes tonight #garden")
    look(1.2)
    app.buttons["add it"].tap()
    look(0.8)
    // It stays open for the next one; a tap on the page above closes it.
    app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.12)).tap()
    XCTAssert(field.waitForNonExistence(timeout: 15), "quick add still open")
    see(app.buttons["check Water the tomatoes"], "the new task on Today")
    look(1.5)

    // Its card: a new day, then closed.
    app.descendants(matching: .any)["open Water the tomatoes"].firstMatch.tap()
    see(app.buttons["when"], "the card")
    look(1.2)
    app.buttons["when"].tap()
    see(app.buttons["pick tomorrow"], "the When sheet")
    look(1.2)
    app.buttons["pick tomorrow"].tap()
    look(1)
    app.buttons["when-done"].tap()
    look(1)
    app.buttons["close card"].tap()
    look(0.8)

    // Moved to tomorrow, so it's on Upcoming.
    app.tabBars.buttons["Upcoming"].tap()
    see(app.buttons["check Water the tomatoes"], "the task on Upcoming")
    look(1.5)

    // The lists, and one of them.
    app.tabBars.buttons["Browse"].tap()
    look(1.2)
    app.buttons["list Moving to the new flat"].tap()
    see(app.buttons["check Label the boxes by room"], "the list's tasks")
    look(1.2)
    app.swipeUp()
    look(0.6)
    app.buttons["check Put up the shelves"].tap()
    look(1.8)
  }

  // @feature:onboarding.local-mode
  // @feature:tasks.instant-edits
  /// Without an account: Get started, a first task, and it's still there after a restart. The
  /// profile's key goes through the real Keychain.
  @MainActor func testLocalProfileSurvivesARestart() {
    var app = launch()
    let start = app.buttons["get started"]
    if start.waitForExistence(timeout: 10) { start.tap() }
    let title = "Kept \(Int.random(in: 1000...9999))"
    see(app.buttons["add"].firstMatch, "Today")
    app.buttons["add"].firstMatch.tap()
    see(app.field("new task"), "quick add")
    app.field("new task").enter(title)
    app.field("new task").typeText("\n")
    see(app.buttons["check \(title)"], "the new task")
    app.terminate()
    app = launch()
    see(app.buttons["check \(title)"], "the task after a restart")
  }

  // @feature:reminders.notifications
  // @feature:reminders.snooze
  /// A task's time comes with the app in the background: iOS shows it, and Done on it ticks the
  /// task off without opening the app.
  @MainActor func testReminder() {
    let app = launch("-fresh", "YES", "-reminders", "YES")
    see(app.buttons["get started"], "the welcome page")
    app.buttons["get started"].tap()
    see(app.buttons["add"].firstMatch, "Today")
    // The next full minute that leaves time to type, today's.
    var at = Date.now.addingTimeInterval(120)
    if !Calendar.current.isDateInToday(at) {
      look(130)
      at = .now.addingTimeInterval(120)
    }
    let c = Calendar.current.dateComponents([.hour, .minute], from: at)
    app.buttons["add"].firstMatch.tap()
    let field = app.field("new task")
    see(field, "quick add")
    field.enter(String(format: "Call Grandma %02d:%02d", c.hour!, c.minute!))
    app.buttons["add it"].tap()
    // iOS asks over the sheet, which stays open for the next task.
    let home = XCUIApplication(bundleIdentifier: "com.apple.springboard")
    see(home.buttons["Allow"], "iOS's question")
    look(1)
    home.buttons["Allow"].tap()
    look(1)
    XCUIDevice.shared.press(.home)

    let banner = home.descendants(matching: .any).matching(
      NSPredicate(format: "label CONTAINS 'Call Grandma'")
    ).firstMatch
    XCTAssert(banner.waitForExistence(timeout: 150), "no notification")
    banner.press(forDuration: 1.5)
    see(home.buttons["Done"], "the buttons")
    look(1)
    home.buttons["Done"].tap()
    look(2)
    app.activate()
    see(field, "the new task still open")
    app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.12)).tap()
    XCTAssert(field.waitForNonExistence(timeout: 15), "quick add still open")
    app.buttons["view options"].tap()
    let completed = app.switches["Show completed"]
    see(completed, "the view options")
    // Its switch: a tap in the middle of the row doesn't turn it.
    completed.coordinate(withNormalizedOffset: CGVector(dx: 0.92, dy: 0.5)).tap()
    look(1)
    app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.9)).tap()
    see(app.buttons["Reopen Call Grandma"], "the task under Completed")
  }

  // @feature:habits.check-in
  // @feature:habits.details
  // @feature:habits.page
  // @feature:habits.slips
  @MainActor func testRoutines() {
    let app = launch("-demo", "YES", "-routines", "YES")
    let stretch = app.buttons["check Stretch"]
    see(stretch, "the routines on Today")
    look(1.5)
    stretch.tap()
    XCTAssert(stretch.wait(for: \.isSelected, toEqual: true, timeout: 10), "not checked off")
    look(1)

    // The page, and one's details. What's avoided isn't on Today; a slip is asked about first.
    app.tabBars.buttons["Browse"].tap()
    see(app.buttons["routines"], "Routines in Browse")
    look(0.8)
    app.buttons["routines"].tap()
    let smoking = app.descendants(matching: .any)["open Smoking"].firstMatch
    see(smoking, "the Routines page")
    look(1.5)
    smoking.tap()
    see(app.descendants(matching: .any)["routine details"].firstMatch, "its details")
    look(1.5)
    app.buttons["routine ring"].tap()
    see(app.buttons["log slip"], "the slip's question")
    look(1.2)
    app.buttons["log slip"].tap()
    see(app.buttons["undo"], "the toast")
    look(1)
    app.buttons["undo"].tap()
    look(1.5)
  }

  // @feature:tasks.drag-reorder
  // @feature:sections.manage
  @MainActor func testDragging() {
    let app = launch("-demo", "YES", "-list", "Groceries")
    let milk = app.buttons["check Oat milk"]
    let basil = app.buttons["check Basil"]
    see(milk, "the list")
    look(1)
    XCTAssertLessThan(milk.frame.minY, basil.frame.minY)

    // The first one, held and let go below the last.
    func drag(_ title: String, to y: CGFloat) {
      let row = app.descendants(matching: .any)["open \(title)"].firstMatch
      let start = row.coordinate(withNormalizedOffset: CGVector(dx: 0.3, dy: 0.5))
      let end = start.withOffset(CGVector(dx: 0, dy: y - row.frame.midY))
      start.press(forDuration: 0.8, thenDragTo: end, withVelocity: .slow, thenHoldForDuration: 0.5)
      look(2.5)
    }
    drag("Oat milk", to: basil.frame.maxY + 14)
    XCTAssertGreaterThan(milk.frame.minY, basil.frame.minY, "it isn't below the last")

    // A new section, and a task dragged under its heading.
    app.buttons["list menu"].tap()
    app.buttons["Add section"].tap()
    let name = app.alerts.textFields.firstMatch
    see(name, "the section's name")
    name.enter("Market")
    app.alerts.buttons["Add"].tap()
    let market = app.descendants(matching: .any)["section Market"].firstMatch
    see(market, "the section")
    look(1)
    drag("Basil", to: market.frame.maxY + 30)
    XCTAssertGreaterThan(basil.frame.minY, market.frame.minY, "it isn't in the section")
    look(1)

    // Folded away under its heading, and back.
    let heading = app.staticTexts["Market"].firstMatch
    heading.tap()
    XCTAssert(basil.waitForNonExistence(timeout: 15), "the section doesn't fold")
    look(1)
    heading.tap()
    see(basil, "the section's task")
    look(1)
  }

  // @feature:history.completed
  // @feature:history.archive
  // @feature:history.trash
  @MainActor func testHistory() {
    let app = launch("-demo", "YES", "-list", "Groceries")
    func past(_ name: String) -> XCUIElement {
      app.descendants(matching: .any)["past \(name)"].firstMatch
    }
    /// From the end of Browse.
    func go(_ place: String) {
      let row = app.buttons["place \(place)"]
      for _ in 0..<6 where !row.isHittable { app.swipeUp() }
      row.tap()
    }
    func back() { app.navigationBars.buttons.element(boundBy: 0).tap() }

    // One done, one deleted, and then the list put away.
    see(app.buttons["check Basil"], "the list")
    app.buttons["check Basil"].tap()
    XCTAssert(app.buttons["check Basil"].waitForNonExistence(timeout: 15), "still open")
    let milk = app.descendants(matching: .any)["open Oat milk"].firstMatch
    milk.swipeLeft()
    app.buttons["Delete"].tap()
    XCTAssert(milk.waitForNonExistence(timeout: 15), "still there")
    app.buttons["list menu"].tap()
    app.buttons["Archive"].tap()
    see(app.buttons["new list"], "Browse")

    go("completed")
    see(app.descendants(matching: .any)["open Basil"].firstMatch, "what was done")
    look(1)
    app.descendants(matching: .any)["day 0"].firstMatch.tap()
    XCTAssert(
      app.descendants(matching: .any)["open Basil"].firstMatch.waitForNonExistence(timeout: 15),
      "the day doesn't fold")
    look(0.8)
    back()

    go("archive")
    see(past("Groceries"), "the archived list")
    look(1)
    app.buttons["restore Groceries"].tap()
    XCTAssert(past("Groceries").waitForNonExistence(timeout: 15), "still archived")
    look(0.8)
    back()

    go("trash")
    see(past("Oat milk"), "the deleted task")
    look(1)
    app.buttons["purge Oat milk"].tap()
    XCTAssert(past("Oat milk").waitForNonExistence(timeout: 15), "still shown")
    look(0.8)
    app.buttons["undo"].tap()
    see(past("Oat milk"), "Undo")
    app.buttons["restore Oat milk"].tap()
    XCTAssert(past("Oat milk").waitForNonExistence(timeout: 15), "still in the trash")
    look(1)
  }

  // @feature:tasks.duration
  // @feature:reminders.set
  @MainActor func testLengthAndOwnReminder() {
    let app = launch(
      "-demo", "YES", "-card", "Order internet for the new flat", "-when", "main")
    see(app.buttons["pick tomorrow"], "the When sheet")
    app.buttons["pick tomorrow"].tap()

    // At nine, for an hour and a quarter, typed.
    app.buttons["tile time"].tap()
    let timed = app.segmentedControls.buttons["Time"]
    see(timed, "the time page")
    timed.tap()
    see(app.buttons["duration 60"], "the lengths")
    app.buttons["duration 60"].tap()
    look(1)
    app.buttons["duration custom"].tap()
    let typed = app.textFields["duration typed"]
    see(typed, "the length's field")
    typed.typeText("1h 15m\n")
    XCTAssert(
      app.buttons["duration custom"].waitForExistence(timeout: 15)
        && app.buttons["duration custom"].isSelected, "the typed length isn't picked")
    look(1.2)
    app.buttons["page-done"].tap()

    // A reminder at a time of one's own: two hours before.
    app.buttons["tile reminder"].tap()
    see(app.buttons["reminder custom"], "the reminders")
    app.buttons["reminder custom"].tap()
    let wheels = app.pickerWheels
    see(wheels.element(boundBy: 1), "the wheels")
    wheels.element(boundBy: 1).adjust(toPickerWheelValue: "hours")
    wheels.element(boundBy: 0).adjust(toPickerWheelValue: "2")
    look(1)
    app.buttons["reminder add"].tap()
    see(app.staticTexts["2 hours before"], "the reminder")
    look(1.5)
  }

  // @feature:tasks.selection
  @MainActor func testSelecting() {
    let app = launch("-demo", "YES", "-list", "Groceries")
    func row(_ title: String) -> XCUIElement {
      app.descendants(matching: .any)["open \(title)"].firstMatch
    }
    let count = app.staticTexts["selection count"]
    see(row("Oat milk"), "the list")
    look(1)

    // A row's swipe selects it, a tap the next one.
    row("Oat milk").swipeLeft()
    app.buttons["Select"].tap()
    see(count, "the bar")
    XCTAssertFalse(app.buttons["add"].exists, "the plus is in the way")
    look(0.8)
    row("Basil").tap()
    XCTAssert(row("Basil").isSelected, "a tap doesn't select")
    XCTAssertEqual(count.label, "2 selected")
    look(1)

    // Tomorrow for both; they stay selected.
    app.buttons["selection when"].tap()
    see(app.buttons["pick tomorrow"], "the When sheet")
    look(0.8)
    app.buttons["pick tomorrow"].tap()
    app.buttons["when-done"].tap()
    look(1.2)
    XCTAssertEqual(count.label, "2 selected")

    // Done, both at once, and back again.
    app.buttons["selection done"].tap()
    XCTAssert(row("Basil").waitForNonExistence(timeout: 15), "still open")
    XCTAssertFalse(count.exists, "still selecting")
    look(1)
    app.buttons["undo"].tap()
    see(app.buttons["check Basil"], "Undo")
    look(1)

    // From the list's menu, with none selected yet.
    app.buttons["list menu"].tap()
    app.buttons["select tasks"].tap()
    see(count, "the bar")
    XCTAssertEqual(count.label, "0 selected")
    look(0.8)
    app.buttons["selection end"].tap()
    see(app.buttons["add"].firstMatch, "the plus")
    look(1)
  }

  // @feature:lists.create
  // @feature:lists.edit
  // @feature:notes.list-description
  @MainActor func testNewList() {
    let app = launch("-demo", "YES", "-tab", "lists")
    see(app.buttons["new list"], "Browse")
    app.buttons["new list"].tap()
    let name = app.textFields["list name"]
    see(name, "the new list")
    XCTAssertFalse(app.buttons["save list"].isEnabled, "a list without a name")
    name.tap()
    name.enter("Garden")
    let search = app.textFields["icon search"]
    search.tap()
    search.enter("sprout")
    see(app.buttons["sprout"], "the icon searched for")
    app.buttons["sprout"].tap()
    look(0.8)
    app.buttons["save list"].tap()

    // It opens, and has a description after an edit.
    see(app.buttons["list menu"], "the list made")
    look(0.8)
    app.buttons["list menu"].tap()
    app.buttons["Edit list"].tap()
    let about = app.field("list description")
    see(about, "the list being edited")
    about.tap()
    about.enter("Beds and pots")
    app.buttons["save list"].tap()
    see(app.staticTexts["Beds and pots"], "its description")
    look(1)
  }

  // @feature:habits.create
  // @feature:habits.kinds
  // @feature:habits.goals
  @MainActor func testNewRoutine() {
    let app = launch("-demo", "YES", "-tab", "routines")
    see(app.buttons["add routine"], "the Routines page")
    look(1)
    app.buttons["add routine"].tap()
    let name = app.textFields["routine name"]
    see(name, "the new routine")
    XCTAssertFalse(app.buttons["save routine"].isEnabled, "a routine without a name")
    name.tap()
    name.enter("Evening walk")
    look(0.8)

    // Its icon, found by a word.
    app.buttons["routine look"].tap()
    let search = app.textFields["icon search"]
    see(search, "the icons")
    look(0.8)
    search.tap()
    search.enter("footprints")
    see(app.buttons["footprints"], "the icon searched for")
    app.buttons["footprints"].tap()
    look(0.8)
    app.navigationBars.buttons.firstMatch.tap()

    see(app.buttons["routine repeat"], "the rows")
    app.buttons["routine repeat"].tap()
    see(app.buttons["often week-3"], "how often")
    look(0.8)
    app.buttons["often week-3"].tap()
    look(0.8)
    app.navigationBars.buttons.firstMatch.tap()
    see(app.buttons["save routine"], "back in the form")
    look(0.8)
    app.buttons["save routine"].tap()
    see(app.descendants(matching: .any)["open Evening walk"].firstMatch, "the new routine")
    look(1.5)
  }
}
