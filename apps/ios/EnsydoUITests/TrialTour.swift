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
  /// The five drags of testTitleMoves again and again, its looks at the page between them too.
  @MainActor private func again(_ rounds: Int, _ first: CGFloat, _ second: CGFloat) {
    struct Said: Decodable {
      let down: Double, reached: Double, stall: Double, y: Double
      let lifted: Double?, up: Double?
      let path: [[Double]], by: [String]
    }
    struct Look: Decodable { let at: Double, stack: [String] }
    struct Stood: Decodable { let from: Double, to: Double, computed: Double, looks: [Look] }
    func last() -> Said? {
      let data = (try? Data(contentsOf: URL(filePath: "/tmp/ensydo-touches.json"))) ?? Data()
      return (try? JSONDecoder().decode([Said].self, from: data))?.last
    }
    try? FileManager.default.removeItem(atPath: "/tmp/ensydo-late.txt")
    let app = XCUIApplication()
    app.launchArguments = [
      "-demo", "YES", "-long", "YES", "-list", "Moving to the new flat", "-density", "normal",
    ]
    for round in 0..<rounds {
      for speed in round % 2 == 0 ? [first, second] : [second, first] {
        app.start()
        let title = app.staticTexts["page title"].firstMatch
        XCTAssert(title.waitForExistence(timeout: 20))
        Thread.sleep(forTimeInterval: 1.5)
        for (number, way) in [CGFloat(-36), -120, -200].enumerated() {
          let before = last()
          let from = app.coordinate(withNormalizedOffset: CGVector(dx: 0.6, dy: 0.6))
          from.press(
            forDuration: 0.05, thenDragTo: from.withOffset(CGVector(dx: 0, dy: way)),
            withVelocity: XCUIGestureVelocity(rawValue: speed), thenHoldForDuration: 0.4)
          Thread.sleep(forTimeInterval: 0.4)
          _ = title.frame
          _ = title.frame
          let head = " | AGAIN \(Int(speed)) \(number + 1) "
          guard let now = last(), now.down != before?.down else {
            print(head + "no touch")
            continue
          }
          let start = now.path.first { $0[1] != 0 }?[0] ?? -1
          let ten = now.path.first { abs($0[1]) >= 10 }?[0] ?? -1
          var gap = 0.0
          for (one, next) in zip(now.path, now.path.dropFirst()) where one[0] < 1 {
            gap = max(gap, next[0] - one[0])
          }
          print(
            head + (now.lifted.map { String(format: "LIFTED %.2f", $0 - now.down) } ?? "SCROLLED")
              + String(
                format: " late %.3f first %.2f ten %.2f gap %.2f stall %.2f y %.0f ",
                now.reached - now.down, start, ten, gap, now.stall, now.y)
              + now.by.joined(separator: ", "))
          // What the main thread was at while it stood still from 0.2 to 0.72 s after the finger came.
          let data = (try? Data(contentsOf: URL(filePath: "/tmp/ensydo-still.json"))) ?? Data()
          let stood = (try? JSONDecoder().decode([Stood].self, from: data)) ?? []
          for one in stood where one.to > now.down + 0.2 && one.from < now.down + 0.72 {
            print(String(format: " | STOOD %.3f to %.3f computed %.3f", one.from - now.down, one.to - now.down, one.computed))
            for look in now.lifted != nil || number == 2 ? Array(one.looks.prefix(12)) : [] {
              print(String(format: " | LOOK %.3f ", look.at - now.down) + look.stack.joined(separator: " < "))
            }
          }
          if now.lifted != nil {
            print(" | AGAIN   path " + now.path.map { String(format: "%.2f:%.0f", $0[0], $0[1]) }.joined(separator: " "))
          }
        }
      }
    }
  }
  @MainActor func testTrialAgainOne() { again(14, 40, 120) }
  @MainActor func testTrialAgainTwo() { again(14, 120, 40) }
}
