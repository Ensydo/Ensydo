import XCTest

/// The first start and Settings for those who need them otherwise: Apple's own accessibility
/// audit for names VoiceOver can say and for what's big enough to hit. Its checks of contrast and
/// growing text report disabled buttons and text that does grow; shots.sh has pictures in large text.
nonisolated extension TourTests {
  private struct Screen {
    let name: String
    /// Words only it has: the audit isn't of another screen.
    let title: String
    let arguments: [String]
    /// How often it's scrolled on, for what's further down.
    var further = 0
  }

  @MainActor func testAccessibleSettings() throws {
    var screens = [
      Screen(name: "welcome", title: "Restore from backup", arguments: ["-fresh", "YES"])
    ]
    let signIn = [
      ("YES", "Log in"), ("signup", "Create your account"), ("mailed", "Check your email"),
      ("code", "Enter the code"), ("forgot", "Reset your password"),
      ("unlock", "Enter your recovery key"), ("invitation", "Join with an invitation"),
    ]
    for (part, title) in signIn {
      screens.append(
        Screen(name: "signin \(part)", title: title, arguments: ["-fresh", "YES", "-signin", part]))
    }
    let pages = [
      ("all", "Settings", 2), ("account", "Account", 0), ("profile", "Profile", 0),
      ("appearance", "Appearance", 1), ("notifications", "Notifications", 1),
      ("general", "Language & region", 0), ("calendars", "Calendars", 1), ("tags", "Tags", 0),
      ("templates", "Templates", 0), ("data", "Backup & export", 2),
      ("privacy", "Privacy & security", 2), ("import", "Import", 0), ("todoist", "Todoist", 0),
      ("plan", "Plan", 1), ("yourfeedback", "Feedback", 0), ("help", "Help", 1),
      ("about", "About", 1), ("licenses", "Open-source licenses", 0),
    ]
    for (page, title, further) in pages {
      let plan = page == "plan" ? ["-plan", "trial"] : []
      let arguments = ["-demo", "YES", "-tab", "lists", "-settings", page] + plan
      screens.append(
        Screen(name: "settings \(page)", title: title, arguments: arguments, further: further))
    }
    var found: [String] = []
    for screen in screens {
      let app = XCUIApplication()
      app.launchArguments = screen.arguments
      let filled = XCTDarwinNotificationExpectation(notificationName: "com.ensydo.ios.demo-filled")
      app.launch()
      let title = app.descendants(matching: .any)[screen.title].firstMatch
      XCTAssert(title.waitForExistence(timeout: 20), "\(screen.name) isn't there")
      if screen.name == "settings calendars" { try hoursStay(app) }
      Thread.sleep(forTimeInterval: 1)
      // The demo's tasks come in for some seconds, on the page and on Browse behind it. The audit
      // was at it meanwhile, and could name something that was gone by then (29 Dec).
      if screen.arguments.contains("-demo") {
        wait(for: [filled], timeout: 60)
        Thread.sleep(forTimeInterval: 1)
      }
      found += audit(app, screen.name)
      for _ in 0..<screen.further {
        app.swipeUp()
        Thread.sleep(forTimeInterval: 1)
        found += audit(app, "\(screen.name), further down")
      }
    }
    XCTAssert(found.isEmpty, "\(found.count) found:\n\(found.joined(separator: "\n"))")
  }

  /// The calendars came in above the planning hours once those were there, and pushed them down.
  /// Main's audit was at it just then, and named a row that was gone (29 Dec).
  @MainActor private func hoursStay(_ app: XCUIApplication) throws {
    var ids: Set<String> = []
    func collect(_ element: any XCUIElementSnapshot) {
      ids.insert(element.identifier)
      element.children.forEach(collect)
    }
    for _ in 0..<40 {
      ids = []
      collect(try app.snapshot())
      if ids.contains("add calendar") { return }
      XCTAssertFalse(ids.contains("plan 1"), "the planning hours are there before the calendars")
      Thread.sleep(forTimeInterval: 0.25)
    }
    XCTFail("the calendars didn't come")
  }

  @MainActor private func audit(_ app: XCUIApplication, _ name: String) -> [String] {
    // On a busy Mac it can tell of something that went as the page came, without saying what:
    // then it looks once more, and what it finds then counts, as does all it could name before.
    let (named, unnamed) = look(app, name)
    if unnamed.isEmpty { return named }
    let again = look(app, name)
    return named + again.named.filter { !named.contains($0) } + again.unnamed
  }

  @MainActor private func look(
    _ app: XCUIApplication, _ name: String
  ) -> (named: [String], unnamed: [String]) {
    var named: [String] = []
    var unnamed: [String] = []
    // It can also run out of its own time there.
    for _ in 0..<3 {
      named = []
      unnamed = []
      do {
        try app.performAccessibilityAudit(for: [.sufficientElementDescription, .hitRegion]) { issue in
          // A field lies in a box as high as a finger needs, which takes the tap for it.
          let kind = issue.element?.elementType
          let field = kind == .textField || kind == .secureTextField
          if field, issue.auditType == .hitRegion { return true }
          if let it = issue.element {
            let what = "\(it.elementType.rawValue) “\(it.label)” \(it.frame)"
            named.append("\(name): \(issue.compactDescription) | \(what)")
          } else {
            unnamed.append("\(name): \(issue.compactDescription) | no element")
          }
          return true
        }
        break
      } catch {
        named.append("\(name): \(error.localizedDescription)")
      }
    }
    return (named, unnamed)
  }
}
