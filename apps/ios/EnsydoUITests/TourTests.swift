import ImageIO
import UniformTypeIdentifiers
import XCTest

/// The app driven as a user does, against the real core in the simulator. The video in Review is
/// the first test's (scripts/shots.sh), so it waits a moment where a person would look.
nonisolated final class TourTests: XCTestCase {
  override func setUp() {
    continueAfterFailure = false
    waitForTheLastOnesLogs()
  }

  /// Waits until shots.sh is done with the test before: its logs are in files the next one's app
  /// writes too, and a failed one's simulator is sampled, which slows it down. It says so with this
  /// test's name in the file READY.
  private func waitForTheLastOnesLogs() {
    guard !Self.nobodySays, let ready = ProcessInfo.processInfo.environment["READY"] else { return }
    let began = Date()
    while Date().timeIntervalSince(began) < 300 {
      if let said = try? String(contentsOfFile: ready, encoding: .utf8),
        name.hasSuffix(" \(said)]")
      {
        // So that the same test run again waits again.
        try? FileManager.default.removeItem(atPath: ready)
        let waited = Date().timeIntervalSince(began)
        if waited > 2 { print(" | waited \(Int(waited)) s for the last test's logs") }
        return
      }
      Thread.sleep(forTimeInterval: 0.05)
    }
    Self.nobodySays = true
    XCTFail("shots.sh never said that it's done with the last test's logs")
  }
  /// Waited for in vain once: the other tests don't wait as long again.
  nonisolated(unsafe) private static var nobodySays = false

  @MainActor private func launch(_ arguments: String...) -> XCUIApplication {
    let app = XCUIApplication()
    app.launchArguments = arguments
    app.start()
    return app
  }

  @MainActor private func look(_ seconds: Double = 1) { Thread.sleep(forTimeInterval: seconds) }

  @MainActor private func see(_ e: XCUIElement, _ what: String, _ seconds: Double = 15) {
    XCTAssert(e.waitForExistence(timeout: seconds), "not there: \(what)")
  }

  /// How a page is shown, closed by a tap beside it: on the page, since a tap on the tab bar goes to
  /// the bar and closes it only sometimes.
  @MainActor private func closeOptions(_ app: XCUIApplication) {
    app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.8)).tap()
    XCTAssert(
      app.buttons["view more"].waitForNonExistence(timeout: 15), "the options are still open")
  }

  // @feature:tasks.complete
  // @feature:tasks.undo
  // @feature:tasks.add
  // @feature:tasks.quick-add-parsing
  // @feature:tasks.quick-add-keep-text
  // @feature:tasks.date-picker-swipe
  // @feature:tasks.checklist-swipe
  // @feature:tasks.open-details
  // @feature:tasks.due-date
  // @feature:views.today
  // @feature:views.upcoming
  @MainActor func testTour() {
    let app = launch("-demo", "YES", "-toast", "30")
    let plants = app.buttons["check Water the plants"]
    see(plants, "the demo's Today")
    look(2)
    let routines = app.buttons["routines-all"]
    see(routines, "what routines are for")
    XCTAssertGreaterThanOrEqual(
      routines.frame.minY, app.buttons["tag filter"].frame.maxY, "the page's head covers its start")

    // Ticked off, gone from the open ones, and back with Undo.
    plants.tap()
    see(app.buttons["undo"], "the toast")
    look(1.2)
    app.buttons["undo"].tap()
    look(1.2)

    // A task typed with a day and a tag. A tap on the day keeps it as a word, so it's on Today.
    app.buttons["add"].firstMatch.tap()
    let field = app.field("new task")
    see(field, "quick add")
    field.enter("Water the tomatoes tomorrow #garden")
    let day = app.buttons["Keep “tomorrow” as text"]
    see(day, "the day's mark")
    look(1.2)
    day.tap()
    XCTAssert(day.waitForNonExistence(timeout: 15), "the day still marked")
    look(1.2)
    app.buttons["add it"].tap()
    XCTAssert(field.waitForNonExistence(timeout: 15), "quick add still open")
    see(app.buttons["check Water the tomatoes tomorrow"], "the new task on Today")
    look(1.5)

    // Its card: a new day, then closed.
    app.descendants(matching: .any)["open Water the tomatoes tomorrow"].firstMatch.tap()
    see(app.buttons["when"], "the card")
    look(1.2)
    app.buttons["when"].tap()
    see(app.buttons["pick tomorrow"], "the When sheet")
    look(1.2)
    // A swipe over the days: the next month, and back.
    let month = app.staticTexts["month"]
    see(month, "the month's name")
    let was = month.label
    let left = month.coordinate(withNormalizedOffset: .zero).withOffset(.init(dx: 40, dy: 170))
    let right = left.withOffset(.init(dx: 200, dy: 0))
    right.press(forDuration: 0.05, thenDragTo: left)
    look(1)
    XCTAssertNotEqual(month.label, was, "a swipe didn't turn the month")
    left.press(forDuration: 0.05, thenDragTo: right)
    XCTAssert(month.wait(for: \.label, toEqual: was, timeout: 10), "not back in this month")
    app.buttons["pick tomorrow"].tap()
    look(1)
    closeSheet(app, "When")
    look(1)
    // A line of its checklist, swiped away and back with Undo.
    app.buttons["Make a checklist"].tap()
    see(app.field("add item"), "the checklist")
    app.field("add item").tap()
    app.field("add item").enter("Fill the can")
    app.field("add item").typeText("\n")
    let line = app.field("item Fill the can")
    see(line, "the line")
    line.swipeLeft()
    XCTAssert(line.waitForNonExistence(timeout: 10), "a swipe didn't delete the line")
    see(app.buttons["undo"], "the toast")
    look(1)
    app.buttons["undo"].tap()
    see(line, "the line after Undo")
    // A second one, dragged above it by its grip.
    app.field("add item").tap()
    app.field("add item").enter("Find the hose")
    app.field("add item").typeText("\n")
    let grip = app.any("grip Find the hose")
    see(grip, "the second line")
    let hose = app.field("item Find the hose")
    XCTAssertGreaterThan(hose.frame.minY, line.frame.minY)
    let from = grip.coordinate(withNormalizedOffset: .init(dx: 0.5, dy: 0.5))
    from.press(forDuration: 0.3, thenDragTo: from.withOffset(.init(dx: 0, dy: -50)))
    look(1)
    XCTAssertLessThan(hose.frame.minY, line.frame.minY, "the line didn't move up")
    app.buttons["close card"].tap()
    look(0.8)

    // Moved to tomorrow, so it's on Upcoming.
    app.tabBars.buttons["Upcoming"].tap()
    see(app.buttons["check Water the tomatoes tomorrow"], "the task on Upcoming")
    // The week over it: today is the day it's at, until another is tapped.
    let days = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'day '"))
    see(days.firstMatch, "the week")
    XCTAssertEqual(days.matching(NSPredicate(format: "selected == true")).count, 1)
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
  // @feature:tasks.open-details
  // @feature:lists.loading
  @MainActor func testAPageStillLoading() {
    let app = launch("-demo", "YES", "-slowpages", "8")
    see(app.buttons["check Water the plants"], "a task of Today", 60)
    app.tabBars.buttons["Upcoming"].tap()
    let waiting = app.any("page loading")
    see(waiting, "that the page is loading")
    XCTAssert(waiting.waitForNonExistence(timeout: 30), "still loading")
    XCTAssert(app.buttons["add"].firstMatch.exists, "no plus")
    XCTAssertFalse(app.staticTexts["Nothing coming up"].exists, "the page came empty")
    app.tabBars.buttons["Today"].tap()
    see(app.buttons["check Water the plants"], "Today again")
    XCTAssertFalse(waiting.exists, "a page seen before loads again")
  }

  // @feature:offline.use
  // @feature:views.reopen-last
  // @feature:capture.launcher-shortcuts
  /// Without an account: Get started, a first task, and it's still there after a restart. The
  /// profile's key goes through the real Keychain.
  @MainActor func testLocalProfileSurvivesARestart() {
    var app = launch()
    let start = app.buttons["get started"]
    if start.waitForExistence(timeout: 10) { start.tap() }
    let title = "Kept \(Int.random(in: 1000...9999))"
    // A run before this one may have left it elsewhere.
    see(app.tabBars.buttons["Today"], "the tabs")
    app.tabBars.buttons["Today"].tap()
    see(app.buttons["add"].firstMatch, "Today")
    app.buttons["add"].firstMatch.tap()
    see(app.field("new task"), "quick add")
    app.field("new task").enter(title)
    app.field("new task").typeText("\n")
    see(app.buttons["check \(title)"], "the new task")
    app.terminate()
    app = launch()
    see(app.buttons["check \(title)"], "the task after a restart")
    // A subtask half typed as the app ends is there again.
    app.descendants(matching: .any)["open \(title)"].firstMatch.tap()
    see(app.buttons["more"], "its card")
    app.buttons["more"].tap()
    see(app.buttons["Add a subtask"].firstMatch, "the card's menu")
    app.buttons["Add a subtask"].firstMatch.tap()
    let subtask = app.field("add subtask")
    see(subtask, "the subtask's field")
    XCTAssert(app.keyboards.firstMatch.waitForExistence(timeout: 15), "no keyboard")
    subtask.enter("Half a sub")
    // It's kept a second after the last key.
    look(3)
    app.terminate()
    app = launch()
    see(app.buttons["check \(title)"], "the task after another restart")
    app.descendants(matching: .any)["open \(title)"].firstMatch.tap()
    see(app.field("add subtask"), "the half-typed subtask's field")
    XCTAssertEqual(app.field("add subtask").stringValue, "Half a sub")
    app.buttons["close card"].tap()

    // It starts on the view that was open last: a list, then a tab's own.
    app.tabBars.buttons["Browse"].tap()
    see(app.buttons["new list"], "Browse")
    app.buttons["new list"].tap()
    see(app.textFields["list name"], "the new list")
    app.textFields["list name"].tap()
    app.textFields["list name"].enter("Garden")
    app.buttons["save list"].tap()
    see(app.buttons["list menu"], "the list made")
    look(1)
    app.terminate()
    app = launch()
    see(app.buttons["list menu"], "the list again")
    app.tabBars.buttons["Upcoming"].tap()
    look(1)
    app.terminate()
    app = launch()
    let upcoming = app.tabBars.buttons["Upcoming"]
    see(upcoming, "the tabs again")
    XCTAssert(upcoming.wait(for: \.isSelected, toEqual: true, timeout: 10), "not on Upcoming")

    // Holding its icon: Today with the app running, then a new task with it ended.
    hold("Today")
    let today = app.tabBars.buttons["Today"]
    see(today, "the tabs from the icon")
    XCTAssert(today.wait(for: \.isSelected, toEqual: true, timeout: 10), "not on Today")
    app.terminate()
    hold("New task")
    see(app.field("new task"), "a new task from the icon")
    look(1)
  }

  /// Holds the app's icon on the home screen and takes one of what it offers.
  @MainActor private func hold(_ action: String) {
    let home = XCUIApplication(bundleIdentifier: "com.apple.springboard")
    XCUIDevice.shared.press(.home)
    look(2)
    let icon = home.icons["Ensydo"].firstMatch
    see(icon, "the app's icon")
    for _ in 0..<4 where !icon.isHittable {
      home.swipeLeft()
      look(1)
    }
    icon.press(forDuration: 1.5)
    let offered = home.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", action)).firstMatch
    see(offered, "what the icon offers")
    // A slow simulator can miss a tap while what it offers still opens.
    for _ in 0..<3 where offered.exists {
      look(1)
      if offered.exists { offered.tap() }
      _ = offered.waitForNonExistence(timeout: 5)
    }
    XCTAssertFalse(offered.exists, "\(action) isn't taken")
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
    // iOS asks once it's added.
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
    // Long: a busy simulator took a shorter one for a tap, which opens the app.
    banner.press(forDuration: 3)
    see(home.buttons["Done"], "the buttons")
    look(1)
    home.buttons["Done"].tap()
    look(2)
    app.activate()
    XCTAssert(field.waitForNonExistence(timeout: 15), "quick add still open")
    app.buttons["page menu"].tap()
    app.buttons["view options"].tap()
    see(app.buttons["view more"], "the view options")
    app.buttons["view more"].tap()
    let completed = app.switches["Show completed"]
    see(completed, "more of the view options")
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
    let app = launch("-demo", "YES", "-routines", "YES", "-toast", "30")
    let stretch = app.buttons["check Stretch"]
    see(stretch, "the routines on Today")
    look(1.5)
    stretch.tap()
    XCTAssert(stretch.wait(for: \.isSelected, toEqual: true, timeout: 10), "not checked off")
    look(1)

    // Their page, and one's details. What's avoided isn't on Today; a slip is asked about first.
    app.buttons["routines-all"].tap()
    let smoking = app.descendants(matching: .any)["open Smoking"].firstMatch
    see(smoking, "the Routines page")
    look(1.5)
    for view in ["Compact", "Year", "Month", "Week"] {
      app.segment(view).tap()
      XCTAssert(app.segment(view).wait(for: \.isSelected, toEqual: true, timeout: 10), view)
      see(app.descendants(matching: .any)["open Stretch"].firstMatch, "the routines as \(view)")
      look(1)
    }
    // Checked off on Today, so its ring is full here, and a tap on it takes that back.
    let ring = app.buttons["check Stretch"]
    see(ring, "the ring in the week")
    XCTAssert(ring.isSelected, "the check-in isn't on the page")
    ring.tap()
    XCTAssert(ring.wait(for: \.isSelected, toEqual: false, timeout: 10), "still checked off")
    app.segment("Table").tap()
    look(1)
    // @feature:habits.table-swipe-days
    let days = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'Stretch 20'"))
    let shown = days.allElementsBoundByIndex.map(\.identifier)
    let first = shown.min() ?? ""
    // From a day in view: the first ones are ready beside them, behind the routine's name.
    let today = app.buttons[shown.max() ?? ""].coordinate(withNormalizedOffset: .init(dx: 0.5, dy: 0.5))
    today.withOffset(.init(dx: -150, dy: 0)).press(forDuration: 0.05, thenDragTo: today)
    look(1)
    XCTAssertLessThan(
      days.allElementsBoundByIndex.map(\.identifier).min() ?? "", first, "no earlier days")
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

  // @feature:comments.add
  // @feature:comments.draft
  // @feature:comments.reply-edit-delete
  @MainActor func testComments() {
    let app = launch("-demo", "YES", "-list", "Moving to the new flat")
    let row = app.any("open Order internet for the new flat")
    see(row, "the list")
    row.tap()
    let field = app.field("add comment")
    see(field, "the comment field")
    field.tap()
    field.enter("They come on Monday")
    look(1)
    app.buttons["send comment"].tap()
    see(app.any("comment They come on Monday"), "the comment")

    // Changed, then deleted.
    app.any("comment They come on Monday").buttons["comment menu"].tap()
    see(app.buttons["Edit comment"], "its menu")
    app.buttons["Edit comment"].tap()
    let words = app.field("edit comment")
    see(words, "its words")
    words.typeText(" at nine")
    look(1)
    app.buttons["Save"].tap()
    let changed = app.any("comment They come on Monday at nine")
    see(changed, "the changed comment")
    changed.buttons["comment menu"].tap()
    see(app.buttons["Delete comment"], "its menu")
    app.buttons["Delete comment"].tap()
    XCTAssert(changed.waitForNonExistence(timeout: 10), "still there")

    // One not sent waits on the card, closed and opened again.
    field.tap()
    field.enter("Ask for the")
    look(2)
    app.buttons["close card"].tap()
    XCTAssert(field.waitForNonExistence(timeout: 10), "the card is still open")
    row.tap()
    see(field, "the comment field")
    XCTAssert(
      field.wait(for: \.stringValue, toEqual: "Ask for the", timeout: 10),
      "the unsent comment is gone")
  }

  // @feature:calendar.go-to-date
  // @feature:calendar.swipe-pages
  // @feature:calendar.views
  // @feature:updates.for-you
  @MainActor func testCalendarAndUpdates() {
    let app = launch("-demo", "YES")
    app.tabBars.buttons["Browse"].tap()
    see(app.buttons["calendar"], "Calendar in Browse")
    app.buttons["calendar"].tap()
    let days = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'day '"))
    see(days.firstMatch, "the month")
    XCTAssert(app.buttons["Next month"].exists)
    look(1.5)
    app.swipeLeft()
    let back = app.buttons["Go to today"]
    XCTAssert(back.wait(for: \.isEnabled, toEqual: true, timeout: 10), "another month")
    look(1)
    back.tap()
    XCTAssert(back.wait(for: \.isEnabled, toEqual: false, timeout: 10), "not this month")
    let today = days.matching(NSPredicate(format: "selected == YES")).firstMatch
    see(today, "today")
    today.tap()
    see(app.buttons["Next day"], "the day")
    look(1.5)
    app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.2)).tap()
    XCTAssert(app.buttons["Next day"].waitForNonExistence(timeout: 10), "the day is still open")

    app.goBack()
    see(app.buttons["updates"], "the bell")
    app.buttons["updates"].tap()
    see(app.segment("Reminders"), "Updates")
    look(1.5)
  }

  // @feature:calendar.views
  // @feature:calendar.add-task
  // @feature:calendar.swipe-pages
  @MainActor func testUpcomingAsCalendar() {
    let app = launch("-demo", "YES", "-tab", "upcoming")
    see(app.segment("3 days"), "the views")
    app.segment("3 days").tap()
    let days = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'all day '"))
    see(days.element(boundBy: 2), "three days")
    XCTAssertEqual(days.count, 3)
    titledWithDays(app, days)
    look(1.5)
    app.swipeLeft()
    let back = app.buttons["Go to today"]
    XCTAssert(back.wait(for: \.isEnabled, toEqual: true, timeout: 10), "the next days")
    back.tap()
    XCTAssert(back.wait(for: \.isEnabled, toEqual: false, timeout: 10), "not today")
    app.segment("Day").tap()
    XCTAssert(days.element(boundBy: 1).waitForNonExistence(timeout: 10), "one day")
    XCTAssertEqual(days.count, 1)
    titledWithDays(app, days)
    look(1)
    // A swipe that begins and ends on a task turns the page and doesn't open the task.
    app.buttons["Pay the electricity bill"].firstMatch.swipeLeft()
    XCTAssert(back.wait(for: \.isEnabled, toEqual: true, timeout: 10), "the next day")
    XCTAssertFalse(app.field("title").waitForExistence(timeout: 3), "the task's card")
    back.tap()
    XCTAssert(back.wait(for: \.isEnabled, toEqual: false, timeout: 10), "not today")
    app.segment("Week").tap()
    see(days.element(boundBy: 6), "a week")
    titledWithDays(app, days)
    look(1.5)
    days.element(boundBy: 1).tap()
    see(app.field("new task"), "a new task")
    app.field("new task").enter("Buy flour")
    app.field("new task").typeText("\n")
    look(1.5)
    see(app.buttons["Buy flour"].firstMatch, "the task in the week")
    app.segment("Month").tap()
    see(
      app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'day '")).firstMatch,
      "the month")
    look(1.5)
    see(app.buttons["Add task"], "the month's plus")
    app.segment("List").tap()
    see(app.buttons["check Dentist"], "the list")
  }

  /// The page's name says its first and its last day, and no year.
  @MainActor private func titledWithDays(_ app: XCUIApplication, _ days: XCUIElementQuery) {
    let title = app.staticTexts["page title"].firstMatch.label
    let numbers = title.split { !$0.isNumber }.compactMap { Int($0) }
    let shown = days.allElementsBoundByIndex.compactMap { Int($0.identifier.suffix(2)) }
    let ends = shown.count > 1 ? [shown.first, shown.last] : [shown.first]
    XCTAssertEqual(numbers, ends.compactMap { $0 }, "the title is \(title)")
  }

  /// The longest name the days have, in German, at the largest text the bar goes along with.
  // @feature:calendar.views
  @MainActor func testLongDaysTitle() {
    for size in ["L", "XXXL"] {
      let app = launch(
        "-demo", "YES", "-tab", "upcoming", "-upcoming", "week", "-calendarfrom", "2027-08-30",
        "-AppleLanguages", "(de)", "-AppleLocale", "de_DE",
        "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategory\(size)")
      let days = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'all day '"))
      see(days.element(boundBy: 6), "a week")
      // Only a week over a month's end names two months.
      XCTAssert(days.element(boundBy: 0).identifier.hasSuffix("08-30"), "the week begins in August")
      XCTAssert(days.element(boundBy: 6).identifier.hasSuffix("09-05"), "and ends in September")
      titledWithDays(app, days)
      look(1)
      let picture = XCTAttachment(screenshot: app.screenshot())
      picture.name = "days title \(size)"
      picture.lifetime = .keepAlways
      add(picture)
    }
  }

  // @feature:calendar.plan-mode
  @MainActor func testPlanMode() {
    let app = launch("-demo", "YES", "-tab", "upcoming", "-upcoming", "month")
    let days = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'all day '"))
    let tasks = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'schedule '"))
    app.buttons["page menu"].tapAtRest()
    see(app.buttons["plan mode"], "Plan in the menu")
    app.buttons["plan mode"].tap()
    see(app.buttons["plan open"], "the bar")
    XCTAssertFalse(app.buttons["add"].exists, "the plus beside the bar")
    look(1)
    app.buttons["plan open"].tapAtRest()
    see(tasks.firstMatch, "what's to schedule")
    let first = tasks.element(boundBy: 0).label
    let second = tasks.element(boundBy: 1).label
    look(1)
    tasks.element(boundBy: 0).tapAtRest()

    // From the month it's a day that is shown; the one after tomorrow has nothing at a time.
    see(app.buttons["plan cancel"], "it waits")
    see(days.firstMatch, "a day")
    XCTAssertEqual(days.count, 1)
    for _ in 0..<2 {
      let before = days.firstMatch.identifier
      app.scrollViews["hours"].swipeLeft()
      let next = NSPredicate(format: "identifier BEGINSWITH 'all day ' AND identifier != %@", before)
      see(app.buttons.matching(next).firstMatch, "the next day")
      XCTAssert(app.buttons[before].waitForNonExistence(timeout: 10), "the day before is gone")
    }
    let free = NSPredicate(format: "identifier BEGINSWITH 'free '")
    see(app.descendants(matching: .any).matching(free).firstMatch, "the day's free hours")
    look(1)
    app.scrollViews["hours"].coordinate(withNormalizedOffset: .init(dx: 0.6, dy: 0.4)).tap()
    see(app.buttons["plan open"], "it's placed")
    see(app.buttons[first].firstMatch, "the task at its hour")
    look(1)

    // And one onto the day itself.
    app.buttons["plan open"].tapAtRest()
    let row = tasks.matching(NSPredicate(format: "label == %@", second)).firstMatch
    see(row, "the next one")
    XCTAssertFalse(tasks.matching(NSPredicate(format: "label == %@", first)).firstMatch.exists)
    row.tapAtRest()
    see(app.buttons["plan cancel"], "it waits")
    days.firstMatch.tapAtRest()
    // A day with more than fits keeps the rest behind a count.
    let placed = app.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH %@", second))
    let more = app.buttons.matching(NSPredicate(format: "label ENDSWITH ' more'")).firstMatch
    if !placed.firstMatch.waitForExistence(timeout: 5) {
      see(more, "the rest of the day")
      more.tap()
      see(placed.firstMatch, "the task on its day")
      look(1)
      app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.12)).tap()
      XCTAssert(placed.firstMatch.waitForNonExistence(timeout: 10), "the day is still there")
    }
    look(1)
    app.buttons["plan done"].tapAtRest()
    see(app.buttons["add"], "the plus again")
    app.segment("Month").tap()
    XCTAssert(days.firstMatch.waitForNonExistence(timeout: 10), "the month")
  }

  // @feature:calendar.routine-rings
  @MainActor func testRoutineRings() {
    let app = launch("-demo", "YES", "-routines", "YES", "-tab", "upcoming")
    see(app.segment("3 days"), "the views")
    app.segment("3 days").tap()
    let ring = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'routines '")).firstMatch
    see(ring, "today's ring")
    let before = ring.label
    ring.tap()
    let stretch = app.buttons["routine Stretch"]
    see(stretch, "the day's routines")
    stretch.tap()
    XCTAssert(stretch.wait(for: \.isSelected, toEqual: true, timeout: 10), "it isn't checked off")
    look(1.5)
    // Its pages are asked for, in a sheet.
    app.buttons["routine Read"].tap()
    XCTAssert(stretch.waitForNonExistence(timeout: 10), "the list is still there")
    see(app.staticTexts["routine amount"], "how many pages")
    look(1.5)
    app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.12)).tap()
    see(ring, "the ring again")
    XCTAssertNotEqual(ring.label, before, "the ring counts it")
  }

  // @feature:tasks.detail-actions
  @MainActor func testDetailActions() {
    let app = launch("-demo", "YES", "-settings", "appearance")
    let choose = app.descendants(matching: .any)["choose buttons"].firstMatch
    for _ in 0..<6 where !(choose.exists && choose.isHittable) { app.swipeUp() }
    see(choose, "the buttons' group")
    choose.tap()
    for id in ["priority", "comment", "pin"] {
      let toggle = app.switches["detail \(id)"].firstMatch
      for _ in 0..<4 where !(toggle.exists && toggle.isHittable) { app.swipeUp(velocity: .slow) }
      see(toggle, "the \(id) button's switch")
      toggle.switches.firstMatch.tap()
      expectation(for: NSPredicate(format: "value == '1'"), evaluatedWith: toggle)
      waitForExpectations(timeout: 10)
    }
    look(1.5)
    app.buttons["Done"].firstMatch.tap()

    app.tabBars.buttons["Today"].tap()
    app.descendants(matching: .any)["open Water the plants"].firstMatch.tap()
    see(app.buttons["quick priority"], "priority on the card")
    look(1.5)
    let pin = app.buttons["quick pin"]
    let before = pin.label
    pin.tap()
    expectation(for: NSPredicate(format: "label != %@", before), evaluatedWith: pin)
    waitForExpectations(timeout: 10)
    app.buttons["quick comment"].tap()
    see(app.keyboards.firstMatch, "a comment can be typed")
    look(1.5)
  }

  // @feature:calendar.pinch-zoom
  @MainActor func testCalendarPinch() {
    let app = launch("-demo", "YES", "-tab", "upcoming", "-pinch", "YES")
    see(app.segment("3 days"), "the views")
    app.segment("3 days").tap()
    let task = app.buttons["Update the client on the timeline"].firstMatch
    see(task, "the task at two")
    // From two to half past five; a short task is never lower than its words.
    let later = app.buttons["Order internet for the new flat"].firstMatch
    see(later, "the task at half past five")
    func between() -> CGFloat { later.frame.minY - task.frame.minY }
    let before = between()
    // They go on below the tabs, where a finger coming in would open one.
    let hours = app.descendants(matching: .any)["hours in view"].firstMatch
    hours.pinch(withScale: 1.8, velocity: 1)
    look(1)
    let taller = between()
    XCTAssertGreaterThan(taller, before * 1.2, "the hours aren't taller")
    look(2)
    hours.pinch(withScale: 0.3, velocity: -1)
    look(1)
    XCTAssertLessThan(between(), taller, "the hours aren't lower again")
    // It's as it was left on the other days too.
    let low = between()
    app.segment("Week").tap()
    look(2)
    app.segment("3 days").tap()
    see(task, "the task again")
    XCTAssertEqual(between(), low, accuracy: 2, "the zoom isn't kept")
  }

  // @feature:calendar.drag-move
  @MainActor func testCalendarDragging() {
    let app = launch("-demo", "YES", "-tab", "upcoming")
    see(app.segment("3 days"), "the views")
    app.segment("3 days").tap()
    let days = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'all day '"))
    see(days.element(boundBy: 2), "three days")
    let task = app.buttons["Update the client on the timeline"].firstMatch
    see(task, "the task at two")
    // The page opens around now, whenever the test runs. In its upper part nothing it's dragged to
    // makes the hours scroll.
    let hours = app.scrollViews["hours"]
    for _ in 0..<8 {
      let off = hours.frame.minY + 130 - task.frame.minY
      if abs(off) < 50 { break }
      let from = hours.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.45))
      from.press(
        forDuration: 0.05, thenDragTo: from.withOffset(CGVector(dx: 0, dy: max(-180, min(180, off)))),
        withVelocity: .slow, thenHoldForDuration: 0.3)
    }
    look(1)

    func drag(_ dy: CGFloat, by x: CGFloat, _ y: CGFloat) {
      let start = task.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: dy))
      start.press(
        forDuration: 1.2, thenDragTo: start.withOffset(CGVector(dx: x, dy: y)),
        withVelocity: .slow, thenHoldForDuration: 0.5)
      look(2)
      Touch.tell("a task of the calendar", Touch.all.last)
    }
    let first = task.frame
    let time = task.value as? String
    // An hour later, on the next day.
    drag(0.3, by: first.width, 48)
    XCTAssertEqual(task.frame.minY, first.minY + 48, accuracy: 2, "it isn't an hour later")
    XCTAssertGreaterThan(task.frame.minX, first.maxX - 4, "it isn't on the next day")
    XCTAssertNotEqual(task.value as? String, time)

    // By its bottom edge: it ends later and starts when it did.
    let before = task.frame
    drag(0.94, by: 0, 72)
    XCTAssertEqual(task.frame.minY, before.minY, accuracy: 2, "it starts at another time")
    XCTAssertGreaterThan(task.frame.height, before.height + 30, "it isn't longer")

    // Up to the days' own line: it has no time any more.
    let day = days.element(boundBy: 1)
    drag(0.3, by: 0, day.frame.midY - task.frame.minY - 0.3 * task.frame.height)
    XCTAssertLessThan(task.frame.maxY, hours.frame.minY + 4, "it still has a time")
    // Held and let go where it is, it doesn't open.
    drag(0.5, by: 0, 0)
    XCTAssert(app.segment("Month").isHittable, "a hold opened it")

    // In the month, today's first task to the day beside it.
    app.segment("Month").tap()
    let cells = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'day '"))
    let today = cells.matching(NSPredicate(format: "selected == YES")).firstMatch
    see(today, "the month")
    look(1)
    let from = today.frame
    let right = from.maxX + 10 < app.frame.maxX
    let was = today.value as? String
    let chip = today.coordinate(withNormalizedOffset: .zero).withOffset(
      CGVector(dx: from.width / 2, dy: 30))
    chip.press(
      forDuration: 1.2,
      thenDragTo: chip.withOffset(CGVector(dx: right ? from.width : -from.width, dy: 0)),
      withVelocity: .slow, thenHoldForDuration: 0.5)
    look(2)
    Touch.tell("a task of the month", Touch.all.last)
    XCTAssertNotEqual(today.value as? String, was, "it's still today")
    see(app.segment("Month"), "the month still open")
  }

  // @feature:capture.share-target
  @MainActor func testSharingToIt() throws {
    // "Saved" stays that long too: its 1.5 s can pass between two looks on a slow Mac.
    let app = launch("-demo", "YES", "-toast", "5")
    see(app.buttons["check Water the plants"], "the demo's Today")
    let page = try SharingPage(title: "How to stop a dripping tap", picture: SharingPage.leak())
    defer { page.stop() }
    XCUIDevice.shared.system.open(try page.start())
    let safari = XCUIApplication(bundleIdentifier: "com.apple.mobilesafari")
    let picture = safari.webViews.images["The leak"]
    // Safari's first start in a new simulator takes its time.
    if !picture.waitForExistence(timeout: 90) {
      XCTFail("Safari never showed the page\n\(safari.debugDescription)")
    }
    look(1)

    // The page, by Safari's own button: under "more" on newer iPhones.
    let share = safari.buttons["ShareButton"].firstMatch
    if !share.waitForExistence(timeout: 3) {
      let more = safari.buttons["More"].firstMatch
      seeIn(safari, more, "Safari's menu")
      let entry = safari.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Share'")).firstMatch
      // A tip of Safari's over the page takes the first tap.
      for _ in 0..<3 {
        more.tap()
        if entry.waitForExistence(timeout: 5) { break }
      }
      seeIn(safari, entry, "Share in Safari's menu")
      entry.tap()
    } else {
      share.tap()
    }
    shareToEnsydo(safari)
    // A refusal stays until it's closed, so it's told at once.
    let said = safari.descendants(matching: .any).matching(
      NSPredicate(format: "identifier IN {'share saved', 'share refused'}")).firstMatch
    seeIn(safari, said, "whether it's saved")
    let saved = safari.descendants(matching: .any)["share saved"].firstMatch
    if !saved.exists { return XCTFail("it wasn't saved\n\(safari.debugDescription)") }
    XCTAssert(saved.waitForNonExistence(timeout: 15), "it doesn't close by itself")
    app.activate()
    // Its task's card opens.
    let title = app.field("title")
    see(title, "the task's card")
    XCTAssertEqual(title.label, "How to stop a dripping tap", "the link's words, not its Markdown")
    // Its title is all link: a tap asks what to do.
    title.tap()
    Touch.tell("the link in the title", Touch.all.last)
    see(app.buttons["Open link"], "the link's menu")
    look(1)
    app.buttons["Edit title"].firstMatch.tap()
    XCTAssert(
      title.wait(for: \.isWritten, toEqual: true, timeout: 10), "it isn't edited as written: \(title.label)")
    // The card grows when the keyboard comes, and its button moves with it.
    see(app.keyboards.firstMatch, "the keyboard")
    look(1.5)
    app.buttons["close card"].tap()
    XCTAssert(title.waitForNonExistence(timeout: 10), "the card is still open")

    // The picture on it, by the page's button.
    safari.activate()
    let send = safari.webViews.buttons["Send the picture"]
    seeIn(safari, send, "the page again")
    XCTAssert(send.wait(for: \.isEnabled, toEqual: true, timeout: 15), "the page has no picture to share")
    // Safari comes back from behind the app: a tap while it moves is lost.
    let sheet = safari.otherElements["ActivityListView"]
    for _ in 0..<3 {
      Thread.sleep(forTimeInterval: 1)
      send.tap()
      if sheet.waitForExistence(timeout: 10) { break }
    }
    shareToEnsydo(safari)
    // The page hears when it's kept. The word "Saved" itself can come and go between two looks here.
    seeIn(safari, safari.webViews.staticTexts["Sent"].firstMatch, "that it's sent")
    app.activate()
    let file = app.descendants(matching: .any).matching(
      NSPredicate(format: "identifier BEGINSWITH 'file '")).firstMatch
    see(file, "the picture on its task")
    XCTAssertEqual(file.identifier, "file leak.png")
    shows(file)
    look(1)
  }

  /// When iOS doesn't answer, the app makes a tile's picture: of an everyday one by its content only.
  // @feature:attachments.viewer
  @MainActor func testTileByTheApp() throws {
    let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: folder) }
    let leak = folder.appendingPathComponent("leak.png")
    try SharingPage.leak().write(to: leak)
    shows(tile(of: leak))
    look(1)

    let picture = try XCTUnwrap(UIImage(data: SharingPage.leak())?.cgImage)
    let tiff = NSMutableData()
    let into = try XCTUnwrap(CGImageDestinationCreateWithData(tiff, UTType.tiff.identifier as CFString, 1, nil))
    CGImageDestinationAddImage(into, picture, nil)
    XCTAssert(CGImageDestinationFinalize(into))
    let other = folder.appendingPathComponent("scan.png")
    try (tiff as Data).write(to: other)
    let grey = tile(of: other)
    // Longer than the other one took.
    look(5)
    XCTAssertLessThan(Self.blueness(grey.screenshot().image), 0.03, "a TIFF was read in the app")
  }

  /// The words in a picture, on a PDF's page and on a scanned one.
  // @feature:attachments.text-search
  @MainActor func testWordsInFiles() throws {
    let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: folder) }
    let sheet = CGRect(x: 0, y: 0, width: 595, height: 842)
    func sign(_ words: String) -> UIImage {
      UIGraphicsImageRenderer(size: CGSize(width: 480, height: 160)).image { room in
        UIColor.white.setFill()
        room.fill(CGRect(x: 0, y: 0, width: 480, height: 160))
        (words as NSString).draw(
          at: CGPoint(x: 24, y: 50), withAttributes: [.font: UIFont.systemFont(ofSize: 44)])
      }
    }
    let picture = folder.appendingPathComponent("sign.png")
    try XCTUnwrap(sign("Kingfisher Street").pngData()).write(to: picture)
    let pdf = folder.appendingPathComponent("letter.pdf")
    try UIGraphicsPDFRenderer(bounds: sheet).writePDF(to: pdf) { pages in
      pages.beginPage()
      ("Dear neighbour, the marmalade is ready." as NSString).draw(
        at: CGPoint(x: 60, y: 60), withAttributes: [.font: UIFont.systemFont(ofSize: 18)])
      pages.beginPage()
      sign("Cinnamon Bakery").draw(at: CGPoint(x: 50, y: 80))
    }
    for (file, words) in [(picture, ["kingfisher"]), (pdf, ["marmalade", "cinnamon"])] {
      let app = launch("-demo", "YES", "-card", "Water the plants", "-attach", file.path)
      see(app.descendants(matching: .any)["file \(file.lastPathComponent)"].firstMatch, "the file on its task")
      app.buttons["close card"].tap()
      app.tabBars.buttons["Browse"].firstMatch.tap()
      let search = app.buttons["search"].firstMatch
      see(search, "Browse")
      search.tap()
      let field = app.searchFields.firstMatch
      see(field, "the search field")
      for word in words {
        field.enter(word)
        // The row says the words it was found by. Without a search the task may still be listed, as
        // the one opened last: then without them.
        let found = app.descendants(matching: .any).matching(
          NSPredicate(
            format: "identifier == 'found Water the plants' AND label CONTAINS[c] %@", word)
        ).firstMatch
        XCTAssert(found.waitForExistence(timeout: 40), "\(word) isn't found in \(file.lastPathComponent)")
        look(1)
        field.buttons.firstMatch.tap()
        XCTAssert(found.waitForNonExistence(timeout: 10), "still there: \(word)")
      }
    }
  }

  /// A picture copied in another app goes onto the task from its menu; copied words
  /// don't offer it.
  // @feature:attachments.add
  @MainActor func testPasteAPicture() throws {
    func attach(in app: XCUIApplication) {
      see(app.buttons["more"], "the task's menu")
      app.buttons["more"].tap()
      // The comment's paperclip is called the same.
      let ways = app.buttons.matching(
        NSPredicate(format: "label == 'Attach a file' AND identifier != 'comment attach'")
      ).firstMatch
      see(ways, "Attach a file")
      ways.tap()
    }
    let sheet = CGRect(x: 0, y: 0, width: 200, height: 200)
    let picture = UIGraphicsImageRenderer(bounds: sheet).image { on in
      UIColor.systemTeal.setFill()
      on.fill(sheet)
    }
    UIPasteboard.general.string = "Only words"
    var app = launch("-demo", "YES", "-card", "Water the plants")
    attach(in: app)
    see(app.buttons["Files"], "where files come from")
    XCTAssertFalse(app.buttons["Paste"].exists, "words aren't a file")

    UIPasteboard.general.image = picture
    app = launch("-demo", "YES", "-card", "Water the plants")
    attach(in: app)
    see(app.buttons["Paste"], "Paste")
    app.buttons["Paste"].tap()
    // iOS asks whether the app may read what another one copied.
    let allow = XCUIApplication(bundleIdentifier: "com.apple.springboard").buttons["Allow Paste"]
    if allow.waitForExistence(timeout: 5) { allow.tap() }
    let file = app.descendants(matching: .any).matching(
      NSPredicate(format: "identifier BEGINSWITH 'file '")
    ).firstMatch
    see(file, "the picture on its task")
  }

  /// A picture picked while the task is written: it's on the new task's card, and on its task.
  // @feature:tasks.add-card-picks
  @MainActor func testFilesOnANewTask() throws {
    let sheet = CGRect(x: 0, y: 0, width: 200, height: 200)
    UIPasteboard.general.image = UIGraphicsImageRenderer(bounds: sheet).image { on in
      UIColor.systemTeal.setFill()
      on.fill(sheet)
    }
    let app = launch("-demo", "YES")
    see(app.buttons["add"], "the plus")
    app.buttons["add"].tap()
    let title = app.field("new task")
    see(title, "a new task")
    title.enter("Paint the fence")
    app.buttons["more"].tap()
    see(app.buttons["Attach a file"], "Attach a file")
    app.buttons["Attach a file"].tap()
    see(app.buttons["Paste"], "Paste")
    app.buttons["Paste"].tap()
    let allow = XCUIApplication(bundleIdentifier: "com.apple.springboard").buttons["Allow Paste"]
    if allow.waitForExistence(timeout: 5) { allow.tap() }
    let file = app.descendants(matching: .any).matching(
      NSPredicate(format: "identifier BEGINSWITH 'file '")
    ).firstMatch
    see(file, "the picture on the new task's card")
    XCTAssertTrue(app.buttons["add it"].isHittable, "the picture hides Add")
    app.buttons["add it"].tap()
    XCTAssert(title.waitForNonExistence(timeout: 15), "quick add still open")
    let task = app.descendants(matching: .any)["open Paint the fence"].firstMatch
    see(task, "the task")
    task.tap()
    see(app.buttons["comment attach"], "its card")
    see(file, "the picture on its task")
  }

  /// A picture cropped, drawn on and blurred: on a new task's card, and once more on its task, each
  /// with Undo. Leaving asks first.
  // @feature:attachments.edit-picture
  // @feature:attachments.edit-picture-pinch
  @MainActor func testEditPicture() throws {
    let sheet = CGRect(x: 0, y: 0, width: 400, height: 300)
    UIPasteboard.general.image = UIGraphicsImageRenderer(bounds: sheet).image { on in
      UIColor.systemTeal.setFill()
      on.fill(sheet)
      ("Gate code 4711" as NSString).draw(
        at: CGPoint(x: 40, y: 120), withAttributes: [.font: UIFont.boldSystemFont(ofSize: 40)])
    }
    let app = launch("-demo", "YES", "-toast", "20")
    see(app.buttons["add"], "the plus")
    app.buttons["add"].tap()
    let title = app.field("new task")
    see(title, "a new task")
    title.enter("Fix the gate")
    app.buttons["more"].tap()
    see(app.buttons["Attach a file"], "Attach a file")
    app.buttons["Attach a file"].tap()
    see(app.buttons["Paste"], "Paste")
    app.buttons["Paste"].tap()
    let allow = XCUIApplication(bundleIdentifier: "com.apple.springboard").buttons["Allow Paste"]
    if allow.waitForExistence(timeout: 5) { allow.tap() }
    let file = app.descendants(matching: .any).matching(
      NSPredicate(format: "identifier BEGINSWITH 'file '")
    ).firstMatch
    see(file, "the picture on the new task's card")
    let canvas = app.any("picture canvas")
    let undone = app.buttons["picture undo"]
    func drag(_ x: Double, _ y: Double, to: (Double, Double)) {
      canvas.coordinate(withNormalizedOffset: CGVector(dx: x, dy: y)).press(
        forDuration: 0.05,
        thenDragTo: canvas.coordinate(withNormalizedOffset: CGVector(dx: to.0, dy: to.1)))
    }

    // Blurred, framed, looked at closely, saved.
    file.tap()
    see(app.buttons["picture edit"], "the picture on its own")
    look(1.5)
    app.buttons["picture edit"].tap()
    see(canvas, "its editor")
    app.buttons["picture draw"].tap()
    app.buttons["picture blur"].tap()
    XCTAssertFalse(undone.isEnabled, "something to undo before anything is drawn")
    drag(0.1, 0.42, to: (0.9, 0.58))
    XCTAssert(undone.isEnabled, "the blur isn't there")
    look(1)
    app.buttons["picture box"].tap()
    app.buttons["picture colour"].tap()
    see(app.buttons["Yellow"], "the colours")
    app.buttons["Yellow"].tap()
    app.buttons["picture width"].tap()
    drag(0.2, 0.4, to: (0.8, 0.6))
    app.buttons["picture undo"].tap()
    XCTAssert(app.buttons["picture redo"].isEnabled, "nothing to redo")
    app.buttons["picture redo"].tap()
    XCTAssertFalse(app.buttons["picture redo"].isEnabled, "redone, and still to redo")
    canvas.pinch(withScale: 2, velocity: 2)
    look(1)
    app.buttons["picture save"].tap()
    XCTAssert(canvas.waitForNonExistence(timeout: 15), "the editor is still open")
    // The task being written is still there, and says so.
    let undo = app.buttons["undo"]
    see(undo, "Picture edited, with Undo")
    XCTAssertEqual(title.value as? String, "Fix the gate")
    look(1)
    app.buttons["add it"].tap()
    XCTAssert(title.waitForNonExistence(timeout: 15), "quick add still open")

    // On its task: the edited one, cropped now.
    let task = app.descendants(matching: .any)["open Fix the gate"].firstMatch
    see(task, "the task")
    task.tap()
    see(app.buttons["comment attach"], "its card")
    see(file, "the picture on its task")
    let size = try self.size(of: file)
    file.tap()
    see(app.buttons["picture edit"], "the edited picture on its own")
    look(1.5)
    app.buttons["picture edit"].tap()
    see(canvas, "its editor")
    app.buttons["picture crop"].tap()
    app.buttons["picture aspect 1:1"].tap()
    app.buttons["picture rotate"].tap()
    see(app.buttons["picture reset"], "Reset, once it's cropped")
    look(1)
    app.buttons["picture cancel"].tap()
    see(app.buttons["Keep editing"], "Discard your edits?")
    app.buttons["Keep editing"].tap()
    app.buttons["picture save"].tapAtRest()
    XCTAssert(canvas.waitForNonExistence(timeout: 15), "the editor is still open")
    see(undo, "Picture edited, with Undo")
    XCTAssertNotEqual(file.value as? String, size, "it's still the picture before")
    look(1)
    undo.tap()
    let back = expectation(for: NSPredicate(format: "value == %@", size), evaluatedWith: file)
    wait(for: [back], timeout: 15)
    look(1)

    // Looked at, and closed.
    file.tap()
    let done = app.buttons["picture done"]
    see(done, "the picture on its own again")
    done.tap()
    XCTAssert(done.waitForNonExistence(timeout: 15), "the picture is still open")
    see(file, "the task's card again")
  }

  /// What a file's row says of it: its size, which comes a moment after the row.
  @MainActor func size(of file: XCUIElement) throws -> String {
    let there = expectation(for: NSPredicate(format: "value.length > 0"), evaluatedWith: file)
    wait(for: [there], timeout: 15)
    return try XCTUnwrap(file.value as? String)
  }

  /// The app is ended while a picture is drawn on: the next start offers it with what was drawn, and
  /// uploads nothing before it's told to.
  // @feature:attachments.edit-picture
  @MainActor func testPictureSurvivesARestart() throws {
    let sheet = CGRect(x: 0, y: 0, width: 400, height: 300)
    UIPasteboard.general.image = UIGraphicsImageRenderer(bounds: sheet).image { on in
      UIColor.systemTeal.setFill()
      on.fill(sheet)
    }
    var app = launch()
    let start = app.buttons["get started"]
    if start.waitForExistence(timeout: 10) { start.tap() }
    let title = "Fence \(Int.random(in: 1000...9999))"
    see(app.tabBars.buttons["Today"], "the tabs")
    app.tabBars.buttons["Today"].tap()
    see(app.buttons["add"].firstMatch, "Today")
    app.buttons["add"].firstMatch.tap()
    see(app.field("new task"), "quick add")
    app.field("new task").enter(title)
    app.field("new task").typeText("\n")
    /// Its card, and the one file on it.
    func open(_ app: XCUIApplication) -> XCUIElement {
      let row = app.descendants(matching: .any)["open \(title)"].firstMatch
      see(row, "the task", 30)
      row.tap()
      see(app.buttons["comment attach"], "its card")
      return app.descendants(matching: .any).matching(
        NSPredicate(format: "identifier BEGINSWITH 'file '")
      ).firstMatch
    }
    var file = open(app)
    app.buttons["more"].tap()
    // The comment's paperclip is called the same.
    let ways = app.buttons.matching(
      NSPredicate(format: "label == 'Attach a file' AND identifier != 'comment attach'")
    ).firstMatch
    see(ways, "Attach a file")
    ways.tap()
    see(app.buttons["Paste"], "Paste")
    app.buttons["Paste"].tap()
    let allow = XCUIApplication(bundleIdentifier: "com.apple.springboard").buttons["Allow Paste"]
    if allow.waitForExistence(timeout: 5) { allow.tap() }
    see(file, "the picture on its task")
    let size = try self.size(of: file)

    file.tap()
    see(app.buttons["picture edit"], "the picture on its own")
    app.buttons["picture edit"].tap()
    let canvas = app.any("picture canvas")
    see(canvas, "its editor")
    app.buttons["picture draw"].tap()
    canvas.coordinate(withNormalizedOffset: CGVector(dx: 0.2, dy: 0.4)).press(
      forDuration: 0.05,
      thenDragTo: canvas.coordinate(withNormalizedOffset: CGVector(dx: 0.8, dy: 0.6)))
    XCTAssert(app.buttons["picture undo"].isEnabled, "nothing is drawn")
    // Kept once the finger is up, away from the screen's work.
    look(3)
    app.terminate()

    app = launch()
    file = open(app)
    see(file, "the picture after a restart")
    XCTAssertEqual(try self.size(of: file), size, "it was replaced without being asked")
    let again = app.buttons["Try again"]
    see(again, "the drawn-on picture is offered", 30)
    look(1)
    again.tap()
    let other = expectation(
      for: NSPredicate(format: "value.length > 0 AND value != %@", size), evaluatedWith: file)
    wait(for: [other], timeout: 15)
    XCTAssert(again.waitForNonExistence(timeout: 5), "it's still offered")
    look(1)
  }

  /// A sketch on a new task, drawn on once more on the task it became, with Undo; closed as it was,
  /// it's the same file.
  // @feature:attachments.drawing
  @MainActor func testDrawing() throws {
    let app = launch("-demo", "YES")
    let close = app.buttons["drawing close"]
    let page = app.webViews.firstMatch
    /// One line with the page's own pen: closing then saves.
    func draw(from: (Double, Double), to: (Double, Double)) {
      let pen = page.descendants(matching: .any)["Draw"].firstMatch
      see(pen, "the page's pen", 60)
      // It's found under the app's cover too, where a tap doesn't reach it and nobody sees it.
      XCTAssert(
        app.any("Loading the drawing").waitForNonExistence(timeout: 60), "the drawing is still loading")
      // The real one is hidden under its picture.
      pen.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
      page.coordinate(withNormalizedOffset: CGVector(dx: from.0, dy: from.1)).press(
        forDuration: 0.05,
        thenDragTo: page.coordinate(withNormalizedOffset: CGVector(dx: to.0, dy: to.1)))
      let drawn = expectation(
        for: NSPredicate(format: "label == %@", "Save and close"), evaluatedWith: close)
      wait(for: [drawn], timeout: 15)
      look(1)
    }
    see(app.buttons["add"], "the plus")
    app.buttons["add"].tap()
    let title = app.field("new task")
    see(title, "a new task")
    title.enter("Build a shed")
    app.buttons["more"].tap()
    see(app.buttons["Attach a file"], "Attach a file")
    app.buttons["Attach a file"].tap()
    see(app.buttons["Drawing"], "Drawing")
    app.buttons["Drawing"].tap()
    see(close, "the drawing")
    draw(from: (0.2, 0.4), to: (0.7, 0.6))
    close.tap()
    XCTAssert(close.waitForNonExistence(timeout: 20), "the drawing is still open")
    let file = app.descendants(matching: .any).matching(
      NSPredicate(format: "identifier BEGINSWITH 'file '")
    ).firstMatch
    see(file, "the drawing on the new task's card")
    XCTAssertEqual(title.value as? String, "Build a shed")
    look(1)
    app.buttons["add it"].tap()
    XCTAssert(title.waitForNonExistence(timeout: 15), "quick add still open")

    let task = app.descendants(matching: .any)["open Build a shed"].firstMatch
    see(task, "the task")
    task.tap()
    see(app.buttons["comment attach"], "its card")
    see(file, "the drawing on its task")
    let size = try self.size(of: file)
    // Only looked at: nothing to save, and nothing said.
    file.tap()
    see(page.descendants(matching: .any)["Draw"].firstMatch, "the drawing again", 60)
    XCTAssertEqual(close.label, "Close")
    close.tap()
    XCTAssert(close.waitForNonExistence(timeout: 20), "the drawing is still open")
    XCTAssertFalse(app.buttons["undo"].exists, "saved without a change")
    XCTAssertEqual(file.value as? String, size)

    file.tap()
    draw(from: (0.2, 0.7), to: (0.8, 0.45))
    draw(from: (0.2, 0.45), to: (0.8, 0.7))
    close.tap()
    XCTAssert(close.waitForNonExistence(timeout: 20), "the drawing is still open")
    let undo = app.buttons["undo"]
    see(undo, "Drawing saved, with Undo")
    XCTAssertNotEqual(file.value as? String, size, "it's still the drawing before")
    look(1)
    undo.tapAtRest()
    let back = expectation(for: NSPredicate(format: "value == %@", size), evaluatedWith: file)
    wait(for: [back], timeout: 15)
    look(1)
  }

  /// A saved filter of taps opens on its page; there it's changed, described, deleted and brought
  /// back.
  // @feature:views.saved-filters
  // @feature:notes.list-description
  @MainActor func testSavedFilter() {
    let app = launch("-demo", "YES", "-tab", "lists")
    /// In Browse, wherever its page is.
    func find(_ row: XCUIElement) {
      for _ in 0..<6 where !(row.exists && row.isHittable) { app.swipeUp() }
      for _ in 0..<6 where !(row.exists && row.isHittable) { app.swipeDown() }
    }
    see(app.buttons["new list"], "Browse")
    find(app.buttons["new filter"])
    app.buttons["new filter"].tap()
    let name = app.field("filter name")
    see(name, "the new filter")
    XCTAssertFalse(app.buttons["save filter"].isEnabled, "a filter without a name")
    name.enter("Urgent")
    app.buttons["filter icon"].tap()
    let search = app.textFields["icon search"]
    see(search, "the icons")
    search.tap()
    search.enter("sprout")
    see(app.buttons["sprout"], "the icon searched for")
    app.buttons["sprout"].tap()
    look(0.8)
    app.goBack()
    see(name, "the form again")
    app.buttons["filter priority 3"].tap()
    XCTAssert(app.buttons["filter priority 3"].isSelected, "High isn't chosen")
    look(1)
    app.buttons["save filter"].tap()
    let menu = app.buttons["page menu"]
    see(menu, "its page")
    see(app.any("Urgent"), "its name")
    look(1)

    menu.tap()
    app.buttons["edit filter"].tap()
    see(name, "its editor")
    XCTAssert(app.buttons["filter priority 3"].isSelected, "High isn't kept")
    let about = app.field("filter description")
    about.tap()
    about.enter("What can't wait")
    look(0.8)
    app.buttons["save filter"].tap()
    see(app.any("What can't wait"), "its description")
    look(1)

    menu.tap()
    app.buttons["delete filter"].tap()
    let row = app.buttons["filter Urgent"]
    see(app.buttons["undo"], "Undo")
    XCTAssertFalse(menu.exists, "still on the deleted filter's page")
    app.buttons["undo"].tapAtRest()
    find(row)
    see(row, "the filter after Undo")
  }

  /// Notes are written with their looks, and a box in them is ticked without editing them.
  // @feature:tasks.description
  @MainActor func testComposedNotes() {
    // What a keyboard is still putting together when the card closes is kept.
    var app = launch("-demo", "YES", "-card", "Water the plants", "-composing", "かな")
    func compose() {
      let notes = app.field("notes")
      see(notes, "the notes")
      notes.tap()
      expect(notes, "value CONTAINS %@", "かな", "the unfinished text")
    }
    func reopen() {
      app.buttons["close card"].tap()
      let row = app.any("open Water the plants")
      see(row, "the list")
      row.tap()
    }
    compose()
    look(1)
    reopen()
    see(app.any("かな"), "the notes, kept")
    look(1)

    // The notes change on another device meanwhile: both are there.
    app = launch(
      "-demo", "YES", "-card", "Water the plants", "-composing", "かな", "-elsewhere", "Ask Tom")
    compose()
    look(5)
    reopen()
    let both = app.descendants(matching: .any).matching(
      NSPredicate(format: "label CONTAINS %@ AND label CONTAINS %@", "かな", "Ask Tom")
    ).firstMatch
    see(both, "what was typed and what came")
    look(1)
  }

  // @feature:tasks.description
  @MainActor func testFormattedNotes() {
    let app = launch("-demo", "YES", "-card", "Water the plants")
    let notes = app.field("notes")
    see(notes, "the notes")
    notes.tap()
    // As it's typed: a list goes on with Return, and an empty item ends it.
    notes.typeText(
      "# Balcony\nTwice a week, *not* at noon.\n- [ ] Tomatoes\nBasil\n\n"
        + "> Ask Tom\n\n1. Fill the can\nWater")
    let written = "Balcony\nTwice a week, not at noon.\nTomatoes\nBasil\nAsk Tom\nFill the can\nWater"
    expect(notes, "value BEGINSWITH %@", written, "the notes as they look")
    let box = app.buttons["note box Tomatoes"]
    see(box, "the box while writing")
    look(1.5)
    box.tap()
    expect(box, "label == %@", "Reopen Tomatoes", "the box, ticked while writing")

    // A key goes back and forth again.
    app.typeKey("z", modifierFlags: .command)
    expect(box, "label == %@", "Complete Tomatoes", "undone")
    app.typeKey("z", modifierFlags: [.command, .shift])
    expect(box, "label == %@", "Reopen Tomatoes", "and done again")

    // Read again, it looks the same; and a table comes in from elsewhere.
    app.field("title").tap()
    see(app.any("Balcony"), "the heading without its sign")
    look(1.5)
    app.any("Water").firstMatch.tap()
    see(notes, "the notes again")
    UIPasteboard.general.string = "\n\n|Plant|Litres|\n|-|-:|\n|Tomatoes|2|\n|Basil|1|\n"
    app.typeKey("v", modifierFlags: .command)
    see(app.any("notes cell"), "the table while writing")
    // The line after it comes below all of its cells.
    let cells = app.textViews.matching(identifier: "notes cell").allElementsBoundByIndex
    let runs = app.textViews.matching(identifier: "notes").allElementsBoundByIndex
    XCTAssertEqual(cells.count, 6)
    XCTAssertLessThanOrEqual(
      cells.map(\.frame.maxY).max() ?? .infinity, (runs.map(\.frame.minY).max() ?? 0) + 1,
      "the table is cut off while writing")
    look(1.5)
    app.field("title").tap()
    see(app.any("note table"), "the table")
    look(1.5)

    // Kept.
    app.buttons["close card"].tap()
    let row = app.any("open Water the plants")
    see(row, "the list")
    row.tap()
    see(box, "the box again")
    XCTAssertEqual(box.label, "Reopen Tomatoes")
    box.tap()
    expect(box, "label == %@", "Complete Tomatoes", "the box, ticked while reading")
    look(1.5)
  }

  @MainActor private func expect(
    _ element: XCUIElement, _ format: String, _ value: String, _ what: String
  ) {
    let there = XCTNSPredicateExpectation(predicate: .init(format: format, value), object: element)
    XCTAssertEqual(
      XCTWaiter().wait(for: [there], timeout: 40), .completed,
      "\(what): \(element.exists ? "\(element.label) \(element.value ?? "")" : "not there")")
  }

  @MainActor private func tile(of file: URL) -> XCUIElement {
    let app = launch(
      "-demo", "YES", "-card", "Water the plants", "-attach", file.path, "-owntiles", "YES")
    let tile = app.descendants(matching: .any)["file \(file.lastPathComponent)"].firstMatch
    see(tile, "\(file.lastPathComponent) on its task")
    return tile
  }

  /// A tile shows its picture (`SharingPage.leak`), and not the sign for one.
  @MainActor private func shows(_ tile: XCUIElement) {
    var blue = 0.0
    for _ in 0..<15 {
      blue = Self.blueness(tile.screenshot().image)
      if blue > 0.03 { break }
      look(1)
    }
    XCTAssertGreaterThan(blue, 0.03, "the tile shows no picture")
  }

  /// How much more blue than red there is in all of a picture, 0 to 1: grey has none.
  @MainActor private static func blueness(_ image: UIImage) -> Double {
    guard let cg = image.cgImage else { return 0 }
    var pixel = [UInt8](repeating: 0, count: 4)
    let drawn = pixel.withUnsafeMutableBytes { bytes in
      guard
        let one = CGContext(
          data: bytes.baseAddress, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4,
          space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
      else { return false }
      one.interpolationQuality = .high
      one.draw(cg, in: CGRect(x: 0, y: 0, width: 1, height: 1))
      return true
    }
    return drawn ? (Double(pixel[2]) - Double(pixel[0])) / 255 : 0
  }

  /// With what there was instead, when another app's screen isn't as it was.
  @MainActor private func seeIn(_ other: XCUIApplication, _ e: XCUIElement, _ what: String) {
    if !e.waitForExistence(timeout: 15) { XCTFail("not there: \(what)\n\(other.debugDescription)") }
  }

  /// Picks Ensydo in the share sheet `other` has open.
  @MainActor private func shareToEnsydo(_ other: XCUIApplication) {
    let ours = other.descendants(matching: .any).matching(
      NSPredicate(format: "label == 'Ensydo' AND elementType IN {%d, %d}",
        XCUIElement.ElementType.cell.rawValue, XCUIElement.ElementType.button.rawValue)).firstMatch
    // iOS fills the sheet from a process of its own, which starts slowly the first time.
    let filled = other.otherElements["ActivityListView"].cells.firstMatch
    if !filled.waitForExistence(timeout: 90) {
      XCTFail("the share sheet stayed empty\n\(other.debugDescription)")
    }
    seeIn(other, ours, "Ensydo in the share sheet")
    look(1)
    ours.tap()
  }

  // @feature:habits.sidebar
  @MainActor func testRoutineLayers() {
    let app = launch("-demo", "YES", "-routines", "YES", "-tab", "routines")
    let smoking = app.descendants(matching: .any)["open Smoking"].firstMatch
    let stretch = app.descendants(matching: .any)["open Stretch"].firstMatch
    see(smoking, "the routines")
    func sheet(open: Bool) {
      if open {
        app.buttons["routine layers"].tap()
        see(app.any("layer kind:avoid"), "the kinds")
      } else {
        // Above it, and below the status bar, which takes no taps for the page.
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.12)).tap()
        XCTAssert(app.any("layer kind:avoid").waitForNonExistence(timeout: 10), "still open")
      }
      look(1)
    }
    sheet(open: true)
    app.any("layer kind:avoid").tap()
    see(app.buttons["Show all"], "that something is hidden")
    sheet(open: false)
    XCTAssert(smoking.waitForNonExistence(timeout: 10), "a hidden kind still shows")
    see(app.staticTexts["3 of 4 routines"], "how many show")

    // Soloed, only it shows.
    sheet(open: true)
    app.buttons["solo kind:avoid"].tap()
    XCTAssert(
      app.buttons["solo kind:avoid"].wait(for: \.isSelected, toEqual: true, timeout: 10), "no solo")
    sheet(open: false)
    see(smoking, "the soloed one")
    XCTAssert(stretch.waitForNonExistence(timeout: 10), "the others still show")

    sheet(open: true)
    app.buttons["Show all"].tap()
    see(app.buttons["Hide all"], "that nothing is hidden")
    app.buttons["Hide all"].tap()
    see(app.buttons["Show all"], "that all are hidden")
    sheet(open: false)
    see(app.staticTexts["All routines are hidden"], "why the page is empty")
    sheet(open: true)
    app.buttons["Show all"].tap()
    see(app.buttons["Hide all"], "that nothing is hidden")
    sheet(open: false)
    see(stretch, "all of them again")
    see(smoking, "all of them again")
  }

  // @feature:calendar.layers
  @MainActor func testCalendarLayers() {
    let app = launch("-demo", "YES", "-tab", "upcoming")
    see(app.segment("3 days"), "the views")
    app.segment("3 days").tap()
    let task = app.buttons["Update the client on the timeline"].firstMatch
    see(task, "the task of Work")
    app.buttons["page menu"].tap()
    app.buttons["calendar layers"].tap()
    let work = app.descendants(matching: .any).matching(
      NSPredicate(format: "identifier BEGINSWITH 'layer list:' AND label == 'Work'")).firstMatch
    see(work, "Work among the lists")
    look(1.5)
    func sheet(closed: Bool) {
      if closed {
        // Above it, and below the status bar, which takes no taps for the page.
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.2)).tap()
        XCTAssert(app.buttons["Show all"].waitForNonExistence(timeout: 10), "the sheet is still open")
      } else {
        app.buttons["page menu"].tap()
        app.buttons["calendar layers"].tap()
        see(work, "Work")
      }
    }
    work.tap()
    see(app.buttons["Show all"], "that something is hidden")
    look(1)
    sheet(closed: true)
    XCTAssert(task.waitForNonExistence(timeout: 10), "a hidden list's task still shows")
    sheet(closed: false)
    app.buttons["Show all"].tap()
    see(app.buttons["Hide all"], "that nothing is hidden")
    // Only this one, from what a hold offers.
    work.press(forDuration: 1.2)
    see(app.buttons["Show only this"], "what a hold offers")
    look(1)
    app.buttons["Show only this"].tap()
    see(app.buttons["Show all"], "that the others are hidden")
    look(1)
    sheet(closed: true)
    see(task, "the task of the only list shown")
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
      start.drag(title, to: end)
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

    // Sorted by title a task has no other place in its section: let go elsewhere, it goes back.
    app.buttons["list menu"].tap()
    app.buttons["view options"].tap()
    see(app.buttons["view sort"], "the view options")
    app.buttons["view sort"].tap()
    app.buttons["Title"].tap()
    closeOptions(app)
    let coffee = app.buttons["check Coffee beans"]
    XCTAssertLessThan(coffee.frame.minY, milk.frame.minY, "it isn't sorted by title")
    drag("Coffee beans", to: milk.frame.maxY + 4)
    XCTAssertLessThan(coffee.frame.minY, milk.frame.minY, "it didn't go back")

    // Nor does the empty room under the last one move anything.
    func order() -> [String] {
      ["Coffee beans", "Oat milk", "Sourdough", "Basil"].map { ($0, app.buttons["check \($0)"].frame.minY) }
        .sorted { $0.1 < $1.1 }.map(\.0)
    }
    let before = order()
    let room = app.coordinate(withNormalizedOffset: .zero)
      .withOffset(CGVector(dx: 120, dy: basil.frame.maxY + 40))
    let up = milk.frame.maxY - basil.frame.maxY - 36
    room.drag("the empty room", to: room.withOffset(CGVector(dx: 0, dy: up)))
    look(2.5)
    XCTAssertEqual(order(), before, "the empty room moved something")
  }

  // @feature:tasks.drag-reorder
  @MainActor func testDraggingToAnotherPart() {
    func drag(_ title: String, to other: String, in app: XCUIApplication) {
      let (row, end) = (app.any("open \(title)"), app.any("open \(other)"))
      let start = row.coordinate(withNormalizedOffset: CGVector(dx: 0.3, dy: 0.5))
      start.drag(
        title, to: start.withOffset(CGVector(dx: 0, dy: end.frame.midY - row.frame.midY)), list: false)
      look(2.5)
    }
    let app = launch("-demo", "YES", "-tab", "today", "-toast", "30")
    let (plants, evening) = (app.any("open Water the plants"), app.staticTexts["This Evening"].firstMatch)
    see(plants, "Today")
    for _ in 0..<4 where !app.any("open Call Grandma").isHittable { app.swipeUp(velocity: .slow) }
    look(1)
    XCTAssertLessThan(plants.frame.minY, evening.frame.minY)
    drag("Water the plants", to: "Call Grandma", in: app)
    XCTAssertGreaterThan(plants.frame.minY, evening.frame.minY, "it isn't this evening's")
    see(app.staticTexts["Moved to This Evening"], "what the drop did")
    app.buttons["undo"].tap()
    look(2)
    XCTAssertLessThan(plants.frame.minY, evening.frame.minY, "Undo left it in the evening")

    // Held for its menu only, it doesn't keep the plus from the list afterwards.
    plants.press(forDuration: 1.2)
    let menu = app.buttons["Delete"].firstMatch
    see(menu, "its menu")
    app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.08)).tap()
    XCTAssert(menu.waitForNonExistence(timeout: 10), "the menu stayed")
    look(1)
    app.buttons["add"].coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).drag(
      "the plus", to: plants.coordinate(withNormalizedOffset: CGVector(dx: 0.4, dy: 0.1)), list: false)
    see(app.field("new task"), "the new task where the plus was let go")

    // Beside its sheet, which closes it.
    app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.08)).tap()
    XCTAssert(app.field("new task").waitForNonExistence(timeout: 10), "the new task stayed")

    app.tabBars.buttons["Upcoming"].tap()
    let (dentist, books) = (app.any("open Dentist"), app.any("open Return the library books"))
    see(dentist, "Upcoming")
    for _ in 0..<4 where !books.isHittable { app.swipeUp(velocity: .slow) }
    look(1)
    let moving = app.any("open Fix the bike light")
    XCTAssertLessThan(moving.frame.minY, books.frame.minY)
    // Let go on its own day, nothing changes, and the next drag works.
    let was = dentist.frame.minY
    drag("Dentist", to: "Fix the bike light", in: app)
    XCTAssertEqual(dentist.frame.minY, was, accuracy: 2, "let go on its own day, the page changed")
    drag("Dentist", to: "Return the library books", in: app)
    XCTAssertGreaterThan(dentist.frame.minY, moving.frame.minY, "it's still tomorrow's")
    look(1)
  }

  // @feature:views.browse-favourites
  // @feature:views.anytime
  // @feature:views.someday
  @MainActor func testFavourites() {
    let app = launch("-demo", "YES", "-tab", "lists")
    func back() { app.goBack() }
    see(app.buttons["favourites add"], "the way to the first one")
    app.buttons["favourites add"].tap()
    for name in ["Anytime", "Groceries"] {
      let place = app.buttons["place \(name)"]
      see(place, name)
      for _ in 0..<6 where !place.isHittable { app.swipeUp() }
      place.tap()
      XCTAssert(place.wait(for: \.isSelected, toEqual: true, timeout: 10), "\(name) has no star")
    }
    look(1)
    back()

    let anytime = app.buttons["favourite Anytime"]
    see(anytime, "the favourite in Browse")
    XCTAssertLessThan(anytime.frame.minX, app.buttons["favourite Groceries"].frame.minX)
    look(1)
    anytime.tap()
    see(app.staticTexts["Everything you can do whenever it suits you"], "Anytime's page")
    look(1)
    back()

    // Held, it can open something else.
    see(anytime, "Browse again")
    anytime.press(forDuration: 1.2)
    see(app.buttons["Change"], "its menu")
    app.buttons["Change"].tap()
    see(app.buttons["place Someday"], "what else it can open")
    look(1)
    app.buttons["place Someday"].tap()
    see(app.buttons["favourite Someday"], "Someday in its place")
    XCTAssertFalse(anytime.exists, "Anytime is still there")
    app.buttons["favourite Someday"].tap()
    see(app.staticTexts["Ideas and plans for later"], "Someday's page")
    look(1)
  }

  // @feature:notes.view
  // @feature:notes.add
  @MainActor func testNotes() {
    let app = launch("-demo", "YES", "-tab", "notes")
    see(app.staticTexts["All your notes in one place"], "the Notes page")
    look(1)
    app.buttons["add note"].tap()
    let title = app.field("title")
    see(title, "the new note's card")
    XCTAssertFalse(app.buttons["Complete"].exists, "a note can't be ticked")
    look(1)
    app.swipeDown(velocity: .fast)
    see(app.staticTexts["This week"], "its heading")
    look(1)
  }

  // @feature:notes.notebook
  // @feature:views.layout-switch
  @MainActor func testNotebook() {
    let app = launch("-demo", "YES", "-tab", "lists")
    see(app.buttons["new list"], "Browse")
    app.buttons["new list"].tap()
    let name = app.textFields["list name"]
    see(name, "the new list")
    name.tap()
    name.enter("Ideas")
    app.segment("Notebook").tap()
    look(1)
    app.buttons["save list"].tap()
    see(app.staticTexts["No notes yet"], "the empty notebook")
    look(1)

    // + makes a note at once, which stays one.
    app.buttons["add note"].tap()
    let title = app.field("title")
    see(title, "the new note's card")
    XCTAssertFalse(app.buttons["Complete"].exists, "a note can't be ticked")
    app.buttons["close card"].tap()
    let note = app.descendants(matching: .any).matching(
      NSPredicate(format: "identifier BEGINSWITH 'open New note'")
    ).firstMatch
    see(note, "its row")
    look(1)
    note.press(forDuration: 1)
    see(app.buttons["Duplicate"].firstMatch, "what can be done with it")
    XCTAssertFalse(app.buttons["Turn into a task"].exists, "a notebook's note can be a task")
    app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.95)).tap()

    // As a list it takes tasks again.
    app.buttons["list menu"].tap()
    XCTAssertFalse(app.buttons["Add section"].exists, "a notebook can get a section")
    app.buttons["view options"].tap()
    see(app.segment("Notebook"), "the layouts")
    look(1)
    app.segment("List").tap()
    look(1)
    closeOptions(app)
    see(app.buttons["add"], "that tasks can be added")
    look(1)
  }

  // @feature:tasks.add-hold-menu
  // @feature:views.kind-filter
  @MainActor func testHoldingAdd() {
    let app = launch("-demo", "YES", "-list", "Groceries")
    // Today has a plus too, and shows first.
    see(app.descendants(matching: .any)["open Oat milk"].firstMatch, "the list")
    app.buttons["add"].press(forDuration: 1)
    see(app.buttons["Section"], "what can be added")
    look(1)
    app.buttons["Note"].tap()
    see(app.field("title"), "the new note's card")
    XCTAssertFalse(app.buttons["Complete"].exists, "a note can't be ticked")

    // With a note in it the list has two kinds: only its notes, then all again.
    app.buttons["close card"].tap()
    let kinds = app.buttons["kind filter"]
    see(kinds, "the kinds to choose from")
    kinds.tap()
    see(app.buttons["only note"], "the kinds")
    app.buttons["only note"].tap()
    look(1)
    closeSheet(app, "Types")
    let milk = app.descendants(matching: .any)["open Oat milk"].firstMatch
    XCTAssertTrue(milk.waitForNonExistence(timeout: 15), "a task still shows")
    XCTAssertEqual(kinds.label, "Notes only")
    look(1)
    app.buttons["reset filter"].tap()
    see(milk, "the tasks again")
  }

  // @feature:tasks.add-drag-plus
  @MainActor func testDraggingThePlus() {
    let app = launch("-demo", "YES", "-list", "Groceries")
    let milk = app.descendants(matching: .any)["open Oat milk"].firstMatch
    let basil = app.descendants(matching: .any)["open Basil"].firstMatch
    see(milk, "the list")
    look(1)
    func drag(in app: XCUIApplication, to end: XCUICoordinate, list: Bool) {
      app.buttons["add"].coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
        .drag("the plus", to: end, list: list)
    }
    func add(_ title: String, in app: XCUIApplication) {
      let field = app.field("new task")
      see(field, "the new task's sheet")
      look(1)
      field.enter(title)
      field.typeText("\n")
    }

    // Above the last one of the list.
    let last = milk.frame.minY < basil.frame.minY ? basil : milk
    drag(in: app, to: last.coordinate(withNormalizedOffset: CGVector(dx: 0.4, dy: 0.1)), list: true)
    add("Rye bread", in: app)
    let bread = app.descendants(matching: .any)["open Rye bread"].firstMatch
    see(bread, "the new task")
    look(1)
    XCTAssertLessThan(bread.frame.minY, last.frame.minY, "it isn't where the plus was let go")

    // Onto an hour of the calendar: the sheet has that time.
    app.terminate()
    let days = launch("-demo", "YES", "-tab", "upcoming")
    see(days.segment("3 days"), "the views")
    days.segment("3 days").tap()
    let hours = days.scrollViews["hours"]
    see(hours, "the hours")
    look(1)
    let spot = hours.coordinate(withNormalizedOffset: CGVector(dx: 0.3, dy: 0.4))
    drag(in: days, to: spot, list: false)
    add("Buy stamps", in: days)
    let stamps = days.buttons["Buy stamps"].firstMatch
    see(stamps, "the new task on its day")
    look(1)
    XCTAssertEqual(stamps.frame.minY, spot.screenPoint.y, accuracy: 14, "it's at another time")
  }

  // @feature:onboarding.plus-drag-demo
  @MainActor func testThePlusShowsItsDrag() {
    // The third tap is still to come.
    let app = launch("-demo", "YES", "-list", "Groceries", "-add-demo", "2", "-plusstays", "60")
    let plus = app.buttons["add"]
    see(plus, "the list")
    look(1)
    let home = plus.frame
    plus.tap()
    let field = app.field("new task")
    see(field, "the new task's sheet")
    field.enter("Rye bread")
    field.typeText("\n")
    // Its frame reaches from where it is to its place, which stays its own.
    let up = XCTNSPredicateExpectation(
      predicate: NSPredicate { _, _ in plus.exists && plus.frame.minY < home.minY - 200 }, object: nil)
    XCTAssertEqual(XCTWaiter.wait(for: [up], timeout: 30), .completed, "it didn't go up")
    look(1)
    // Touched there it goes back, and adds nothing.
    plus.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0))
      .withOffset(CGVector(dx: 0, dy: home.height / 2)).tap()
    let back = XCTNSPredicateExpectation(
      predicate: NSPredicate { _, _ in abs(plus.frame.minY - home.minY) < 2 }, object: nil)
    XCTAssertEqual(XCTWaiter.wait(for: [back], timeout: 15), .completed, "it didn't go back")
    XCTAssertFalse(field.exists, "it opened the new task's sheet")
    look(1)

    // Tapped where it stood, it's the plus that is meant, not the row there now.
    app.terminate()
    app.start()
    see(plus, "the list")
    look(1)
    let place = app.coordinate(withNormalizedOffset: .zero)
      .withOffset(CGVector(dx: plus.frame.midX, dy: plus.frame.midY))
    plus.tap()
    see(field, "the new task's sheet")
    field.enter("Oat milk")
    field.typeText("\n")
    let again = XCTNSPredicateExpectation(
      predicate: NSPredicate { _, _ in plus.exists && plus.frame.minY < home.minY - 200 }, object: nil)
    XCTAssertEqual(XCTWaiter.wait(for: [again], timeout: 30), .completed, "it didn't go up again")
    place.tap()
    see(field, "the new task's sheet, from the plus' own place")
  }

  // @feature:tasks.add-drag-plus
  @MainActor func testDraggingThePlusAmongRoutines() {
    let app = launch("-demo", "YES", "-routines", "YES")
    func drag(_ plus: String, to end: XCUICoordinate) {
      app.buttons[plus].coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
        .drag("the plus of routines", to: end, list: false)
    }
    func add(_ name: String) {
      let field = app.textFields["routine name"]
      see(field, "the new routine's sheet")
      look(1)
      field.enter(name)
      app.buttons["save routine"].tap()
    }

    // Between two of Today's circles.
    let read = app.buttons["check Read"]
    see(read, "the routines on Today")
    look(1.5)
    drag("add", to: read.coordinate(withNormalizedOffset: CGVector(dx: 0.1, dy: 0.5)))
    add("Vitamins")
    let vitamins = app.buttons["check Vitamins"]
    see(vitamins, "the new circle")
    look(1)
    XCTAssertLessThan(vitamins.frame.minX, read.frame.minX, "it isn't before the one it was let go at")
    XCTAssertGreaterThan(vitamins.frame.minX, app.buttons["check Stretch"].frame.minX, "it's the first")

    // Between two rows of the Routines page.
    app.buttons["routines-all"].tap()
    let row = app.any("open Read")
    see(row, "the Routines page")
    look(1.5)
    drag("add routine", to: row.coordinate(withNormalizedOffset: CGVector(dx: 0.4, dy: 0.1)))
    add("Yoga")
    let yoga = app.any("open Yoga")
    see(yoga, "the new row")
    look(1)
    XCTAssertLessThan(yoga.frame.minY, row.frame.minY, "it isn't above the one it was let go at")
    XCTAssertGreaterThan(yoga.frame.minY, app.any("open Vitamins").frame.minY, "it's too far up")

    // Between two cards that stand side by side.
    app.segment("Month").tap()
    let card = app.any("open Read")
    see(card, "the cards")
    look(1.5)
    let place = card.frame
    drag("add routine", to: card.coordinate(withNormalizedOffset: CGVector(dx: 0.1, dy: 0.5)))
    add("Piano")
    let piano = app.any("open Piano")
    see(piano, "the new card")
    look(1)
    XCTAssertEqual(piano.frame.minX, place.minX, accuracy: 4, "it isn't where it was let go")
    XCTAssertEqual(piano.frame.minY, place.minY, accuracy: 4, "it isn't where it was let go")
  }

  // @feature:views.smart-board
  @MainActor func testTodayAsABoard() {
    let app = launch("-demo", "YES")
    see(app.buttons["page menu"], "Today")
    app.buttons["page menu"].tap()
    app.buttons["view options"].tap()
    let board = app.buttons["Board"].firstMatch
    see(board, "the layouts")
    board.tap()
    see(app.switches["Cards"].firstMatch, "that it can have cards")
    app.switches["Cards"].firstMatch.switches.firstMatch.tap()
    closeOptions(app)
    let columns = app.descendants(matching: .any)
      .matching(NSPredicate(format: "identifier BEGINSWITH 'column '"))
    see(columns.firstMatch, "the columns")
    look(1)
    app.swipeLeft()
    look(1)
    XCTAssert(columns.count > 1, "there's one column only")
  }

  // @feature:board.columns
  // @feature:board.phone-swipe-columns
  // @feature:board.add-card
  // @feature:views.layout-switch
  @MainActor func testBoard() {
    let app = launch("-demo", "YES", "-list", "Groceries")
    let milk = app.descendants(matching: .any)["open Oat milk"].firstMatch
    see(milk, "the list")
    app.buttons["list menu"].tap()
    app.buttons["view options"].tap()
    let board = app.buttons["Board"].firstMatch
    see(board, "the layouts")
    look(1)
    board.tap()
    see(app.switches["Cards"].firstMatch, "that it can have cards")
    app.switches["Cards"].firstMatch.switches.firstMatch.tap()
    look(1)
    closeOptions(app)
    see(app.descendants(matching: .any)["column noSection"].firstMatch, "the tasks without a section")

    // A second column, a swipe away; + adds to it.
    app.swipeLeft()
    let add = app.buttons["add column"]
    see(add, "that a section can be added")
    add.tap()
    let name = app.alerts.textFields.firstMatch
    see(name, "the section's name")
    name.enter("Market")
    app.alerts.buttons["Add"].tap()
    let market = app.descendants(matching: .any)["section Market"].firstMatch
    see(market, "the new column")
    look(1)
    // It's the column's menu, at its right edge: swiped only while that's outside the screen.
    if market.frame.midX > app.frame.maxX { app.swipeLeft() }
    app.buttons["add"].tap()
    app.field("new task").enter("Peaches")
    app.field("new task").typeText("\n")
    look(1)
    let peaches = app.descendants(matching: .any)["open Peaches"].firstMatch
    see(peaches, "the new task")
    look(1)
    XCTAssertLessThan(
      abs(peaches.frame.minX - market.frame.minX), app.frame.width, "it isn't in the column")

    // Held, it goes out of the section without being dragged.
    // @feature:tasks.move
    peaches.press(forDuration: 1.2)
    let section = app.buttons["Section"].firstMatch
    see(section, "its menu")
    let none = app.buttons["No section"].firstMatch
    choose(section) { none.waitForExistence(timeout: 15) }
    see(none, "the sections")
    look(1)
    choose(none) { none.waitForNonExistence(timeout: 15) }
    look(1)
    XCTAssert(
      !peaches.exists || abs(peaches.frame.minX - market.frame.minX) > app.frame.width / 2,
      "it's still in the section")
    app.swipeRight()
    see(peaches, "the task without a section")

    // @feature:board.open-card
    look(1)
    peaches.tap()
    see(app.buttons["close card"], "the card's sheet")
    look(1)
    app.buttons["close card"].tap()
    see(peaches, "the board again")
  }

  /// Taps a line of a held task's menu, once more if nothing came of it. While that menu is open iOS
  /// keeps an animation of its own paused, so a test waits a minute before each tap, and once in eight
  /// runs the simulator then lost the tap: sent to the right place, and the menu didn't move.
  @MainActor private func choose(_ line: XCUIElement, _ took: () -> Bool) {
    line.tap()
    if took() { return }
    print("TAP LOST: the menu didn't take it, tapping once more")
    line.tap()
  }

  // @feature:tasks.context-menu
  @MainActor func testHoldingATask() {
    // Where rows can't be dragged: elsewhere a test waits a minute before each touch while this menu
    // is open. testMenuWhileTheRowsMove and testBoard choose in one that can.
    let app = launch("-demo", "YES", "-tag", "client")
    let slides = app.descendants(matching: .any)["open Slides for the client presentation"].firstMatch
    see(slides, "the tag's page")
    slides.press(forDuration: 1.2)
    let priority = app.buttons["Priority"].firstMatch
    see(priority, "its menu")
    look(1)
    let high = app.buttons["High"].firstMatch
    choose(priority) { high.waitForExistence(timeout: 15) }
    see(high, "the priorities")
    choose(high) { high.waitForNonExistence(timeout: 15) }
    look(1)
    let box = app.buttons["check Slides for the client presentation"]
    XCTAssert((box.value as? String)?.hasPrefix("High") == true, "it has no priority")

    // Its dates, without its card.
    slides.press(forDuration: 1.2)
    let when = app.buttons["When"].firstMatch
    see(when, "its menu again")
    let tomorrow = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Tomorrow'")).firstMatch
    choose(when) { tomorrow.waitForExistence(timeout: 15) }
    see(tomorrow, "the days")
    look(1)
    tomorrow.tap()
    look(1)
  }

  /// A choice in a menu counts, also when the page behind it is drawn again while the finger is on it.
  @MainActor func testMenuWhileThePageChanges() {
    let app = launch("-demo", "YES", "-list", "Groceries", "-stir", "YES", "-toast", "1")
    see(app.descendants(matching: .any)["open Oat milk"].firstMatch, "the list")
    func choose(_ name: String, _ hold: TimeInterval, open: () -> Void) {
      open()
      let item = app.buttons[name]
      see(item, name)
      look(0.6)
      let spot = item.coordinate(withNormalizedOffset: .init(dx: 0.5, dy: 0.5))
      if hold == 0 { spot.tap() } else { spot.press(forDuration: hold) }
      let took = item.waitForNonExistence(timeout: 5)
      Touch.tell("\(name), held \(hold) s, taken \(took)", Touch.all.last)
      XCTAssert(took, "\(name), held \(hold) s, wasn't taken")
      look(0.6)
    }
    for hold in [0, 0.25] {
      choose("Save as template", hold) { app.buttons["list menu"].tap() }
    }
  }

  /// A choice in a task's menu is that task's, once, also when the rows move while the finger is on it.
  @MainActor func testMenuWhileTheRowsMove() {
    let app = launch("-demo", "YES", "-list", "Groceries", "-stirrows", "YES", "-toast", "1")
    func rows(_ title: String) -> XCUIElementQuery {
      app.descendants(matching: .any).matching(identifier: "open \(title)")
    }
    let milk = rows("Oat milk").firstMatch
    let basil = rows("Basil").firstMatch
    see(milk, "the list")
    see(basil, "its last task")
    let others = ["Coffee beans", "Sourdough", "Basil"]
    let one = rows("Oat milk").count
    let before = others.map { rows($0).count }
    XCTAssert(milk.frame.minY < basil.frame.minY, "Basil isn't below")

    milk.press(forDuration: 1.2)
    let item = app.buttons["Duplicate"]
    see(item, "Duplicate")
    look(0.6)
    item.coordinate(withNormalizedOffset: .init(dx: 0.5, dy: 0.5)).press(forDuration: 0.4)
    XCTAssert(item.waitForNonExistence(timeout: 5), "Duplicate wasn't taken")
    // Long enough for a second one to show too.
    look(3)
    XCTAssert(basil.frame.minY < milk.frame.minY, "the rows didn't move")
    XCTAssertEqual(rows("Oat milk").count, 2 * one, "not one copy")
    XCTAssertEqual(others.map { rows($0).count }, before, "another task was copied")
  }

  // @feature:history.completed
  // @feature:history.archive
  // @feature:history.trash
  @MainActor func testHistory() {
    let app = launch("-demo", "YES", "-list", "Groceries", "-slowtoast", "YES")
    func past(_ name: String) -> XCUIElement {
      app.descendants(matching: .any)["past \(name)"].firstMatch
    }
    /// From the end of Browse.
    func go(_ place: String) {
      let row = app.buttons["place \(place)"]
      for _ in 0..<6 where !row.isHittable { app.swipeUp() }
      row.tap()
    }
    func back() { app.goBack() }

    // One done, one deleted; later the list is put away.
    see(app.buttons["check Basil"], "the list")
    app.buttons["check Basil"].tap()
    XCTAssert(app.buttons["check Basil"].waitForNonExistence(timeout: 15), "still open")
    let milk = app.descendants(matching: .any)["open Oat milk"].firstMatch
    milk.swipeLeft()
    app.buttons["Delete"].tap()
    XCTAssert(milk.waitForNonExistence(timeout: 15), "still there")
    back()

    // @feature:history.activity
    go("activity")
    see(app.descendants(matching: .any)["open Basil"].firstMatch, "what happened")
    look(1)
    app.field("activity search").tap()
    app.field("activity search").enter("Nothing like it")
    see(app.staticTexts["Nothing matches these filters."], "what it's narrowed to")
    app.buttons["clear filters"].tap()
    see(app.descendants(matching: .any)["open Basil"].firstMatch, "all of it again")

    // @feature:history.trash-note
    // The deleted one opens too, and says where it is; Restore brings it back to its list.
    let there = app.descendants(matching: .any)["open Oat milk"].firstMatch
    for _ in 0..<4 where !(there.exists && there.isHittable) { app.swipeUp() }
    there.tap()
    let note = app.staticTexts["in the trash"]
    see(note, "that it's in the trash")
    XCTAssertEqual(note.label, "This task is in the trash")
    look(1)
    app.buttons["restore"].tap()
    XCTAssert(note.waitForNonExistence(timeout: 15), "still in the trash")
    // Deleted from its card, it closes without saying so.
    app.buttons["more"].tap()
    let delete = app.buttons["Delete"].firstMatch
    see(delete, "the card's menu")
    delete.tap()
    XCTAssertFalse(note.waitForExistence(timeout: 1), "it says so as it closes")
    XCTAssert(app.buttons["close card"].waitForNonExistence(timeout: 15), "the card stays")
    back()

    // Before its list is archived: Completed has only the tasks of lists still in use.
    go("completed")
    see(app.descendants(matching: .any)["open Basil"].firstMatch, "what was done")
    look(1)
    app.descendants(matching: .any)["day 0"].firstMatch.tap()
    XCTAssert(
      app.descendants(matching: .any)["open Basil"].firstMatch.waitForNonExistence(timeout: 15),
      "the day doesn't fold")
    look(0.8)
    back()

    let list = app.buttons["list Groceries"]
    for _ in 0..<6 where !(list.exists && list.isHittable) { app.swipeDown() }
    list.tap()
    see(app.buttons["list menu"], "the list again")
    app.buttons["list menu"].tap()
    app.buttons["Archive"].tap()
    see(app.buttons["new list"], "Browse, scrolled as it was")
    go("archive")
    see(past("Groceries"), "the archived list")
    look(1)
    app.buttons["restore Groceries"].tap()
    let restored = Date()
    XCTAssert(past("Groceries").waitForNonExistence(timeout: 15), "still archived")
    look(0.8)
    back()

    // While the toast of the list that's back passes over this row, from 6 to 18 s: the tap is the
    // row's.
    look(max(0, 13 - Date().timeIntervalSince(restored)))
    go("trash")
    see(past("Oat milk"), "the deleted task")
    look(1)
    // That toast gone, there's only one Undo to tap.
    look(max(0, 19 - Date().timeIntervalSince(restored)))
    app.buttons["purge Oat milk"].tap()
    // Undo is there for 6 s: no pause before it.
    XCTAssert(past("Oat milk").waitForNonExistence(timeout: 15), "still shown")
    app.buttons["undo"].tap()
    see(past("Oat milk"), "Undo")
    app.buttons["restore Oat milk"].tap()
    XCTAssert(past("Oat milk").waitForNonExistence(timeout: 15), "still in the trash")
    look(1)
  }

  // @feature:lists.reorder
  // @feature:views.phone-arrange
  @MainActor func testArrangingLists() {
    let app = launch("-demo", "YES", "-tab", "lists")
    see(app.buttons["list Groceries"], "the demo's lists")
    let arrange = app.buttons["arrange"]
    for _ in 0..<6 where !(arrange.exists && arrange.isHittable) { app.swipeUp() }
    arrange.tap()
    see(app.navigationBars["Arrange lists"], "the areas and their lists")
    look(1)
    // Each list has a grip; the first two change places.
    let grips = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Reorder'"))
    see(grips.element(boundBy: 1), "the grips")
    let names = (0..<grips.count).map { grips.element(boundBy: $0).label }
    let last = grips.element(boundBy: names.count - 1)
    let before = grips.element(boundBy: names.count - 2)
    // From place to place: a slow simulator now and then has a grip that's there nowhere for a moment.
    func middle(_ grip: XCUIElement) -> XCUICoordinate {
      var frame = grip.frame
      for _ in 0..<20 where frame.isEmpty {
        look(0.5)
        frame = grip.frame
      }
      XCTAssertFalse(frame.isEmpty, "a grip has no place")
      return app.coordinate(withNormalizedOffset: .zero)
        .withOffset(CGVector(dx: frame.midX, dy: frame.midY))
    }
    middle(last).press(forDuration: 0.1, thenDragTo: middle(before))
    look(1)
    let now = (0..<grips.count).map { grips.element(boundBy: $0).label }
    XCTAssertEqual(now, names.dropLast(2) + [names[names.count - 1], names[names.count - 2]])
    // And back down again.
    middle(before).press(forDuration: 0.1, thenDragTo: middle(last))
    look(1)
    XCTAssertEqual((0..<grips.count).map { grips.element(boundBy: $0).label }, names)
    app.navigationBars.buttons["Done"].tap()
    XCTAssertTrue(app.navigationBars["Arrange lists"].waitForNonExistence(timeout: 5))
  }

  /// At the largest text not all lists fit: with a list held at the edge, the page scrolls along.
  // @feature:views.phone-arrange
  @MainActor func testArrangingScrollsAlong() {
    let app = launch(
      "-demo", "YES", "-tab", "lists", "-UIPreferredContentSizeCategoryName",
      "UICTContentSizeCategoryAccessibilityXXXL")
    let arrange = app.buttons["arrange"]
    for _ in 0..<12 where !(arrange.exists && arrange.isHittable) { app.swipeUp() }
    arrange.tap()
    see(app.navigationBars["Arrange lists"], "the areas and their lists")
    look(1)
    let grips = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Reorder'"))
    let first = grips.element(boundBy: 0)
    let name = first.label
    let names = (0..<grips.count).map { grips.element(boundBy: $0).label }
    let last = app.buttons[names[names.count - 1]]
    let was = last.frame.minY
    first.coordinate(withNormalizedOffset: .init(dx: 0.5, dy: 0.5)).press(
      forDuration: 0.1, thenDragTo: app.coordinate(withNormalizedOffset: .init(dx: 0.9, dy: 0.985)),
      withVelocity: .default, thenHoldForDuration: 3)
    look(1)
    if was > app.frame.maxY { XCTAssertLessThan(last.frame.minY, was, "the page scrolled along") }
    XCTAssertEqual(grips.element(boundBy: grips.count - 1).label, name, "it's the last one now")
  }

  // @feature:areas.manage
  // @feature:areas.page
  // @feature:areas.board
  // @feature:areas.move-list
  // @feature:areas.archive-delete
  // @feature:tags.view
  @MainActor func testAreas() {
    let app = launch("-demo", "YES", "-tab", "lists")
    func back() { app.goBack() }
    /// In Browse, at its top again after a page.
    func find(_ row: XCUIElement) {
      for _ in 0..<6 where !(row.exists && row.isHittable) { app.swipeUp() }
      for _ in 0..<6 where !(row.exists && row.isHittable) { app.swipeDown() }
    }
    let groceries = app.buttons["list Groceries"]
    see(groceries, "the demo's lists")

    // A new area opens, still empty.
    find(app.buttons["new area"])
    app.buttons["new area"].tap()
    let name = app.textFields["list name"]
    see(name, "the new area")
    name.tap()
    name.enter("Household")
    look(0.8)
    app.buttons["save list"].tap()
    see(app.staticTexts["No lists yet"], "its page")
    look(1)
    back()

    // A list moved there is on its page with its tasks, and opens from it.
    find(groceries)
    groceries.tap()
    see(app.buttons["list menu"], "the list")
    app.buttons["list menu"].tap()
    app.buttons["Move to area"].tap()
    app.buttons["Household"].tap()
    look(1)
    back()
    let area = app.buttons["area Household"]
    find(area)
    look(1)
    area.tap()
    see(app.buttons["check Oat milk"], "the list's tasks on the area's page")
    look(1)
    app.buttons["list Groceries"].tap()
    see(app.buttons["list menu"], "the list from the area's page")
    look(0.8)
    back()
    see(app.buttons["check Oat milk"], "the area's page again")

    // As a board: a column per list, whose heading opens it.
    app.buttons["page menu"].tap()
    app.buttons["view options"].tap()
    see(app.buttons["Board"].firstMatch, "the layouts")
    app.buttons["Board"].firstMatch.tap()
    see(app.switches["Cards"].firstMatch, "that it can have cards")
    closeOptions(app)
    let column = app.buttons["open column Groceries"]
    see(column, "the list's column")
    see(app.buttons["check Oat milk"], "its tasks")
    look(1)
    column.tap()
    see(app.buttons["list menu"], "the list from its column")
    back()
    see(column, "the board again")
    back()

    // Deleted without its list, which stays.
    let menu = app.buttons["area menu Household"]
    find(menu)
    menu.tap()
    app.buttons["Delete"].tap()
    see(app.alerts.buttons["Keep them"], "what happens to its list")
    look(1)
    app.alerts.buttons["Keep them"].tap()
    XCTAssert(area.waitForNonExistence(timeout: 15), "the area is still there")
    find(groceries)
    XCTAssert(groceries.exists, "its list went with it")
    look(1)

    // A tag's page, from Search.
    app.swipeDown(velocity: .fast)
    app.swipeDown(velocity: .fast)
    app.buttons["search"].firstMatch.tap()
    let field = app.searchFields.firstMatch
    see(field, "the search field")
    // With nothing typed: where one was last, to go back to.
    see(app.buttons["recent Groceries"], "the list opened last")
    // @feature:search.recent
    see(app.staticTexts["Recent tasks"], "the heading of the tasks")
    see(app.staticTexts["Recent lists"], "the heading of the lists")
    look(1)
    // (The keyboard is over the tags.)
    app.swipeUp()
    see(app.staticTexts["Tags"], "the heading of the tags")
    look(1)
    app.swipeDown()
    see(field, "the search field again")
    field.tap()
    field.enter("family")
    let tag = app.buttons["tag family"]
    see(tag, "the tag found")
    tag.tap()
    see(app.buttons["check Call Grandma"], "what has the tag")
    look(1.5)
  }

  // @feature:reminders.page
  // @feature:reminders.missed
  // @feature:reminders.swipe
  // @feature:tasks.add-again
  @MainActor func testRemindersPage() {
    let app = launch("-demo", "YES")
    see(app.buttons["add"].firstMatch, "Today")
    app.buttons["add"].firstMatch.tap()
    let field = app.field("new task")
    // One that's missed at once, and two to come.
    for task in ["Water the fern today 00:00", "Book the ferry tomorrow 09:00", "Bins out tomorrow 18:00 every week"] {
      see(field, "quick add")
      field.enter(task)
      app.buttons["add again"].tap()
      look(0.8)
    }
    app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.12)).tap()
    XCTAssert(field.waitForNonExistence(timeout: 15), "quick add still open")

    app.tabBars.buttons["Browse"].tap()
    see(app.buttons["updates"], "the bell in Browse")
    look(0.8)
    app.buttons["updates"].tap()
    see(app.buttons["Reminders"], "the choice of what the bell shows")
    look(0.8)
    app.buttons["Reminders"].tap()
    let fern = app.buttons["missed Water the fern"]
    see(fern, "the missed one")
    see(app.buttons["coming Book the ferry"], "tomorrow's")
    look(1.5)

    // Only what repeats, then everything again.
    app.buttons["kind repeat"].tap()
    XCTAssert(
      app.buttons["coming Book the ferry"].waitForNonExistence(timeout: 15), "it doesn't repeat")
    look(1)
    app.buttons["kind repeat"].tap()
    see(fern, "every kind")

    // Swiped: seen, so its dot goes.
    let new = app.buttons.matching(
      NSPredicate(format: "identifier BEGINSWITH 'missed ' AND value == 'New'"))
    let newFern = new["missed Water the fern"]
    see(newFern, "it's new")
    fern.swipeLeft()
    see(app.buttons["Seen"], "the swipe's buttons")
    look(0.8)
    app.buttons["Seen"].tap()
    XCTAssert(newFern.waitForNonExistence(timeout: 15), "it's still new")
    see(fern, "seen, and still missed")
    // All seen goes with the last new one. By the clock the sample's own are missed by now too.
    let all = app.buttons["all seen"]
    if new.firstMatch.exists { all.tap() }
    XCTAssert(all.waitForNonExistence(timeout: 15), "something is still new")
    look(1)
    fern.tap()
    see(app.buttons["card check"], "its card")
    look(1)
    // Above the card, under the status bar.
    app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.12)).tap()
    let box = app.buttons["deal Water the fern"]
    see(box, "the page again")
    box.tap()
    XCTAssert(fern.waitForNonExistence(timeout: 15), "it's done and still here")
    look(1.2)
  }

  /// By its title, pulled down.
  @MainActor private func closeSheet(_ app: XCUIApplication, _ title: String) {
    let head = app.staticTexts["sheet title"]
    see(head, "the sheet's title")
    // To the screen's end: from half way down a tall sheet springs back.
    let end = app.windows.firstMatch.coordinate(withNormalizedOffset: .init(dx: 0.5, dy: 0.97))
    head.coordinate(withNormalizedOffset: .init(dx: 0.5, dy: 0.5)).press(
      forDuration: 0.05, thenDragTo: end, withVelocity: .fast, thenHoldForDuration: 0)
    XCTAssert(head.waitForNonExistence(timeout: 15), "\(title) is still open")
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
    let nine = app.buttons["time 09:00"]
    see(nine, "the time page")
    look(0.8)
    nine.tap()
    let length = app.buttons["tile duration"]
    see(length, "back on the first page")
    look(0.8)
    length.tap()
    see(app.buttons["duration 60"], "the lengths")
    app.buttons["duration custom"].tap()
    let typed = app.textFields["duration typed"]
    see(typed, "the length's field")
    typed.typeText("1h 15m\n")
    see(length, "back from the lengths")
    let said = NSPredicate(format: "value CONTAINS '15'")
    XCTAssertEqual(
      XCTWaiter().wait(for: [expectation(for: said, evaluatedWith: length)], timeout: 15),
      .completed, "the typed length isn't set")
    look(1.2)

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
    let mine = app.buttons["reminder -120"]
    see(mine, "the reminder")
    XCTAssert(mine.isSelected, "the reminder isn't set")
    look(1.5)
  }

  // @feature:tasks.selection
  // @feature:tasks.batch-actions
  @MainActor func testSelecting() {
    let app = launch("-demo", "YES", "-list", "Groceries", "-toast", "30")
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
    closeSheet(app, "When")
    look(1.2)
    XCTAssertEqual(count.label, "2 selected")

    // Done, both at once, and back again.
    app.buttons["selection done"].tap()
    XCTAssert(row("Basil").waitForNonExistence(timeout: 15), "still open")
    XCTAssertFalse(count.exists, "still selecting")
    see(app.buttons["undo"], "the toast")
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

  // @feature:views.page-filter
  // @feature:views.jump-menu
  // @feature:sections.jump-outline
  @MainActor func testFindingAndJumping() {
    let app = launch("-demo", "YES", "-routines", "YES")
    let plants = app.buttons["check Water the plants"]
    let bill = app.buttons["check Pay the electricity bill"]
    see(plants, "Today")
    look(1)

    // The keyboard is there with the field.
    app.buttons["page menu"].tap()
    see(app.buttons["find tasks"], "the menu")
    app.buttons["find tasks"].tap()
    let field = app.textFields["page filter field"]
    see(field, "the filter")
    see(app.keyboards.firstMatch, "the keyboard")
    look(0.8)
    field.enter("electricity")
    XCTAssert(plants.waitForNonExistence(timeout: 15), "a task without the word")
    XCTAssert(bill.isHittable, "the task with it")
    look(1)
    app.buttons["page filter close"].tap()
    see(plants, "every task again")
    XCTAssert(field.waitForNonExistence(timeout: 10), "the filter is still open")

    // By list it's longer than the screen.
    app.buttons["page menu"].tap()
    app.buttons["view options"].tap()
    see(app.buttons["view group"], "the view options")
    app.buttons["view group"].tap()
    see(app.buttons["List"].firstMatch, "the groupings")
    app.buttons["List"].firstMatch.tap()
    look(0.8)
    app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.9)).tap()

    func jump(_ to: String, shows row: XCUIElement) {
      see(app.buttons["jump"].firstMatch, "the button beside the plus")
      app.buttons["jump"].firstMatch.tap()
      see(app.buttons["jump \(to)"], "\(to) in the menu")
      look(0.8)
      app.buttons["jump \(to)"].tap()
      XCTAssert(row.wait(for: \.isHittable, toEqual: true, timeout: 10), "not at \(to)")
      look(1)
    }
    let routines = app.buttons["routines-all"]
    jump("bottom", shows: app.buttons["check Call Grandma"])
    XCTAssertFalse(routines.exists && routines.isHittable, "it didn't move")
    jump("top", shows: routines)
    jump("Work", shows: app.buttons["check Update the client on the timeline"])
  }

  // @feature:search.recent
  // @feature:views.jump-to-recent
  @MainActor func testSearchingAgain() {
    let app = launch("-demo", "YES", "-tab", "lists")
    see(app.buttons["list Groceries"], "the demo's lists")
    app.buttons["search"].firstMatch.tap()
    let field = app.searchFields.firstMatch
    see(field, "the search field")
    field.enter("milk")
    let milk = app.buttons["found Oat milk"]
    see(milk, "the task found")
    look(1)
    milk.tap()
    see(app.buttons["close card"], "its card")
    app.buttons["close card"].tap()

    // Nothing typed: the task first, and the search under "Show more".
    see(field, "the search again")
    field.buttons.firstMatch.tap()
    see(app.staticTexts["Recent tasks"], "what was opened last")
    see(milk, "the task opened last")
    let again = app.buttons["search again milk"]
    XCTAssertFalse(again.exists, "the searches before they were asked for")
    // (The keyboard may be over it.)
    let more = app.buttons["show more"]
    if !more.isHittable { app.swipeUp() }
    more.tap()
    see(again, "the search from before")
    look(1)
    if !again.isHittable { app.swipeUp() }
    look(1)
    again.tap()
    see(milk, "what it finds")
    XCTAssertEqual(field.value as? String, "milk")
    look(1)
  }

  // @feature:views.command-palette
  @MainActor func testCommands() {
    let app = launch("-demo", "YES", "-tab", "lists")
    see(app.buttons["list Groceries"], "the demo's lists")
    let field = app.searchFields.firstMatch
    func ask(_ words: String, for command: String) {
      app.buttons["search"].firstMatch.tap()
      see(field, "the search field")
      field.enter(words)
      see(app.buttons["command \(command)"], command)
      look(1)
      app.buttons["command \(command)"].tap()
    }

    // Under what's found.
    ask("calendar", for: "Go to Calendar")
    let days = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'day '"))
    see(days.firstMatch, "the calendar")
    XCTAssert(field.waitForNonExistence(timeout: 10), "the search is still there")
    look(1)
    app.goBack()

    // After a ">" nothing but commands.
    ask(">", for: "Go to Completed")
    let title = app.staticTexts["page title"].firstMatch
    see(title, "a page")
    XCTAssertEqual(title.label, "Completed")
    look(1)
    app.goBack()

    ask("new task", for: "New task")
    let task = app.field("new task")
    see(task, "the new task")
    task.enter("Sharpen the shears")
    look(1)
    task.typeText("\n")
    XCTAssert(task.waitForNonExistence(timeout: 15), "the new task is still open")
    ask("settings", for: "Open Settings")
    see(app.staticTexts["Appearance"].firstMatch, "the settings")
    look(1)
  }

  // @feature:lists.create
  // @feature:lists.edit
  // @feature:notes.list-description
  @MainActor func testNewList() {
    let app = launch("-demo", "YES", "-tab", "lists")
    // The demo's lists come one by one, above the button.
    see(app.buttons["list Groceries"], "the demo's last list")
    app.buttons["new list"].tap()
    let name = app.textFields["list name"]
    see(name, "the new list")
    XCTAssertFalse(app.buttons["save list"].isEnabled, "a list without a name")
    name.tap()
    name.enter("Garden")
    look(0.8)
    app.buttons["list look"].tap()
    let search = app.textFields["icon search"]
    search.tap()
    search.enter("sprout")
    see(app.buttons["sprout"], "the icon searched for")
    app.buttons["sprout"].tap()
    look(0.8)
    app.goBack()
    see(name, "the form again")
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

  // @feature:tasks.templates
  // @feature:settings.templates
  // @feature:lists.export
  @MainActor func testListFromATemplate() {
    let app = launch("-demo", "YES", "-tab", "lists")
    see(app.buttons["list Groceries"], "the demo's lists")
    app.buttons["list Groceries"].tap()
    see(app.buttons["list menu"], "the list")
    // As a file: the system asks where it goes, by the list's name.
    let file = app.descendants(matching: .any).matching(
      NSPredicate(format: "label CONTAINS 'Groceries-' OR value CONTAINS 'Groceries-'"))
    // Files takes its time to open in a simulator, and has no Cancel once it's in a folder.
    let save = app.buttons["Save"].firstMatch
    func export() {
      app.buttons["list menu"].tap()
      app.buttons["Export"].tap()
      app.buttons["Export as CSV"].tap()
      XCTAssertTrue(save.waitForExistence(timeout: 40), "nothing asks where the file goes")
    }
    func saveIt() {
      save.tap()
      let both = app.buttons["Keep Both"].firstMatch
      if both.waitForExistence(timeout: 3) { both.tap() }
      XCTAssertTrue(save.waitForNonExistence(timeout: 30), "it still asks")
      // While it saves, Files is there without that button.
      XCTAssertTrue(
        app.buttons["list menu"].wait(for: \.isHittable, toEqual: true, timeout: 30), "Files stays")
    }
    export()
    // Files opened once without its "Save as" bar: the name is then on the file, seen in its
    // folder the next time.
    if !file.firstMatch.waitForExistence(timeout: 15) {
      saveIt()
      export()
    }
    see(file.firstMatch, "the list's name on the file")
    look(1)
    saveIt()
    app.buttons["list menu"].tap()
    app.buttons["Save as template"].tap()
    let saved = app.staticTexts["Saved Groceries as a template"]
    see(saved, "that it was saved")
    app.goBack()

    see(app.buttons["new list"], "Browse")
    // What it says lies over that button for a moment.
    XCTAssertTrue(saved.waitForNonExistence(timeout: 20), "it goes on saying so")
    app.buttons["new list"].tap()
    see(app.buttons["list template"], "what it can be made from")
    XCTAssertFalse(app.buttons["save list"].isEnabled, "an empty list without a name")
    app.buttons["list template"].tap()
    // Browse, under the sheet, has the list of that name.
    app.buttons.matching(
      NSPredicate(format: "label == 'Groceries' AND identifier != 'list Groceries'")
    ).firstMatch.tap()
    look(0.8)
    XCTAssertTrue(app.buttons["save list"].isEnabled, "it takes the template's name")
    app.buttons["save list"].tap()
    see(app.buttons["list menu"], "the list made")
    look(1)
  }

  // @feature:tasks.add-to-calendar
  @MainActor func testAddToCalendar() {
    let app = launch("-demo", "YES")
    let task = app.descendants(matching: .any)["open Call Grandma"].firstMatch
    see(task, "a task on Today")
    task.tap()
    see(app.buttons["more"], "its card")
    app.buttons["more"].tap()
    let add = app.buttons["Add to calendar"].firstMatch
    see(add, "the card's menu")
    add.tap()
    // iOS's own sheet lies over the card, and asks for nothing.
    let home = XCUIApplication(bundleIdentifier: "com.apple.springboard")
    XCTAssertFalse(home.alerts.firstMatch.waitForExistence(timeout: 3), "it asks for the calendars")
    look(2)
    XCTAssertFalse(app.buttons["close card"].isHittable, "no sheet over the card")
  }

  // @feature:habits.move
  @MainActor func testMoveRoutine() {
    let app = launch("-demo", "YES", "-routines", "YES", "-tab", "routines")
    let stretch = app.descendants(matching: .any)["open Stretch"].firstMatch
    see(stretch, "the Routines page")
    stretch.tap()
    see(app.buttons["routine menu"], "its details")
    app.buttons["routine menu"].tap()
    see(app.buttons["move routine"], "its menu")
    app.buttons["move routine"].tap()
    let move = app.buttons["move routine here"]
    see(move, "where it can go")
    XCTAssertFalse(move.isEnabled, "nothing is picked yet")
    look(1)
    let list = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'move to '")).firstMatch
    see(list, "a list")
    list.tap()
    XCTAssert(move.wait(for: \.isEnabled, toEqual: true, timeout: 10), "a list is picked")
    look(1)
    move.tap()
    let said = NSPredicate(format: "label CONTAINS 'moved to'")
    see(app.staticTexts.matching(said).firstMatch, "what was done")
    look(1)
  }

  // @feature:habits.share
  // @feature:share.routines
  @MainActor func testShareRoutine() {
    let app = launch("-demo", "YES", "-routines", "YES", "-routine", "Stretch", "-share", "YES")
    let share = app.buttons["share routine now"]
    see(share, "the Share sheet")
    XCTAssertFalse(share.isEnabled, "nobody is picked yet")
    look(1)
    let address = app.textFields["share routine email"]
    address.tap()
    address.enter("mara@example.test")
    app.buttons["Add"].tap()
    let mara = app.buttons["share with mara@example.test"]
    see(mara, "the address added")
    XCTAssert(mara.isSelected, "and ticked")
    XCTAssert(share.wait(for: \.isEnabled, toEqual: true, timeout: 10), "it can be shared")
    look(1)
    mara.tap()
    XCTAssert(share.wait(for: \.isEnabled, toEqual: false, timeout: 10), "nobody is left")

    app.segment("In a list").tap()
    let list = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'move to '"))
      .firstMatch
    see(list, "the lists")
    list.tap()
    let move = app.buttons["move routine here"]
    XCTAssert(move.wait(for: \.isEnabled, toEqual: true, timeout: 10), "a list is picked")
    look(1)
    move.tap()
    let said = NSPredicate(format: "label CONTAINS 'moved to'")
    see(app.staticTexts.matching(said).firstMatch, "what was done")
    look(1)
  }

  // @feature:habits.categories
  @MainActor func testRoutineCategory() {
    let app = launch("-demo", "YES", "-routines", "YES", "-tab", "routines", "-toast", "30")
    app.segment("Compact").tap()
    see(app.buttons["add category"], "Add category after the routines")
    look(1)
    app.buttons["add category"].tap()
    let field = app.alerts.textFields.firstMatch
    see(field, "its name")
    field.typeText("Evening")
    app.alerts.buttons["Add"].tap()
    let menu = app.buttons["category Evening"]
    see(menu, "the category")
    look(1)
    menu.tap()
    see(app.buttons["Delete category"], "its menu")
    look(1)
    app.buttons["Delete category"].tap()
    see(app.buttons["undo"], "the toast")
    XCTAssert(menu.waitForNonExistence(timeout: 10), "it's still there")
    look(1)
    app.buttons["undo"].tap()
    see(menu, "it's back")
    look(1)
  }

  // @feature:habits.categories
  @MainActor func testFilingRoutines() {
    let app = launch("-demo", "YES", "-routines", "YES", "-tab", "routines")
    app.segment("Compact").tap()
    see(app.buttons["add category"], "Add category after the routines")
    look(1)
    app.buttons["add category"].tap()
    let field = app.alerts.textFields.firstMatch
    see(field, "its name")
    field.typeText("Evening")
    app.alerts.buttons["Add"].tap()
    let evening = app.buttons["category Evening"]
    see(evening, "the category")
    look(1)
    let (read, stretch) = (app.any("open Read"), app.any("open Stretch"))
    /// Let go `below` the top of `end`, by its height.
    func drag(to end: XCUIElement, below: CGFloat = 0.5) {
      let start = read.coordinate(withNormalizedOffset: CGVector(dx: 0.3, dy: 0.5))
      let y = end.frame.minY + end.frame.height * below - read.frame.midY
      start.drag("Read", to: start.withOffset(CGVector(dx: 0, dy: y)), list: false)
      look(2)
    }
    // Among its own there's no other place: it goes back.
    let first = read.frame.minY < stretch.frame.minY
    drag(to: stretch, below: first ? 1.1 : -0.1)
    XCTAssertEqual(read.frame.minY < stretch.frame.minY, first, "it didn't go back")
    drag(to: evening, below: 1.4)
    XCTAssertGreaterThan(read.frame.minY, evening.frame.minY, "it isn't in the category")
    // On a routine without one, it's out again.
    drag(to: stretch)
    XCTAssertLessThan(read.frame.minY, evening.frame.minY, "it's still in the category")
    // And in as a card, which has another beside it: that's a drag of its own.
    let month = app.segment("Month")
    for _ in 0..<4 where !month.isHittable { app.swipeDown(velocity: .slow) }
    month.tap()
    see(read, "the months")
    look(1)
    // Its heading clear of the tab bar, and the card still there.
    let bar = app.tabBars.firstMatch.frame.minY
    for _ in 0..<4 where evening.frame.maxY > bar - 24 {
      let start = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.6))
      start.press(
        forDuration: 0.05, thenDragTo: start.withOffset(CGVector(dx: 0, dy: -120)),
        withVelocity: .slow, thenHoldForDuration: 0.3)
    }
    look(1)
    drag(to: evening)
    for _ in 0..<3 where !read.exists { app.swipeUp(velocity: .slow) }
    XCTAssertGreaterThan(read.frame.minY, evening.frame.minY, "the card isn't in the category")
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
    app.goBack()

    see(app.buttons["routine repeat"], "the rows")
    app.buttons["routine repeat"].tap()
    see(app.buttons["often week-3"], "how often")
    look(0.8)
    app.buttons["often week-3"].tap()
    look(0.8)
    app.goBack()
    see(app.buttons["save routine"], "back in the form")
    look(0.8)
    app.buttons["save routine"].tap()
    see(app.descendants(matching: .any)["open Evening walk"].firstMatch, "the new routine")
    look(1.5)
  }
}
