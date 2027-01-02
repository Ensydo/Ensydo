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
private nonisolated struct Noted: Decodable {
  let down: Double
  let began: Double
  let up: Double?
  let ended: Double?
}

private nonisolated struct Stood: Decodable {
  struct Look: Decodable {
    let at: Double
    let stack: [String]
  }
  let from: Double
  let to: Double
  let computed: Double
  let starved: Double
  let looks: [Look]
}

private nonisolated func read<T: Decodable>(_ name: String, as: [T].Type) -> [T] {
  guard let data = try? Data(contentsOf: URL(filePath: "/tmp/ensydo-\(name).json")) else { return [] }
  return (try? JSONDecoder().decode([T].self, from: data)) ?? []
}

nonisolated extension TourTests {
  /// Trial only: how long the real page stands still under a tap on a switch, and at what, with our
  /// touch log and without it. testDetailActions' own way there, one launch each.
  @MainActor func testSwitchTaps() {
    let start = Date.now
    var tried: [String: Int] = [:]
    var lost: [String: Int] = [:]
    var longest: [String: [Double]] = [:]
    var turn = 0
    while Date.now.timeIntervalSince(start) < 26 * 60 {
      let arm = turn % 2 == 0 ? "no log" : "touch log"
      turn += 1
      for name in ["quiet", "still"] {
        try? FileManager.default.removeItem(atPath: "/tmp/ensydo-\(name).json")
      }
      let app = XCUIApplication()
      app.launchArguments = [
        "-demo", "YES", "-settings", "appearance", "-stand", "quiet", "-standms", "0",
      ]
      if arm == "touch log" { app.launchArguments += ["-touches", "YES"] }
      app.terminate()
      app.launch()
      let choose = app.descendants(matching: .any)["choose buttons"].firstMatch
      _ = choose.waitForExistence(timeout: 30)
      for _ in 0..<6 where !(choose.exists && choose.isHittable) { app.swipeUp() }
      guard choose.exists else {
        print(" | quiet: no page")
        continue
      }
      choose.tap()
      for (place, id) in ["priority", "comment", "pin"].enumerated() {
        let toggle = app.switches["detail \(id)"].firstMatch
        for _ in 0..<4 where !(toggle.exists && toggle.isHittable) { app.swipeUp(velocity: .slow) }
        guard toggle.exists else { continue }
        let was = toggle.value as? String
        toggle.switches.firstMatch.tap()
        let until = Date.now.addingTimeInterval(3)
        while toggle.value as? String == was, Date.now < until {}
        let gone = toggle.value as? String == was
        Thread.sleep(forTimeInterval: 0.8)
        let key = "\(arm), \(place == 0 ? "first" : "later") switch"
        tried[key, default: 0] += 1
        if gone { lost[key, default: 0] += 1 }
        guard let touch = read("quiet", as: [Noted].self).last, let up = touch.up, let ended = touch.ended
        else {
          print(" | quiet: \(key): \(gone ? "LOST" : "took"), touch not noted")
          continue
        }
        let near = read("still", as: [Stood].self).filter { $0.to > touch.down && $0.from < ended }
        let most = near.map { min($0.to, ended + 0.1) - max($0.from, touch.down) }.max() ?? 0
        longest[key, default: []].append(most)
        print(
          " | quiet: \(key): \(gone ? "LOST" : "took"),"
            + String(
              format: " heard %.3f, up %.3f, heard up %.3f, longest still %.3f",
              touch.began - touch.down, up - touch.down, ended - touch.down, most))
        for one in near {
          print(
            String(
              format: " | quiet:   %.3f to %.3f, computed %.3f, starved %.3f", one.from - touch.down,
              one.to - touch.down, one.computed, one.starved))
          for look in one.looks where look.at - touch.down < 0.3 {
            let way = look.stack.prefix(40).enumerated().filter { $0.offset < 7 || $0.element.hasPrefix("Ensydo") }
            let names = way.map { String($0.element.prefix(70)) }.joined(separator: " < ")
            print(String(format: " | quiet:     %.3f ", look.at - touch.down) + names)
          }
        }
      }
    }
    for key in tried.keys.sorted() {
      let all = (longest[key] ?? []).sorted()
      let over = all.filter { $0 >= 0.06 }.count
      print(
        " | quiet sum: \(key): \(lost[key] ?? 0) lost of \(tried[key] ?? 0), stood still 0.06 s or more in"
          + " \(over) of \(all.count), longest "
          + all.suffix(5).map { String(format: "%.3f", $0) }.joined(separator: " "))
    }
  }
}
