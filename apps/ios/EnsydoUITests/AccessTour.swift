import XCTest

/// The first start and Settings for those who need them otherwise: Apple's own accessibility
/// audit (names for VoiceOver, contrast, text that grows, and nothing cut off or too small to hit).
nonisolated extension TourTests {
  @MainActor func testAccessibleSettings() throws {
    let start = ["-fresh", "YES"]
    let demo = ["-demo", "YES", "-tab", "lists", "-settings"]
    let screens: [(String, [String])] =
      [("welcome", start)]
      + ["YES", "signup", "mailed", "code", "forgot", "unlock", "invitation"].map {
        ("signin \($0)", start + ["-signin", $0])
      }
      + [
        "all", "account", "profile", "appearance", "notifications", "general", "calendars", "tags",
        "templates", "data", "privacy", "import", "todoist", "yourfeedback", "help",
        "about", "licenses",
      ].map { ("settings \($0)", demo + [$0]) }
      + [("settings plan", ["-plan", "trial"] + demo + ["plan"])]
    var found: [String] = []
    for (name, arguments) in screens {
      let app = XCUIApplication()
      app.launchArguments = arguments
      app.launch()
      XCTAssert(app.staticTexts.firstMatch.waitForExistence(timeout: 20), "\(name) stays empty")
      Thread.sleep(forTimeInterval: 2)
      try app.performAccessibilityAudit { issue in
        let what = issue.element.map { "\($0.elementType.rawValue) “\($0.label)” \($0.frame)" }
        found.append("\(name): \(issue.compactDescription) | \(what ?? "no element")")
        return true
      }
    }
    for one in found { print("AUDIT \(one)") }
    XCTAssert(found.isEmpty, "\(found.count) found:\n\(found.joined(separator: "\n"))")
  }
}
