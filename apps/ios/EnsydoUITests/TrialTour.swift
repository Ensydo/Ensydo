import XCTest

/// Trial only.
nonisolated private struct Said: Decodable { let at: Double; let what: String }

nonisolated extension TourTests {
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

  private func said() -> [Said] {
    let data = (try? Data(contentsOf: URL(filePath: "/tmp/ensydo-focus.json"))) ?? Data()
    return (try? JSONDecoder().decode([Said].self, from: data)) ?? []
  }

  /// A standstill while the sheet is built, or while it slides in; opened by a tap or by a drop. Once as
  /// the app is, and with the draft that asks again.
  @MainActor private func late(_ ways: [String], _ asks: [String], _ seconds: [Double], _ rounds: Int) {
    let app = routines([])
    for round in 0..<rounds {
      for (number, wait) in (seconds + seconds).enumerated() {
        for (turn, way) in ways.enumerated() {
          for ask in asks {
            let at = (number + turn + round) % 2 == 0 ? "build" : "slide"
            try? "\(at) \(wait) \(ask)".write(toFile: "/tmp/ensydo-late.txt", atomically: true, encoding: .utf8)
            let before = said().last?.at ?? 0
            if way == "drop" { drop(app) } else { app.buttons["add routine"].tap() }
            Thread.sleep(forTimeInterval: 5 + wait)
            let new = said().filter { $0.at > before }
            let opened = new.first { $0.what == "opens" }?.at ?? 0
            let has = new.contains { $0.what == "field has it" }
            print(" | LATE \(way) \(at) \(wait) \(ask) \(has ? "HAS" : "WITHOUT")")
            for one in new where one.at >= opened {
              print(String(format: " | LATE   %.2f ", one.at - opened) + one.what)
            }
            app.buttons["Cancel"].firstMatch.tap()
            Thread.sleep(forTimeInterval: 2)
          }
        }
      }
    }
  }

  /// testDraggingThePlusAmongRoutines again and again, nothing held up on purpose; on the cards more often.
  @MainActor private func again(_ rounds: Int) {
    try? "none 0 once".write(toFile: "/tmp/ensydo-late.txt", atomically: true, encoding: .utf8)
    func drag(_ app: XCUIApplication, _ plus: String, _ end: XCUICoordinate, _ name: String, _ kind: String) {
      let before = said().last?.at ?? 0
      app.buttons[plus].coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
        .drag("the plus of routines", to: end, list: false)
      let field = app.textFields["routine name"]
      _ = field.waitForExistence(timeout: 15)
      Thread.sleep(forTimeInterval: 5.5)
      let new = said().filter { $0.at > before }
      let opened = new.first { $0.what == "opens" }?.at ?? 0
      let after = new.firstIndex { $0.what.hasPrefix("after 4 s") } ?? new.endIndex
      let has = new[..<after].contains { $0.what == "field has it" }
      print(" | DROP \(kind) \(opened == 0 ? "NO SHEET" : has ? "HAS" : "WITHOUT")")
      for one in new where one.at >= opened {
        print(String(format: " | DROP   %.2f ", one.at - opened) + one.what)
      }
      if !has { field.tap() }
      field.typeText(name)
      app.buttons["save routine"].tap()
    }
    for _ in 0..<rounds {
      let app = XCUIApplication()
      app.launchArguments = ["-demo", "YES", "-routines", "YES"]
      app.start()
      let read = app.buttons["check Read"]
      XCTAssert(read.waitForExistence(timeout: 20))
      Thread.sleep(forTimeInterval: 1.5)
      drag(app, "add", read.coordinate(withNormalizedOffset: CGVector(dx: 0.1, dy: 0.5)), "Vitamins", "circles")
      XCTAssert(app.buttons["check Vitamins"].waitForExistence(timeout: 15))
      Thread.sleep(forTimeInterval: 1)
      app.buttons["routines-all"].tap()
      let row = app.any("open Read")
      XCTAssert(row.waitForExistence(timeout: 20))
      Thread.sleep(forTimeInterval: 1.5)
      drag(app, "add routine", row.coordinate(withNormalizedOffset: CGVector(dx: 0.4, dy: 0.1)), "Yoga", "rows")
      XCTAssert(app.any("open Yoga").waitForExistence(timeout: 15))
      Thread.sleep(forTimeInterval: 1)
      app.segment("Month").tap()
      for name in ["Piano", "Violin", "Cello"] {
        let card = app.any("open Read")
        XCTAssert(card.waitForExistence(timeout: 20))
        Thread.sleep(forTimeInterval: 1.5)
        drag(app, "add routine", card.coordinate(withNormalizedOffset: CGVector(dx: 0.1, dy: 0.5)), name, "cards")
        XCTAssert(app.any("open \(name)").waitForExistence(timeout: 15))
        Thread.sleep(forTimeInterval: 1)
      }
    }
  }

  @MainActor func testTrialDropOne() { again(8) }
  @MainActor func testTrialDropTwo() { again(8) }
}
