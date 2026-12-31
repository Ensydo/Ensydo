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
    app.typeKey("/", modifierFlags: .shift)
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
    see(app.buttons["Low"].firstMatch, "the priority of 1")
    app.typeKey("m", modifierFlags: [])
    let place = app.buttons["Groceries"].firstMatch
    see(place, "where it can go")
    look(1)
    app.typeKey(.escape, modifierFlags: [])
    XCTAssert(place.waitForNonExistence(timeout: 10), "Escape didn't close the lists")
    XCTAssert(app.buttons["when"].exists, "Escape closed the card too")
    look(1)

    // R: a comment, which Command+Return sends; the card stays.
    app.typeKey("r", modifierFlags: [])
    let comment = app.field("add comment")
    see(comment, "the comment field")
    look(1)
    app.typeText("Before the frost")
    app.typeKey(.return, modifierFlags: .command)
    see(app.any("comment Before the frost"), "the comment")
    XCTAssert(app.buttons["when"].exists, "Command+Return closed the card too")
    // Escape over a comment half changed: it's gone on with when the card is open again.
    app.any("comment Before the frost").buttons["comment menu"].tap()
    app.buttons["Edit comment"].tap()
    let words = app.field("edit comment")
    see(words, "the comment's words")
    look(1)
    app.typeText("s come")
    app.typeKey(.escape, modifierFlags: [])
    XCTAssert(app.buttons["when"].waitForNonExistence(timeout: 10), "Escape didn't close the card")
    app.any("open Rake the leaves").tap()
    see(words, "the comment being changed")
    XCTAssertEqual(words.stringValue, "Before the frosts come")
    words.tap()
    look(1)
    app.typeKey(.return, modifierFlags: .command)
    see(app.any("comment Before the frosts come"), "the changed comment")
    look(1)

    // T with the card open: it goes, and a new task comes. An empty one is closed by Escape.
    app.typeKey(.escape, modifierFlags: [])
    XCTAssert(app.buttons["when"].waitForNonExistence(timeout: 10), "Escape didn't close the card")
    app.any("open Rake the leaves").tap()
    see(app.buttons["when"], "the card")
    look(1)
    app.typeKey("t", modifierFlags: [])
    see(field, "a new task from the card")
    look(1)
    app.typeKey(.escape, modifierFlags: [])
    XCTAssert(field.waitForNonExistence(timeout: 10), "Escape didn't close the new task")
    look(1)

    // H: a new routine. I: a new task in the Inbox.
    app.typeKey("h", modifierFlags: [])
    see(app.any("routine name"), "a new routine")
    look(1)
    app.typeKey(.escape, modifierFlags: [])
    XCTAssert(app.any("routine name").waitForNonExistence(timeout: 10), "Escape didn't close it")
    look(1)
    app.typeKey("i", modifierFlags: [])
    see(field, "a new task for the Inbox")
    look(1)
    app.typeKey(.escape, modifierFlags: [])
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

  /// Which keys get where: nothing stops it.
  @MainActor func testKeysTrial() {
    continueAfterFailure = true
    let app = XCUIApplication()
    app.launchArguments = ["-demo", "YES", "-tab", "today", "-keyboard", "YES"]
    app.start()
    XCTAssert(app.buttons["check Water the plants"].waitForExistence(timeout: 30))
    Thread.sleep(forTimeInterval: 1)
    let clock = DateFormatter()
    clock.dateFormat = "HH:mm:ss.SSS"
    func say(_ what: String) { print(" | keys: \(clock.string(from: .now)) \(what)") }

    // On the page, where none of them does a thing: which ones the app hears, by its log.
    let named: [(String, XCUIKeyboardKey)] = [
      ("escape", .escape), ("return", .return), ("enter", .enter), ("tab", .tab), ("delete", .delete),
      ("space", .space), ("down", .downArrow), ("up", .upArrow),
    ]
    for (name, key) in named {
      say("send typeKey(.\(name)), \(key.rawValue.unicodeScalars.map { String($0.value, radix: 16) })")
      app.typeKey(key, modifierFlags: [])
      Thread.sleep(forTimeInterval: 0.7)
    }
    for (name, text) in [("1B", "\u{1B}"), ("0D", "\r"), ("0A", "\n")] {
      say("send typeKey(\(name))")
      app.typeKey(text, modifierFlags: [])
      Thread.sleep(forTimeInterval: 0.7)
    }
    say("send typeKey(.escape, shift)")
    app.typeKey(.escape, modifierFlags: .shift)
    Thread.sleep(forTimeInterval: 0.7)
    say("send HID escape")
    say("  sent: \(press(0x29))")
    Thread.sleep(forTimeInterval: 0.7)
    say("send HID return")
    say("  sent: \(press(0x28))")
    Thread.sleep(forTimeInterval: 0.7)

    /// Each way to press Escape, until it's gone.
    func escape(_ e: XCUIElement, _ what: String) {
      say("\(what): open \(e.exists)")
      let ways: [(String, () -> Void)] = [
        ("typeKey(.escape)", { app.typeKey(.escape, modifierFlags: []) }),
        ("HID escape", { _ = self.press(0x29) }),
      ]
      for (name, way) in ways {
        way()
        let gone = e.waitForNonExistence(timeout: 4)
        say("\(what), \(name): \(gone ? "CLOSED" : "still there")")
        if gone { return }
      }
      app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.08)).tap()
      if !e.waitForNonExistence(timeout: 4) { app.swipeDown(velocity: .fast) }
      _ = e.waitForNonExistence(timeout: 4)
    }
    let overview = app.staticTexts["keys"]
    app.typeKey("/", modifierFlags: .shift)
    say("? opens the overview: \(overview.waitForExistence(timeout: 8))")
    Thread.sleep(forTimeInterval: 1.5)
    escape(overview, "the overview")
    let field = app.field("new task")
    app.typeKey("t", modifierFlags: [])
    say("T opens a new task: \(field.waitForExistence(timeout: 8))")
    Thread.sleep(forTimeInterval: 1.5)
    escape(field, "a new task")
    app.typeKey("t", modifierFlags: [])
    _ = field.waitForExistence(timeout: 8)
    Thread.sleep(forTimeInterval: 1.5)
    app.typeText("Oil the gate")
    app.typeKey(.return, modifierFlags: .command)
    say("Command+Return, typeKey: closed \(field.waitForNonExistence(timeout: 5))")
    if field.exists {
      say("  sent: \(press(0x28, holding: 0xE3))")
      say("Command+Return, HID: closed \(field.waitForNonExistence(timeout: 5))")
    }
    app.any("open Water the plants").tap()
    let card = app.buttons["when"]
    say("the card: \(card.waitForExistence(timeout: 8))")
    Thread.sleep(forTimeInterval: 1.5)
    escape(card, "the card")
  }

  /// A key of a connected keyboard by its HID usage, as XCUIDevice presses its own buttons.
  @MainActor private func press(_ usage: UInt32, holding: UInt32? = nil) -> String {
    let (make, send) = (
      NSSelectorFromString("deviceEventWithPage:usage:duration:"), NSSelectorFromString("performDeviceEvent:error:")
    )
    guard let kind: AnyClass = NSClassFromString("XCDeviceEvent"), let maker = class_getClassMethod(kind, make),
      XCUIDevice.shared.responds(to: send)
    else { return "no such call" }
    typealias Make = @convention(c) (AnyObject, Selector, UInt32, UInt32, Double) -> AnyObject?
    typealias Send = @convention(c) (AnyObject, Selector, AnyObject, UnsafeMutablePointer<NSError?>?) -> Bool
    let event = unsafeBitCast(method_getImplementation(maker), to: Make.self)
    let perform = unsafeBitCast(XCUIDevice.shared.method(for: send), to: Send.self)
    func one(_ usage: UInt32, _ duration: Double) -> String {
      guard let it = event(kind, make, 0x07, usage, duration) else { return "no event" }
      var error: NSError?
      return perform(XCUIDevice.shared, send, it, &error) ? "yes" : "no, \(error?.localizedDescription ?? "?")"
    }
    if let holding { _ = one(holding, 0.05) }
    return one(usage, 0.05)
  }
}
