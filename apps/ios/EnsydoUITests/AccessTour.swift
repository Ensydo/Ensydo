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
      app.launch()
      let title = app.descendants(matching: .any)[screen.title].firstMatch
      XCTAssert(title.waitForExistence(timeout: 20), "\(screen.name) isn't there")
      let came = try? app.snapshot()
      let first = places(came, screen.title)
      Thread.sleep(forTimeInterval: 1)
      found += audit(app, screen.name, since: came)
      let settled = places(try? app.snapshot(), screen.title)
      XCTAssertFalse(first.isEmpty || settled.isEmpty, "\(screen.name) has no title to measure from")
      found += moved(first, settled, screen.name)
      for _ in 0..<screen.further {
        app.swipeUp()
        let scrolled = try? app.snapshot()
        Thread.sleep(forTimeInterval: 1)
        found += audit(app, "\(screen.name), further down", since: scrolled)
      }
    }
    XCTAssert(found.isEmpty, "\(found.count) found:\n\(found.joined(separator: "\n"))")
  }

  /// How far below the page's title each thing is that a snapshot can tell from all others. Not
  /// where on the screen: a sheet that's still coming up takes all of it along.
  @MainActor private func places(
    _ root: (any XCUIElementSnapshot)?, _ title: String
  ) -> [String: CGFloat] {
    guard let root else { return [:] }
    var found: [String: [CGFloat]] = [:]
    // The first pages have words of their own instead of a title, a button's on one.
    var titles: [CGFloat] = []
    func collect(_ element: any XCUIElementSnapshot) {
      let name = element.identifier.isEmpty ? element.label : element.identifier
      if !name.isEmpty, element.frame.height > 0 {
        found["\(element.elementType.rawValue) \(name)", default: []].append(element.frame.minY)
      }
      if element.identifier == "page title" || element.label == title, element.frame.height > 0 {
        titles.append(element.frame.minY)
      }
      element.children.forEach(collect)
    }
    collect(root)
    guard let top = titles.min() else { return [:] }
    return found.compactMapValues { $0.count == 1 ? $0[0] - top : nil }
  }

  /// What went up or down on a page nobody touched: something came in above it. The audit alone
  /// can miss it, as it looks again when what it found has gone (Settings > Calendars, 29 Dec).
  private func moved(
    _ before: [String: CGFloat], _ after: [String: CGFloat], _ name: String
  ) -> [String] {
    before.compactMap { key, y in
      guard let now = after[key], abs(now - y) > 2 else { return nil }
      return "\(name): “\(key)” moved by \(Int(now - y)) as the page came"
    }.sorted()
  }

  /// Everything on the screen and behind a sheet, a line each.
  @MainActor private func all(_ root: any XCUIElementSnapshot) -> [String] {
    let name = "\(root.elementType.rawValue) “\(root.label)” \(root.identifier) \(root.frame)"
    return [name] + root.children.flatMap(all)
  }

  /// In the log, for a finding that can't say what it's about: what came, went or moved since
  /// `before`. Nothing here decides whether the test passes.
  @MainActor private func tell(
    _ unnamed: [String], _ app: XCUIApplication, since before: (any XCUIElementSnapshot)?
  ) {
    guard !unnamed.isEmpty else { return }
    print("UNNAMED \(unnamed.joined(separator: "; "))")
    guard let before, let now = try? app.snapshot() else { return print("UNNAMED no snapshot") }
    let was = all(before)
    let changes = all(now).difference(from: was)
    print("UNNAMED \(changes.count) changes, \(was.count) elements before")
    for change in changes.prefix(80) {
      switch change {
      case .insert(_, let element, _): print("UNNAMED + \(element)")
      case .remove(_, let element, _): print("UNNAMED - \(element)")
      }
    }
  }

  @MainActor private func audit(
    _ app: XCUIApplication, _ name: String, since before: (any XCUIElementSnapshot)?
  ) -> [String] {
    // On a busy Mac it can tell of something that went as the page came, without saying what:
    // then it looks once more, and what it finds then counts, as does all it could name before.
    let (named, unnamed) = look(app, name)
    if unnamed.isEmpty { return named }
    tell(unnamed, app, since: before)
    let between = try? app.snapshot()
    let again = look(app, name)
    tell(again.unnamed, app, since: between)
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
