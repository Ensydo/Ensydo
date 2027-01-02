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

  @MainActor func testTrialLateTap() { late(["tap"], ["once"], [0, 0.4, 0.8, 1.2, 2], 3) }
  @MainActor func testTrialLateDrop() { late(["drop"], ["once"], [0, 0.4, 0.8, 1.2, 2], 2) }
  @MainActor func testTrialLateAgain() { late(["tap", "drop"], ["again"], [0.8, 1.2, 2], 2) }

  /// How slow a finger may be before iOS takes a scroll for a held row. With a standstill as it goes down too.
  @MainActor private func slow(_ rounds: Int, _ ways: [(CGFloat, Double)]) {
    struct Said: Decodable { let down: Double; let lifted: Double?; let path: [[Double]]; let y: Double; let stall: Double
      let by: [String]
    }
    func last() -> Said? {
      let data = (try? Data(contentsOf: URL(filePath: "/tmp/ensydo-touches.json"))) ?? Data()
      return (try? JSONDecoder().decode([Said].self, from: data))?.last
    }
    let app = XCUIApplication()
    app.launchArguments = [
      "-demo", "YES", "-long", "YES", "-list", "Moving to the new flat", "-density", "normal",
    ]
    app.start()
    XCTAssert(app.staticTexts["page title"].firstMatch.waitForExistence(timeout: 20))
    Thread.sleep(forTimeInterval: 1.5)
    try? "none 0 once".write(toFile: "/tmp/ensydo-late.txt", atomically: true, encoding: .utf8)
    func drag(_ way: CGFloat, _ speed: CGFloat) {
      let from = app.coordinate(withNormalizedOffset: CGVector(dx: 0.6, dy: 0.6))
      from.press(
        forDuration: 0.05, thenDragTo: from.withOffset(CGVector(dx: 0, dy: way)),
        withVelocity: XCUIGestureVelocity(rawValue: speed), thenHoldForDuration: 0.4)
      Thread.sleep(forTimeInterval: 0.8)
    }
    drag(-150, 200)
    for round in 0..<rounds {
      for number in 0..<ways.count {
        let (speed, stall) = ways[(number + (round * 7 / 3)) % ways.count]
        let before = last()
        try? "touch \(stall) once".write(toFile: "/tmp/ensydo-late.txt", atomically: true, encoding: .utf8)
        drag((before?.y ?? 0) > 60 ? 70 : -70, speed)
        guard let now = last(), now.down != before?.down else {
          print(" | SLOW \(speed) \(stall) no touch")
          continue
        }
        let ten = now.path.first { abs($0[1]) >= 10 }?[0] ?? -1
        let first = now.path.first { $0[1] != 0 }?[0] ?? -1
        let lifted = now.lifted.map { String(format: "LIFTED %.2f", $0 - now.down) } ?? "SCROLLED"
        print(
          " | SLOW \(Int(speed)) \(stall) \(lifted) "
            + String(format: "first %.2f ten %.2f stall %.2f y %.0f ", first, ten, now.stall, now.y)
            + now.by.joined(separator: ", "))
      }
    }
  }

  @MainActor func testTrialSlow() { slow(32, [(40, 0), (120, 0)]) }
  @MainActor func testTrialSlowOthers() { slow(8, [(20, 0), (60, 0), (80, 0), (200, 0)]) }
  @MainActor func testTrialSlowStill() { slow(10, [(40, 0.3), (120, 0.3), (120, 0.6), (400, 0.6), (400, 1)]) }
}
