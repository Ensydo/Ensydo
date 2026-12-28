import XCTest

extension XCTestCase {
  /// Waits for an element, past what iOS asks meanwhile (save the password, notifications).
  @MainActor func seePastQuestions(_ e: XCUIElement, _ what: String, in app: XCUIApplication) {
    let home = XCUIApplication(bundleIdentifier: "com.apple.springboard")
    var covered = 0
    for _ in 0..<60 {
      if e.exists && e.isHittable { return }
      var asked = false
      for (from, name) in [(home, "Allow"), (home, "Not Now"), (app, "Not Now")] {
        let button = from.buttons[name]
        if button.exists {
          button.tap()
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
}
