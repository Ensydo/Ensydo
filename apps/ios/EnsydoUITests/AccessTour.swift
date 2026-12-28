import XCTest

/// The first start and Settings for those who need them otherwise: Apple's own accessibility
/// audit (names for VoiceOver, contrast, text that grows, and nothing cut off or too small to hit).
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
          try app.performAccessibilityAudit { issue in
            let what = issue.element.map { "\($0.elementType.rawValue) “\($0.label)” \($0.frame)" }
            here.append("\(name): \(issue.compactDescription) | \(what ?? "no element")")
            return true
          }
          break
        } catch {
          here.append("\(name): \(error.localizedDescription)")
        }
      }
      for one in here { print("AUDIT \(one)") }
      found += here
    }
    XCTAssert(found.isEmpty, "\(found.count) found:\n\(found.joined(separator: "\n"))")
  }
}
