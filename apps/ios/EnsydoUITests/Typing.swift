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
  /// Taps it once it stands still, as a person does: a tap goes where it was found, and what's
  /// still sliding in is elsewhere by then. Gives where it was tapped.
  @MainActor @discardableResult func tapAtRest() -> CGRect {
    var last = frame
    for _ in 0..<40 {
      Thread.sleep(forTimeInterval: 0.2)
      let now = frame
      if now == last { break }
      last = now
    }
    tap()
    return last
  }
}

extension XCUIElement {
  /// Turns a switch with one press of 0.15 s, and its value has to follow. For switches only: every
  /// other tap stays as quick as XCUITest makes it, 0.07 s.
  ///
  /// iOS's own switch loses so quick a tap when the app stands still for 0.06 s or more with the finger
  /// down: 17 of 42 at 0.06 s on a page with no log of ours; none of 180 that were held for
  /// 0.15 s. And iOS itself stands still that long now and then at the first touch on a page. So a very
  /// quick tap on a switch can get lost on a phone that stalls, and no test sees that.
  @MainActor func turn(file: StaticString = #filePath, line: UInt = #line) {
    XCTAssertEqual(elementType, .switch, "it isn't a switch", file: file, line: line)
    let before = stringValue ?? ""
    // The row's own element says it's on or off; a tap in its middle doesn't turn it.
    switches.firstMatch.press(forDuration: 0.15)
    let turned = XCTNSPredicateExpectation(
      predicate: NSPredicate(format: "value != %@", before), object: self)
    let result = XCTWaiter().wait(for: [turned], timeout: 10)
    XCTAssertEqual(result, .completed, "the switch didn't turn", file: file, line: line)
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
