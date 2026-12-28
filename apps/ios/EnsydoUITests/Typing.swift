import XCTest

extension XCUIElement {
  /// Types, and waits until it's all in the field: a simulator's keyboard can take ten seconds and
  /// more to wake up, and what's tapped meanwhile finds the field empty.
  @MainActor func enter(_ text: String) {
    typeText(text)
    for _ in 0..<80 {
      let there = value as? String
      // A password field tells its dots.
      if there == text || (elementType == .secureTextField && there?.count == text.count) { return }
      Thread.sleep(forTimeInterval: 0.5)
    }
    XCTFail("typed, but it never got into the field")
  }
}

extension XCUIApplication {
  /// A field that grows with its text: a text view to the tests, or a text field, as iOS likes.
  @MainActor func field(_ id: String) -> XCUIElement {
    descendants(matching: .any).matching(identifier: id).firstMatch
  }
  /// Waits for a row, scrolling down for it: a list doesn't have the ones below the screen.
  @MainActor func scrolls(to row: XCUIElement, within seconds: TimeInterval) -> Bool {
    let end = Date.now.addingTimeInterval(seconds)
    while !row.waitForExistence(timeout: 3) {
      if Date.now > end { return false }
      swipeUp()
    }
    return true
  }
  /// Whatever kind iOS gives it.
  @MainActor func any(_ id: String) -> XCUIElement {
    descendants(matching: .any).matching(identifier: id).firstMatch
  }
}

extension XCUIElement {
  @MainActor var stringValue: String? { value as? String }
}
