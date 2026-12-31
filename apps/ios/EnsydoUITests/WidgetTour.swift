import XCTest

nonisolated extension TourTests {
  /// The Today widget on the home screen: chosen in iOS' gallery, a task ticked off without the app,
  /// one opened, a new one typed. The person's own profile, for a throwaway one has no widget.
  // @feature:capture.today-widget
  @MainActor func testTodayWidget() {
    let home = XCUIApplication(bundleIdentifier: "com.apple.springboard")
    let app = XCUIApplication()
    func look(_ seconds: Double = 1) { Thread.sleep(forTimeInterval: seconds) }
    func see(_ e: XCUIElement, _ what: String, _ seconds: Double = 20) {
      if e.waitForExistence(timeout: seconds) { return }
      // What there was instead, for the log.
      print(home.debugDescription)
      XCTFail("not there: \(what)")
    }
    func add(_ words: String) {
      let field = app.descendants(matching: .any)["new task"].firstMatch
      see(field, "quick add")
      field.enter(words)
      field.typeText("\n")
    }

    /// The page with this widget: iOS shows any, and the list's widget is on one of its own.
    func showWidget() {
      // Out of the app, then to the first page.
      for _ in 0..<2 {
        XCUIDevice.shared.press(.home)
        look(1.5)
      }
      let ours = home.descendants(matching: .any).matching(
        NSPredicate(format: "identifier == 'widget today' OR label == 'Open Ensydo to log in'"))
      for _ in 0..<3 where !(ours.firstMatch.exists && ours.firstMatch.isHittable) {
        home.swipeLeft()
        look(1.5)
      }
    }

    // The plus doesn't show here that it can be dragged: it would move while it's tapped.
    app.launchArguments = ["-guide", "NO", "-add-demo", "0"]
    app.start()
    let start = app.buttons["get started"]
    if start.waitForExistence(timeout: 10) { start.tap() }
    see(app.tabBars.buttons["Today"], "the tabs")
    app.tabBars.buttons["Today"].tap()
    let ending = Int.random(in: 1000...9999)
    let (first, second) = ("Paint \(ending)", "Sweep \(ending)")
    for title in [first, second] {
      app.buttons["add"].firstMatch.tap()
      add("\(title) !high")
      see(app.buttons["check \(title)"], title)
    }

    // From the gallery, where each size has its picture.
    openGallery(home) { see($0, $1) }
    see(home.staticTexts["Today’s and overdue tasks, to tick off right here."], "the small one")
    look(3)
    home.swipeLeft()
    look(3)
    home.swipeLeft()
    look(3)
    home.buttons.matching(NSPredicate(format: "label CONTAINS 'Add Widget'")).firstMatch.tap()
    look(3)
    XCUIDevice.shared.press(.home)

    // Ticked off there: the app's own list has it done.
    let box = home.buttons["Complete \(first)"].firstMatch
    see(box, "the task in the widget", 60)
    look(2)
    XCUIDevice.shared.appearance = .dark
    look(3)
    XCUIDevice.shared.appearance = .light
    look(2)
    box.tap()
    XCTAssert(box.waitForNonExistence(timeout: 60), "still in the widget")
    XCTAssert(home.buttons["Complete \(second)"].exists, "the other one went too")
    look(2)

    // One opened, with the app running.
    home.buttons["Open \(second)"].firstMatch.tap()
    see(app.buttons["close card"], "the task opened from the widget")
    look(1)
    app.buttons["close card"].tap()
    see(app.buttons["check \(second)"], "Today")
    XCTAssertFalse(app.buttons["check \(first)"].exists, "ticked off in the widget only")

    // And a new one, with the app ended.
    app.terminate()
    showWidget()
    home.buttons["widget add"].firstMatch.tap()
    let third = "Mop \(ending)"
    add("\(third) today")
    look(2)
    showWidget()
    see(home.buttons["Complete \(third)"].firstMatch, "the new task in the widget", 60)
    look(2)

    // Everything deleted: none of it is left on the home screen.
    app.terminate()
    app.launchArguments = ["-guide", "NO", "-settings", "data"]
    app.start()
    let delete = app.buttons["delete everything"].firstMatch
    // At the page's end: it isn't there before that is near.
    _ = delete.waitForExistence(timeout: 15)
    for _ in 0..<6 where !(delete.exists && delete.isHittable) { app.swipeUp() }
    see(delete, "the settings' end")
    delete.tap()
    let sure = app.alerts.buttons["Delete everything"]
    see(sure, "whether to delete everything")
    sure.tap()
    see(app.buttons["get started"], "the start screen")
    showWidget()
    see(home.staticTexts["Open Ensydo to log in"].firstMatch, "the widget with nobody", 60)
    XCTAssertFalse(home.buttons["Complete \(third)"].exists, "a deleted task is still there")
    look(2)
  }

  /// iOS' gallery at Ensydo's widgets, from the page of the home screen with the app on it.
  @MainActor private func openGallery(
    _ home: XCUIApplication, see: @MainActor (XCUIElement, String) -> Void
  ) {
    func look(_ seconds: Double) { Thread.sleep(forTimeInterval: seconds) }
    XCUIDevice.shared.press(.home)
    look(2)
    // Free below its icons.
    home.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.6)).press(forDuration: 2)
    let edit = home.buttons["Edit"].firstMatch
    see(edit, "the home screen being edited")
    edit.tap()
    see(home.buttons["Add Widget"].firstMatch, "Edit's menu")
    look(1)
    home.buttons["Add Widget"].firstMatch.tap()
    let search = home.searchFields.firstMatch
    see(search, "the gallery")
    look(2)
    search.tap()
    search.typeText("Ensydo")
    let ours = home.staticTexts["Ensydo"].firstMatch
    see(ours, "Ensydo in the gallery")
    look(2)
    // SpringBoard says that its rows can't be hit, but the place can.
    ours.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
  }

  /// A list on the home screen: chosen as the widget is added, filled by a tap with the app ended,
  /// ticked off there, added to, and its page opened.
  // @feature:capture.list-widget
  @MainActor func testListWidget() {
    let home = XCUIApplication(bundleIdentifier: "com.apple.springboard")
    let app = XCUIApplication()
    func look(_ seconds: Double = 1) { Thread.sleep(forTimeInterval: seconds) }
    func see(_ e: XCUIElement, _ what: String, _ seconds: Double = 20) {
      if e.waitForExistence(timeout: seconds) { return }
      print(home.debugDescription)
      XCTFail("not there: \(what)")
    }
    func add(_ words: String) {
      let field = app.descendants(matching: .any)["new task"].firstMatch
      see(field, "quick add")
      field.enter(words)
      field.typeText("\n")
    }

    // The plus doesn't show here that it can be dragged: it would move while it's tapped.
    app.launchArguments = ["-guide", "NO", "-add-demo", "0"]
    app.start()
    let start = app.buttons["get started"]
    if start.waitForExistence(timeout: 10) { start.tap() }
    see(app.tabBars.buttons["Inbox"], "the tabs")
    app.tabBars.buttons["Inbox"].tap()
    let ending = Int.random(in: 1000...9999)
    let (first, second) = ("Paint \(ending)", "Sweep \(ending)")
    for title in [first, second] {
      app.buttons["add"].firstMatch.tap()
      add(title)
      see(app.buttons["check \(title)"], title)
    }
    look(2)
    app.terminate()

    openGallery(home) { see($0, $1) }
    // After the Today widget's three sizes.
    look(2)
    for _ in 0..<3 {
      home.swipeLeft()
      look(1)
    }
    see(home.staticTexts["Your tasks from a list you choose"].firstMatch, "the small list widget")
    look(2)
    home.swipeLeft()
    look(2)
    home.buttons.matching(NSPredicate(format: "label CONTAINS 'Add Widget'")).firstMatch.tap()

    // iOS asks for the list right away.
    let which = home.buttons.matching(NSPredicate(format: "label CONTAINS 'Choose'")).firstMatch
    see(which, "which list")
    look(1)
    which.tap()
    let inbox = home.descendants(matching: .any)
      .matching(NSPredicate(format: "label == 'Inbox'")).firstMatch
    see(inbox, "the Inbox to choose")
    look(2)
    inbox.tap()
    look(2)
    XCUIDevice.shared.press(.home)
    look(1)
    XCUIDevice.shared.press(.home)

    // The app isn't running, and knows nothing of it.
    let ask = home.buttons["Tap to show your tasks"].firstMatch
    see(ask, "the widget to be filled", 60)
    look(2)
    ask.tap()
    let box = home.buttons["Complete \(first)"].firstMatch
    see(box, "the task in the widget", 60)
    look(2)
    XCUIDevice.shared.appearance = .dark
    look(3)
    XCUIDevice.shared.appearance = .light
    look(2)
    box.tap()
    XCTAssert(box.waitForNonExistence(timeout: 60), "still in the widget")
    XCTAssert(home.buttons["Complete \(second)"].exists, "the other one went too")

    home.buttons["widget add list"].firstMatch.tap()
    let third = "Mop \(ending)"
    add(third)
    look(2)
    XCUIDevice.shared.press(.home)
    see(home.buttons["Complete \(third)"].firstMatch, "the new task in the widget", 60)
    look(2)
    home.buttons["widget list"].firstMatch.tap()
    see(app.buttons["check \(third)"], "the Inbox")
    XCTAssertFalse(app.buttons["check \(first)"].exists, "ticked off in the widget only")
  }
}
