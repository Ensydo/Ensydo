import XCTest

/// The app on an iPad (scripts/ipad.sh runs these there, and only there).
nonisolated final class IpadTests: XCTestCase {
  override func setUp() { continueAfterFailure = false }

  @MainActor private func launch(_ arguments: [String]) -> XCUIApplication {
    let app = XCUIApplication()
    app.launchArguments = arguments
    app.start()
    return app
  }

  @MainActor private func see(_ e: XCUIElement, _ what: String, _ seconds: Double = 20) {
    XCTAssert(e.waitForExistence(timeout: seconds), "not there: \(what)")
  }

  @MainActor private func look(_ seconds: Double) { Thread.sleep(forTimeInterval: seconds) }

  @MainActor private func picture(_ app: XCUIApplication, _ name: String) throws {
    guard let out = ProcessInfo.processInfo.environment["PICTURES"] else { return }
    // Drawn again: on its side, the picture itself lies upright and only says it's turned.
    let image = app.screenshot().image
    let upright = UIGraphicsImageRenderer(size: image.size).image { _ in image.draw(at: .zero) }
    try XCTUnwrap(upright.pngData()).write(to: URL(filePath: out).appending(path: name + ".png"))
  }

  /// Every main page, upright and on its side, in light and dark.
  @MainActor func testPictures() throws {
    let pages: [(String, [String])] = [
      ("today", []), ("card", ["-card", "Order internet for the new flat"]),
      ("inbox", ["-tab", "inbox"]), ("upcoming", ["-tab", "upcoming"]),
      ("week", ["-tab", "upcoming", "-upcoming", "week"]),
      ("list", ["-list", "Moving to the new flat"]), ("browse", ["-tab", "lists"]),
      ("calendar", ["-tab", "calendar"]), ("routines", ["-routines", "YES", "-tab", "routines"]),
      ("settings", ["-tab", "lists", "-settings", "all"]), ("new-task", ["-add", "Paint the fence saturday"]),
    ]
    defer {
      XCUIDevice.shared.appearance = .light
      XCUIDevice.shared.orientation = .portrait
    }
    for (side, way) in [("portrait", UIDeviceOrientation.portrait), ("landscape", .landscapeLeft)] {
      XCUIDevice.shared.orientation = way
      for (name, arguments) in pages {
        XCUIDevice.shared.appearance = .light
        let app = launch(["-demo", "YES"] + arguments)
        look(4)
        try picture(app, "\(name)-\(side)-light")
        XCUIDevice.shared.appearance = .dark
        look(2)
        try picture(app, "\(name)-\(side)-dark")
        XCTAssertEqual(app.state, .runningForeground, "\(name) is gone")
      }
    }
  }

  /// Signed by somebody else for their own iPad: the keychain group it was built for is another
  /// team's, and there's no App Group (scripts/signed-again.entitlements). It starts, keeps its keys
  /// and its tasks, and says it can't take what other apps share.
  @MainActor func testSignedAgain() throws {
    var app = launch([])
    let start = app.buttons["get started"]
    see(start, "the start of a new app")
    start.tap()
    let add = app.buttons["add"].firstMatch
    see(add, "the pages", 60)
    add.tap()
    see(app.field("new task"), "quick add")
    app.field("new task").enter("Kept by its own keys")
    app.field("new task").typeText("\n")
    let kept = app.buttons["check Kept by its own keys"]
    see(kept, "the new task")
    app.terminate()
    app = launch([])
    see(kept, "the task after a restart", 60)
    XCTAssertFalse(start.exists, "it starts from nothing")
    try picture(app, "signed-again-restarted")

    let page = try SharingPage(title: "How to stop a dripping tap", picture: SharingPage.leak())
    defer { page.stop() }
    XCUIDevice.shared.system.open(try page.start())
    let safari = XCUIApplication(bundleIdentifier: "com.apple.mobilesafari")
    see(safari.webViews.images["The leak"], "Safari's page", 90)
    see(safari.buttons["ShareButton"].firstMatch, "Safari's Share")
    safari.buttons["ShareButton"].firstMatch.tap()
    see(safari.otherElements["ActivityListView"].cells.firstMatch, "the share sheet", 90)
    let ours = safari.descendants(matching: .any).matching(
      NSPredicate(format: "label == 'Ensydo' AND elementType IN {%d, %d}",
        XCUIElement.ElementType.cell.rawValue, XCUIElement.ElementType.button.rawValue)).firstMatch
    see(ours, "Ensydo in the share sheet")
    ours.tap()
    see(safari.descendants(matching: .any)["share refused"].firstMatch, "that it can't take it")
    try picture(safari, "signed-again-shared")
    safari.buttons["Close"].firstMatch.tap()
    app.activate()
    see(kept, "the app as before")
  }
}
