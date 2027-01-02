import XCTest

/// Trial only.
nonisolated private struct Said: Decodable { let at: Double; let what: String }

nonisolated extension TourTests {
  @MainActor private func say(_ name: String) {
    let data = (try? Data(contentsOf: URL(filePath: "/tmp/ensydo-focus.json"))) ?? Data()
    let all = (try? JSONDecoder().decode([Said].self, from: data)) ?? []
    let drop = all.first?.at ?? 0
    for one in all { print(String(format: " | trial: \(name): %.2f s ", one.at - drop) + one.what) }
  }

  @MainActor private func routines(_ more: [String]) -> XCUIApplication {
    let app = XCUIApplication()
    app.launchArguments = ["-demo", "YES", "-routines", "YES"] + more
    app.start()
    XCTAssert(app.buttons["routines-all"].waitForExistence(timeout: 20))
    Thread.sleep(forTimeInterval: 1.5)
    app.buttons["routines-all"].tap()
    XCTAssert(app.any("open Read").waitForExistence(timeout: 20))
    Thread.sleep(forTimeInterval: 1.5)
    return app
  }

  @MainActor private func drop(_ app: XCUIApplication) {
    app.buttons["add routine"].coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
      .drag(
        "the plus of routines",
        to: app.any("open Read").coordinate(withNormalizedOffset: CGVector(dx: 0.4, dy: 0.1)), list: false)
  }

  /// Whether iOS refuses the focus while the keyboard is put away.
  @MainActor func testTrialProbe() {
    let app = routines(["-probe", "YES"])
    for _ in 0..<8 {
      drop(app)
      Thread.sleep(forTimeInterval: 6)
    }
    say("probe")
  }

  @MainActor private func hushed(_ name: String, _ more: [String]) {
    let app = routines(["-hush", "3"] + more)
    drop(app)
    let field = app.textFields["routine name"]
    XCTAssert(field.waitForExistence(timeout: 15))
    Thread.sleep(forTimeInterval: 8)
    say(name)
    field.enter("Yoga")
  }

  @MainActor func testTrialHushedAsBefore() { hushed("as before", ["-once", "YES"]) }
  @MainActor func testTrialHushedAsksAgain() { hushed("asks again", []) }
  @MainActor func testTrialHushedAsksAgainTwice() { hushed("asks again 2", []) }
}
