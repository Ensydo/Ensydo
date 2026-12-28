import XCTest

/// Settings › Notifications: the test reminder shows as one does.
nonisolated extension TourTests {
  // Runs after testReminder (they go by name), which is the one that sees iOS's question.
  // @feature:reminders.notifications
  @MainActor func testSettingsNotification() throws {
    let app = XCUIApplication()
    app.launchArguments = ["-demo", "YES", "-settings", "notifications"]
    app.launch()

    let send = app.buttons["send test"]
    XCTAssert(send.waitForExistence(timeout: 20), "no button for a test")
    while !send.isHittable { app.swipeUp() }
    send.tap()

    let phone = XCUIApplication(bundleIdentifier: "com.apple.springboard")
    // Asked once in a simulator's life; another test may have answered.
    let allow = phone.alerts.buttons["Allow"]
    if allow.waitForExistence(timeout: 5) { allow.tap() }
    let banner = phone.descendants(matching: .any).matching(
      NSPredicate(format: "label CONTAINS 'Test reminder'"))
    XCTAssert(banner.firstMatch.waitForExistence(timeout: 15), "the test didn't show")
    XCTAssertFalse(app.staticTexts["problem"].exists)
  }
}
