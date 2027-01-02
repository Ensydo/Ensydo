import XCTest

/// A touch as the app saw it (Ensydo/TouchLog.swift): a test that lost one can say whether it was the
/// Mac or the app.
nonisolated struct Touch: Decodable {
  let down: Double
  let reached: Double
  let up: Double?
  let lifted: Double?
  let carried: Double?
  let stall: Double
  let around: [String]?

  /// The Mac was late with it: it reached the app or was lifted late, or the app stood still and it
  /// was never lifted. On time it's there within 0.1 s and lifted after 0.7 s at most (24 of 24).
  var late: Bool {
    if reached - down > 1 { return true }
    guard let lifted else { return stall > 1 }
    return lifted - down > 2
  }

  /// All of it reached the app only once the finger was gone: a list doesn't take that for a drag.
  var afterUp: Bool { up.map { reached > $0 } ?? false }

  /// The app was seen to go on all the while the finger was down, and had nothing of it by then. Its
  /// watch is good to 0.02 s: that much more on both sides.
  func missed(whileFree free: [Free]) -> Bool {
    guard let up, afterUp else { return false }
    return free.contains { $0.from <= down - 0.02 && up + 0.02 <= $0.to }
  }

  /// All since the app started.
  static var all: [Touch] {
    guard let log = try? Data(contentsOf: URL(filePath: "/tmp/ensydo-touches.json")) else { return [] }
    return (try? JSONDecoder().decode([Touch].self, from: log)) ?? []
  }

  /// In the job's log too, in every run: shots.sh passes on lines that begin so.
  static func tell(_ what: String, _ touch: Touch?) {
    guard let touch else { return print(" | touch: \(what): never reached the app") }
    func after(_ time: Double?) -> String {
      time.map { String(format: "%.2f s", $0 - touch.down) } ?? "never"
    }
    print(
      " | touch: \(what): reached the app after \(after(touch.reached)), let go \(after(touch.up)),"
        + " lifted \(after(touch.lifted)), carried \(after(touch.carried)),"
        + String(format: " longest standstill %.2f s", touch.stall))
    for line in touch.around ?? [] { print(" | touch:   \(line)") }
  }
}

extension XCUICoordinate {
  /// Holds what's here and drags it there. On a busy Mac iOS may lift it only once the finger is
  /// there already: it's never carried then, and nothing has changed. Only that is done over, at most
  /// twice, and only when the touch was late. One that was on time and never carried, or carried to
  /// the wrong place, is the app's fault. Only a list can say that it's carried; elsewhere being
  /// lifted has to do.
  @MainActor func drag(_ what: String, to end: XCUICoordinate, list: Bool = true) {
    for turn in 1...3 {
      let before = Touch.all.count
      // Held longer first, a row's menu opens instead. Long at the end: iOS lets it follow the finger
      // seconds after it's lifted.
      press(forDuration: 0.5, thenDragTo: end, withVelocity: .slow, thenHoldForDuration: 12)
      Thread.sleep(forTimeInterval: 0.6)
      let touch = Touch.all.dropFirst(before).last
      Touch.tell(what, touch)
      if (list ? touch?.carried : touch?.lifted) != nil { return }
      // Never reached the app at all: late too.
      guard turn < 3, touch?.late ?? true else { break }
      print(" | touch: \(what): REPEATED, it was late and never carried (\(turn) of 2)")
    }
    XCTFail("\(what) was never carried")
  }
}

/// A stretch in which the app's main thread went on all the time, as its watch saw it
/// (Ensydo/StillLog.swift), by the same clock as the touches. Between two of them it stood still for
/// 0.08 s or more, or nobody watched.
nonisolated struct Free: Decodable {
  let from: Double
  let to: Double

  static var all: [Free] {
    guard let log = try? Data(contentsOf: URL(filePath: "/tmp/ensydo-free.json")) else { return [] }
    return (try? JSONDecoder().decode([Free].self, from: log)) ?? []
  }

  /// What lies between them and reaches into a time, in seconds from its start.
  static func gaps(in free: [Free], from start: Double, to end: Double) -> String {
    let gaps = zip(free, free.dropFirst()).filter { $0.to < end && $1.from > start }
      .map { String(format: "%.3f to %.3f s", $0.to - start, $1.from - start) }
    return gaps.isEmpty ? "none" : gaps.joined(separator: ", ")
  }
}

extension XCUIApplication {
  /// Swipes up, slowly. In run 53120446988 the finger was down for 0.27 s, the main thread free all
  /// that time, and the app got the swipe only 0.82 s after it began; a standstill noted from 0.72 s
  /// on came after the finger had gone. The page stood still. Why iOS was late isn't known. Only that
  /// is done over, at most twice: the app has the touch, it came after its own end, the watch proves
  /// that the main thread was free from its start to its end, and `mark`, which scrolling moves, is
  /// where it was. Anything else isn't: the test's own checks say what's wrong then. Only for
  /// testUpcomingStays' first swipe.
  @MainActor func swipeUpUnlessLate(_ what: String, moving mark: XCUIElement) {
    let place = mark.frame
    for turn in 1...3 {
      let before = Touch.all.count
      swipeUp(velocity: .slow)
      Thread.sleep(forTimeInterval: 1)
      let touch = Touch.all.dropFirst(before).last
      Touch.tell(what, touch)
      let free = Free.all
      guard turn < 3, let touch, let up = touch.up, touch.missed(whileFree: free),
        mark.frame == place
      else { return }
      print(
        " | touch: \(what): REPEATED, it came after the finger had gone (\(turn) of 2):"
          + String(
            format: " down %.3f, up %.3f, arrived %.3f;", touch.down, up, touch.reached)
          + " standstills from down to arrival:"
          + " \(Free.gaps(in: free, from: touch.down, to: touch.reached))")
    }
  }
}

/// TRIALS, never to land.
nonisolated extension TourTests {
  /// Does a switch in an opened group lose a tap, and does our own touch log change that? With the log
  /// in one launch, without it in the next.
  @MainActor func testSwitchTaps() { switchTaps(from: 0) }
  @MainActor func testSwitchTapsToo() { switchTaps(from: 7) }

  /// Trial only: the switch's tap while the app stands still, with and without the touch log.
  @MainActor private func switchTaps(from first: Int) {
    let stands: [(how: String, ms: Int)] = [
      ("none", 0), ("after", 60), ("after", 120), ("after", 300), ("in", 120), ("often", 120),
      ("often", 200),
    ]
    let start = Date.now
    var tried = Array(repeating: 0, count: 14)
    var lost = Array(repeating: 0, count: 14)
    var turn = first
    while Date.now.timeIntervalSince(start) < 27 * 60 {
      let arm = turn % 14
      turn += 1
      let stand = stands[arm % 7]
      let logged = arm < 7
      let name = "\(stand.how) \(stand.ms) ms, \(logged ? "log" : "none")"
      let app = XCUIApplication()
      app.launchArguments = ["-demo", "YES", "-settings", "appearance"]
      if stand.ms > 0 { app.launchArguments += ["-stand", stand.how, "-standms", "\(stand.ms)"] }
      app.terminate()
      if logged { app.start() } else { app.launch() }
      let choose = app.descendants(matching: .any)["choose buttons"].firstMatch
      for _ in 0..<6 where !(choose.exists && choose.isHittable) { app.swipeUp() }
      guard choose.waitForExistence(timeout: 15) else {
        print(" | switch: \(name): no group")
        continue
      }
      choose.tap()
      let toggle = app.switches["detail priority"].firstMatch
      if !toggle.waitForExistence(timeout: 8) {
        print(" | switch: \(name): the group's tap LOST")
        choose.tap()
        guard toggle.waitForExistence(timeout: 8) else { continue }
      }
      for tap in 1...5 {
        let was = toggle.value as? String ?? "?"
        toggle.switches.firstMatch.tap()
        let until = Date.now.addingTimeInterval(4)
        while toggle.value as? String == was, Date.now < until {}
        let took = toggle.value as? String != was
        tried[arm] += 1
        if !took { lost[arm] += 1 }
        print(" | switch: \(name), tap \(tap): \(took ? "took" : "LOST")")
        if logged, !took || tap == 1 {
          Thread.sleep(forTimeInterval: 1.3)
          Touch.tell("switch \(name), tap \(tap)", Touch.all.last)
        }
      }
    }
    for arm in 0..<14 {
      let stand = stands[arm % 7]
      print(
        " | switch: \(stand.how) \(stand.ms) ms, \(arm < 7 ? "log" : "none"):"
          + " \(lost[arm]) lost of \(tried[arm])")
    }
  }

  /// How much later than the finger may the app hear of it, and a row is still lifted? Held 0.04 s less
  /// stands for a touch that comes 0.04 s later. At today's speed, and setting off more slowly.
  @MainActor func testDragMargins() {
    let arms: [(hold: Double, speed: Double)] = [(0.5, 250), (0.5, 120), (0.46, 250), (0.46, 120)]
    let start = Date.now
    var tried = [0, 0, 0, 0]
    var missed = [0, 0, 0, 0]
    var menus = [0, 0, 0, 0]
    var turn = 0
    while Date.now.timeIntervalSince(start) < 27 * 60 {
      let app = XCUIApplication()
      app.launchArguments = ["-demo", "YES", "-tab", "today", "-toast", "1"]
      app.terminate()
      app.start()
      let row = app.any("open Water the plants")
      guard row.waitForExistence(timeout: 30) else {
        print(" | margin: no Today")
        continue
      }
      for _ in 1...8 {
        let arm = turn % 4
        turn += 1
        guard row.exists, row.isHittable else { break }
        let from = row.coordinate(withNormalizedOffset: CGVector(dx: 0.3, dy: 0.5))
        let before = Touch.all.count
        from.press(
          forDuration: arms[arm].hold, thenDragTo: from.withOffset(CGVector(dx: 0, dy: 60)),
          withVelocity: XCUIGestureVelocity(rawValue: arms[arm].speed), thenHoldForDuration: 1)
        Thread.sleep(forTimeInterval: 0.6)
        let touch = Touch.all.dropFirst(before).last
        let menu = app.buttons["Delete"].firstMatch.exists
        tried[arm] += 1
        if touch?.lifted == nil { missed[arm] += 1 }
        if menu { menus[arm] += 1 }
        let what = "held \(arms[arm].hold) s, \(Int(arms[arm].speed)) a second"
        Touch.tell("margin, \(what), menu \(menu)", touch)
        if menu { break }
      }
    }
    for arm in 0..<4 {
      print(
        " | margin: held \(arms[arm].hold) s, \(Int(arms[arm].speed)) a second:"
          + " \(missed[arm]) not lifted and \(menus[arm]) menus of \(tried[arm])")
    }
  }
}
