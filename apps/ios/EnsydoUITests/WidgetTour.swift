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
    XCUIDevice.shared.press(.home)
    look(2)
    // The page with the app on it: free below its icons.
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
    XCUIDevice.shared.press(.home)
    look(2)
    home.buttons["Add task"].firstMatch.tap()
    let third = "Mop \(ending)"
    add("\(third) today")
    look(2)
    XCUIDevice.shared.press(.home)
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
    XCUIDevice.shared.press(.home)
    see(home.staticTexts["Open Ensydo to log in"].firstMatch, "the widget with nobody", 60)
    XCTAssertFalse(home.buttons["Complete \(third)"].exists, "a deleted task is still there")
    look(2)
  }
}
