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
    // The trial: the same pages in turn, once looked at right away, once with the demo filled.
    let tried = screens.filter {
      ["settings import", "settings tags", "settings templates", "settings data"].contains($0.name)
    }
    let end = Date().addingTimeInterval(37 * 60)
    var turn = 0
    while Date() < end {
      let screen = tried[(turn / 2) % tried.count]
      let waits = turn % 2 == 1
      turn += 1
      let app = XCUIApplication()
      app.launchArguments = screen.arguments
      let filled = XCTDarwinNotificationExpectation(notificationName: "com.ensydo.ios.demo-filled")
      let late = XCTDarwinNotificationExpectation(notificationName: "com.ensydo.ios.demo-filled")
      app.launch()
      let title = app.descendants(matching: .any)[screen.title].firstMatch
      guard title.waitForExistence(timeout: 20) else {
        print("TRIAL \(turn) \(screen.name) not there")
        continue
      }
      var came = "-"
      if waits { came = "\(XCTWaiter().wait(for: [filled], timeout: 60) == .completed)" }
      Thread.sleep(forTimeInterval: 1)
      let before = waits ? came : "\(XCTWaiter().wait(for: [filled], timeout: 0.01) == .completed)"
      let start = Date()
      let (named, unnamed) = look(app, screen.name)
      let took = Date().timeIntervalSince(start)
      let after = XCTWaiter().wait(for: [late], timeout: 0.01) == .completed
      print(
        "TRIAL \(turn) \(screen.name) waits=\(waits) filledBefore=\(before) filledAfter=\(after)",
        "took=\(took) named=\(named) unnamed=\(unnamed)")
    }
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
