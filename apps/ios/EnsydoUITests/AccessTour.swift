import XCTest

/// The first start and Settings for those who need them otherwise: Apple's own accessibility
/// audit for names VoiceOver can say and for what's big enough to hit. Its checks of contrast and
/// growing text report disabled buttons and text that does grow; the pictures in large text show those.
nonisolated extension TourTests {
  @MainActor func testAccessibleSettings() throws {
    // One by one: the compiler gives up on it as one expression.
    var screens: [(name: String, arguments: [String])] = [("welcome", ["-fresh", "YES"])]
    for part in ["YES", "signup", "mailed", "code", "forgot", "unlock", "invitation"] {
      screens.append((name: "signin \(part)", arguments: ["-fresh", "YES", "-signin", part]))
    }
    let pages = [
      "all", "account", "profile", "appearance", "notifications", "general", "calendars", "tags",
      "templates", "data", "privacy", "import", "todoist", "plan", "yourfeedback", "help", "about",
      "licenses",
    ]
    for page in pages {
      let plan = page == "plan" ? ["-plan", "trial"] : []
      let arguments = ["-demo", "YES", "-tab", "lists", "-settings", page] + plan
      screens.append((name: "settings \(page)", arguments: arguments))
    }
    var found: [String] = []
    for (name, arguments) in screens {
      let app = XCUIApplication()
      app.launchArguments = arguments
      app.launch()
      XCTAssert(app.staticTexts.firstMatch.waitForExistence(timeout: 20), "\(name) stays empty")
      Thread.sleep(forTimeInterval: 2)
      var here: [String] = []
      // On a busy Mac it can run out of its own time.
      for _ in 0..<3 {
        here = []
        do {
          try app.performAccessibilityAudit(for: [.sufficientElementDescription, .hitRegion]) { issue in
            // A field lies in a box as high as a finger needs, which takes the tap for it.
            let field = issue.element.map { [.textField, .secureTextField].contains($0.elementType) }
            if issue.auditType == .hitRegion, field == true { return true }
            let what = issue.element.map { "\($0.elementType.rawValue) “\($0.label)” \($0.frame)" }
            here.append("\(name): \(issue.compactDescription) | \(what ?? "no element")")
            return true
          }
          break
        } catch {
          here.append("\(name): \(error.localizedDescription)")
        }
      }
      found += here
    }
    XCTAssert(found.isEmpty, "\(found.count) found:\n\(found.joined(separator: "\n"))")
  }
}
