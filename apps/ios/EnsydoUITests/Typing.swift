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

extension XCUIElement {
  /// Waits until it stands still, as a person does: a tap goes where it was found, and what's
  /// still sliding in is elsewhere by then. Gives where it stands.
  @MainActor @discardableResult func rest() -> CGRect {
    var last = frame
    for _ in 0..<40 {
      Thread.sleep(forTimeInterval: 0.2)
      let now = frame
      if now == last { break }
      last = now
    }
    return last
  }

  /// Taps it once it stands still. Gives where it was tapped.
  @MainActor @discardableResult func tapAtRest() -> CGRect {
    let there = rest()
    tap()
    return there
  }
}

extension XCUIApplication {
  /// A field that grows with its text: a text view to the tests, or a text field, as iOS likes.
  @MainActor func field(_ id: String) -> XCUIElement {
    descendants(matching: .any).matching(identifier: id).firstMatch
  }
  /// Whatever kind iOS gives it.
  @MainActor func any(_ id: String) -> XCUIElement {
    descendants(matching: .any).matching(identifier: id).firstMatch
  }
}

extension XCUIElement {
  @MainActor var stringValue: String? { value as? String }
  /// A title in its field, starting with a link's Markdown.
  @MainActor var isWritten: Bool { stringValue?.hasPrefix("[") == true }
}
