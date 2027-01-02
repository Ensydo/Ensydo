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

    // The overview, and Escape closes it.
    app.typeKey("/", modifierFlags: .shift)
    let overview = app.staticTexts["keys"]
    see(overview, "the keys' overview")
    look(1)
    escape()
    XCTAssert(overview.waitForNonExistence(timeout: 10), "Escape didn't close the overview")

    // T: a new task. Shift+Return writes the next one, Command+Return adds and closes.
    app.typeKey("t", modifierFlags: [])
    let field = app.field("new task")
    see(field, "a new task")
    // Who hears the page's keys doesn't take the keyboard from the field, a moment later neither.
    look(2)
    field.enter("Oil the gate")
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

    // The open task's: its priority, where it goes, and done.
    app.any("open Rake the leaves").tap()
    see(app.buttons["when"], "the card")
    app.typeKey("1", modifierFlags: [])
    see(app.buttons["Low"].firstMatch, "the priority of 1")
    app.typeKey("m", modifierFlags: [])
    let place = app.buttons["Groceries"].firstMatch
    see(place, "where it can go")
    escape()
    XCTAssert(place.waitForNonExistence(timeout: 10), "Escape didn't close the lists")
    XCTAssert(app.buttons["when"].exists, "Escape closed the card too")

    // R: a comment, which Command+Return sends; the card stays.
    app.typeKey("r", modifierFlags: [])
    let comment = app.field("add comment")
    see(comment, "the comment field")
    look(0.5)
    app.typeText("Before the frost")
    app.typeKey("\n", modifierFlags: .command)
    see(app.any("comment Before the frost"), "the comment")
    XCTAssert(app.buttons["when"].exists, "Command+Return closed the card too")
    // Escape over a comment half changed: it's gone on with when the card is open again.
    app.any("comment Before the frost").buttons["comment menu"].tap()
    app.buttons["Edit comment"].tap()
    let words = app.field("edit comment")
    see(words, "the comment's words")
    look(0.5)
    app.typeText("s come")
    escape()
    XCTAssert(app.buttons["when"].waitForNonExistence(timeout: 10), "Escape didn't close the card")
    app.any("open Rake the leaves").tap()
    see(words, "the comment being changed")
    XCTAssertEqual(words.stringValue, "Before the frosts come")
    words.tap()
    look(0.5)
    app.typeKey("\n", modifierFlags: .command)
    see(app.any("comment Before the frosts come"), "the changed comment")

    // T with the card open: it goes, and a new task comes. An empty one is closed by Escape.
    escape()
    XCTAssert(app.buttons["when"].waitForNonExistence(timeout: 10), "Escape didn't close the card")
    app.any("open Rake the leaves").tap()
    see(app.buttons["when"], "the card")
    app.typeKey("t", modifierFlags: [])
    see(field, "a new task from the card")
    escape()
    XCTAssert(field.waitForNonExistence(timeout: 10), "Escape didn't close the new task")

    // H: a new routine. I: a new task in the Inbox.
    app.typeKey("h", modifierFlags: [])
    see(app.any("routine name"), "a new routine")
    escape()
    XCTAssert(app.any("routine name").waitForNonExistence(timeout: 10), "Escape didn't close it")
    app.typeKey("i", modifierFlags: [])
    see(field, "a new task for the Inbox")
    escape()
    XCTAssert(field.waitForNonExistence(timeout: 10), "Escape didn't close the new task")

    app.any("open Rake the leaves").tap()
    see(app.buttons["when"], "the card")
    app.typeKey("c", modifierFlags: [])
    XCTAssert(app.buttons["when"].waitForNonExistence(timeout: 10), "C didn't finish the task")
    XCTAssert(app.buttons["check Rake the leaves"].waitForNonExistence(timeout: 10), "still on Today")
    app.typeKey("z", modifierFlags: .command)
    see(app.buttons["check Rake the leaves"], "the task after Command+Z")

    // The calendar's views.
    app.tabBars.buttons["Upcoming"].tap()
    app.typeKey("3", modifierFlags: [])
    XCTAssert(app.segment("Month").wait(for: \.isSelected, toEqual: true, timeout: 10), "3 isn't the month")
    app.typeKey("a", modifierFlags: [])
    XCTAssert(app.segment("List").wait(for: \.isSelected, toEqual: true, timeout: 10), "A isn't the list")

    // A list's.
    app.tabBars.buttons["Browse"].tap()
    let list = app.any("list Groceries").firstMatch
    see(list, "the list in Browse")
    for _ in 0..<4 where !list.isHittable { app.swipeUp(velocity: .slow) }
    list.tap()
    see(app.any("open Oat milk"), "the list")

    // B: as a board, L: as a list again.
    app.typeKey("b", modifierFlags: [])
    see(app.buttons["add column"], "the board")
    app.typeKey("l", modifierFlags: [])
    XCTAssert(app.buttons["add column"].waitForNonExistence(timeout: 10), "L isn't the list")

    // S: a new section.
    app.typeKey("s", modifierFlags: [])
    let name = app.alerts.textFields.firstMatch
    see(name, "the new section's name")
    app.alerts.buttons["Cancel"].tap()
    XCTAssert(name.waitForNonExistence(timeout: 10), "still asked")

    // While tasks are being selected, T adds none, in the Inbox neither.
    app.any("open Oat milk").swipeLeft()
    app.buttons["Select"].tap()
    see(app.staticTexts["selection count"], "the bar")
    app.typeKey("t", modifierFlags: [])
    look(1.5)
    XCTAssertFalse(field.exists, "T added a task while selecting")
    app.buttons["selection end"].tap()
    XCTAssert(app.staticTexts["selection count"].waitForNonExistence(timeout: 10), "still selecting")

    app.tabBars.buttons["Today"].tap()

    // F filters the page. A letter in the field is a letter.
    app.typeKey("f", modifierFlags: [])
    look(1)
    app.typeText("rake t")
    XCTAssertFalse(field.exists, "a letter typed into the filter opened a new task")

    // Search, from the field too.
    app.typeKey("k", modifierFlags: .command)
    see(app.searchFields.firstMatch, "Search")
    look(0.5)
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

/// Never lands. A key of the keyboard's page, by its usage, as the hardware's: how long it's down.
nonisolated private func hid(_ device: AnyObject, _ usage: UInt32, _ seconds: Double) -> Bool {
  let (make, send) = (
    NSSelectorFromString("deviceEventWithPage:usage:duration:"), NSSelectorFromString("performDeviceEvent:error:")
  )
  typealias Make = @convention(c) (AnyObject, Selector, UInt32, UInt32, Double) -> AnyObject?
  typealias Send = @convention(c) (AnyObject, Selector, AnyObject, UnsafeMutablePointer<NSError?>?) -> Bool
  guard let kind: AnyClass = NSClassFromString("XCDeviceEvent"), let maker = class_getClassMethod(kind, make),
    let object = device as? NSObject, object.responds(to: send),
    let event = unsafeBitCast(method_getImplementation(maker), to: Make.self)(kind, make, 0x07, usage, seconds)
  else { return false }
  var error: NSError?
  return unsafeBitCast(object.method(for: send), to: Send.self)(device, send, event, &error)
}

/// Never lands. XCTest's own record of events: Shift down, the key, Shift up, in one.
nonisolated private func chordRecord(_ typed: Bool) -> String {
  func imp<T>(_ object: AnyObject, _ name: String, _: T.Type) -> (T, Selector)? {
    let selector = NSSelectorFromString(name)
    guard let object = object as? NSObject, object.responds(to: selector) else { return nil }
    return (unsafeBitCast(object.method(for: selector), to: T.self), selector)
  }
  func made(_ name: String) -> AnyObject? {
    guard let kind: AnyClass = NSClassFromString(name) else { return nil }
    return (kind as AnyObject).perform(NSSelectorFromString("alloc"))?.takeUnretainedValue()
  }
  typealias Plain = @convention(c) (AnyObject, Selector) -> AnyObject?
  typealias Named = @convention(c) (AnyObject, Selector, AnyObject, Int) -> AnyObject?
  typealias Modify = @convention(c) (AnyObject, Selector, UInt, Bool, Double) -> Void
  typealias Key = @convention(c) (AnyObject, Selector, AnyObject, UInt, Double) -> Void
  typealias Add = @convention(c) (AnyObject, Selector, AnyObject) -> Void
  typealias Go = @convention(c) (AnyObject, Selector, UnsafeMutablePointer<NSError?>?) -> Bool
  guard let raw = made("XCPointerEventPath"), let start = imp(raw, "initForTextInput", Plain.self),
    let path = start.0(raw, start.1)
  else { return "no path" }
  guard let modify = imp(path, "setModifiers:mergeWithCurrentModifierFlags:atOffset:", Modify.self) else {
    return "no modifiers"
  }
  guard let key = imp(path, "typeKey:modifiers:atOffset:", Key.self) else { return "no key" }
  if typed {
    key.0(path, key.1, "/" as NSString, 2, 0.1)
  } else {
    modify.0(path, modify.1, 2, false, 0.05)
    key.0(path, key.1, "/" as NSString, 2, 0.3)
    modify.0(path, modify.1, 0, false, 0.6)
  }
  guard let bare = made("XCSynthesizedEventRecord"),
    let named = imp(bare, "initWithName:interfaceOrientation:", Named.self),
    let event = named.0(bare, named.1, "Shift" as NSString, 1),
    let add = imp(event, "addPointerEventPath:", Add.self), let go = imp(event, "synthesizeWithError:", Go.self)
  else { return "no record" }
  add.0(event, add.1, path)
  var error: NSError?
  return go.0(event, go.1, &error) ? "sent" : "refused: \(error?.localizedDescription ?? "-")"
}

nonisolated private func said() -> String {
  struct Entry: Decodable { let at: Double; let what: String }
  guard let log = try? Data(contentsOf: URL(filePath: "/tmp/ensydo-focus.json")) else { return "nothing" }
  let all = (try? JSONDecoder().decode([Entry].self, from: log)) ?? []
  return all.map(\.what).filter { $0.hasPrefix("the page got") }.joined(separator: "; ")
}

nonisolated extension TourTests {
  @MainActor private func today() -> XCUIApplication? {
    let app = XCUIApplication()
    app.launchArguments = ["-demo", "YES", "-tab", "today", "-keyboard", "YES", "-toast", "20"]
    app.terminate()
    try? FileManager.default.removeItem(atPath: "/tmp/ensydo-focus.json")
    app.start()
    return app.buttons["check Water the plants"].waitForExistence(timeout: 30) ? app : nil
  }

  /// Never lands: two launches, Shift in each. Run again and again, each time by a new xcodebuild.
  @MainActor func testShiftPair() {
    for launch in 1...2 {
      guard let app = today() else { continue }
      app.typeKey("/", modifierFlags: .shift)
      let came = app.staticTexts["keys"].waitForExistence(timeout: 5)
      print(" | pair: launch \(launch): \(came ? "came" : "NONE"): \(said())")
    }
  }

  /// Never lands: Shift is lost in every launch after the first that used it. Which way isn't?
  @MainActor func testShiftArms() {
    for name in ["XCPointerEventPath", "XCSynthesizedEventRecord", "XCDeviceEvent", "XCUIDevice"] {
      guard let kind: AnyClass = NSClassFromString(name) else {
        print(" | api: no \(name)")
        continue
      }
      for (side, of) in [("-", kind), ("+", object_getClass(kind) ?? kind)] {
        var count: UInt32 = 0
        guard let list = class_copyMethodList(of, &count) else { continue }
        let all = (0..<Int(count)).map { NSStringFromSelector(method_getName(list[$0])) }
        free(list)
        for name2 in all where ["odifier", "ey", "ress", "ynthes", "init", "evice"].contains(where: { name2.contains($0) }) {
          print(" | api: \(side)\(name) \(name2)")
        }
      }
    }
    let names = ["record", "record, typed", "held, typeKey", "Home and back", "typeKey"]
    var tried = [0, 0, 0, 0, 0]
    var wrong = [0, 0, 0, 0, 0]
    nonisolated(unsafe) let device: AnyObject = XCUIDevice.shared
    let start = Date.now
    var turn = 0
    // The first launch uses Shift as a test before would, which breaks it for those after.
    if let app = today() {
      app.typeKey("/", modifierFlags: .shift)
      let came = app.staticTexts["keys"].waitForExistence(timeout: 5)
      print(" | arms: the first: \(came ? "came" : "NONE"): \(said())")
    }
    while Date.now.timeIntervalSince(start) < 20 * 60 {
      let arm = turn % names.count
      turn += 1
      guard let app = today() else { continue }
      var how = ""
      switch arm {
      case 0: how = chordRecord(false)
      case 1: how = chordRecord(true)
      case 2:
        DispatchQueue.global().async { if !hid(device, 0xE1, 3) { print(" | arms: Shift wasn't held") } }
        Thread.sleep(forTimeInterval: 0.3)
        app.typeKey("/", modifierFlags: [])
      case 3:
        XCUIDevice.shared.press(.home)
        Thread.sleep(forTimeInterval: 1.5)
        app.activate()
        Thread.sleep(forTimeInterval: 1.5)
        app.typeKey("/", modifierFlags: .shift)
      default: app.typeKey("/", modifierFlags: .shift)
      }
      let came = app.staticTexts["keys"].waitForExistence(timeout: 6)
      tried[arm] += 1
      if !came { wrong[arm] += 1 }
      print(" | arms: launch \(turn), \(names[arm]) \(how): \(came ? "came" : "NONE"): \(said())")
    }
    for (n, name) in names.enumerated() { print(" | arms: \(name): \(wrong[n]) wrong of \(tried[n])") }
  }
}
