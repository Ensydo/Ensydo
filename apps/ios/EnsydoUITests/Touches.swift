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

extension XCUIApplication {
  /// Swipes up, slowly. In run 53120446988 the whole swipe reached an idle app 0.55 s after the finger
  /// had gone, and the page stood still; why iOS was late with it isn't known. Only that is done over,
  /// at most twice: the app has the touch, it came after its own end, and `mark`, which scrolling
  /// moves, is where it was. A swipe that never reached the app, or came in time and moved nothing,
  /// isn't: the test's own checks say so then. Only for testUpcomingStays' first swipe.
  @MainActor func swipeUpUnlessLate(_ what: String, moving mark: XCUIElement) {
    let place = mark.frame
    for turn in 1...3 {
      let before = Touch.all.count
      swipeUp(velocity: .slow)
      Thread.sleep(forTimeInterval: 1)
      let touch = Touch.all.dropFirst(before).last
      Touch.tell(what, touch)
      guard turn < 3, let touch, touch.afterUp, mark.frame == place else { return }
      print(" | touch: \(what): REPEATED, it came after the finger had gone (\(turn) of 2)")
    }
  }
}
