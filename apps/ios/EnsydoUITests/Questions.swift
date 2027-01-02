import XCTest

extension XCTestCase {
  /// Waits for an element, past what iOS asks meanwhile (save the password, notifications).
  @MainActor func seePastQuestions(_ e: XCUIElement, _ what: String, in app: XCUIApplication) {
    let home = XCUIApplication(bundleIdentifier: "com.apple.springboard")
    var covered = 0
    for _ in 0..<60 {
      if e.exists, e.standsStill, e.isHittable { return }
      var asked = false
      for (from, name) in [(home, "Allow"), (home, "Not Now"), (app, "Not Now")] {
        let button = from.buttons[name]
        if button.exists {
          button.tap()
          // Closing, it would still swallow the next tap.
          _ = button.waitForNonExistence(timeout: 10)
          asked = true
        }
      }
      // "Save Password?" belongs to another process, and now and then neither the app nor the
      // springboard lists its buttons though it's on the screen: "Not Now" is tapped by its place.
      covered = e.exists && !asked ? covered + 1 : 0
      if covered == 8 {
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.315, dy: 0.625)).tap()
        covered = 0
      }
      Thread.sleep(forTimeInterval: 1)
    }
    XCTFail("not there: \(what)")
  }

  /// iOS asks to save the password up to seconds after the next page is there, and not every time:
  /// it would lie over what's tapped next.
  @MainActor func answerPasswordQuestion(in app: XCUIApplication) {
    let no = app.buttons["Not Now"]
    guard no.waitForExistence(timeout: 10) else { return }
    no.tap()
    _ = no.waitForNonExistence(timeout: 10)
  }
}

extension XCUIElement {
  /// It has a place on the screen and keeps it. Asked whether it can be tapped while its sheet is
  /// still coming, XCTest may find no point to tap and fail the test instead of saying no.
  @MainActor fileprivate var standsStill: Bool {
    guard let before = place else { return false }
    Thread.sleep(forTimeInterval: 0.2)
    return place == before
  }

  /// None while it's gone or has no size yet.
  @MainActor private var place: CGRect? {
    guard let frame = try? snapshot().frame, !frame.isNull, !frame.isInfinite, !frame.isEmpty
    else { return nil }
    return frame
  }
}
