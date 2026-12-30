import SwiftUI
import QuartzCore
import UIKit

/// A TRIAL, never to land: when a touch began, moved and ended by the app's own clock.
nonisolated enum TouchTrial {
  /// How a board's card has its menu: now | gone (a row without one has none, not an empty one) |
  /// order (draggable inside) | both | nodrag | nodrop.
  static let arm = UserDefaults.standard.string(forKey: "cardarm") ?? "now"
  static func log(_ what: String) {
    let line = String(format: "%.3f %@\n", CACurrentMediaTime(), what)
    let path = "/tmp/ensydo-touches.log"
    if let file = FileHandle(forWritingAtPath: path) {
      _ = try? file.seekToEnd()
      try? file.write(contentsOf: Data(line.utf8))
      try? file.close()
    } else {
      try? Data(line.utf8).write(to: URL(fileURLWithPath: path))
    }
  }
}

struct TouchTrialView: UIViewRepresentable {
  func makeUIView(context: Context) -> UIView { Watched() }
  func updateUIView(_: UIView, context: Context) {}

  final class Watched: UIView {
    private let watch = Watch(target: nil, action: nil)
    override func didMoveToWindow() {
      super.didMoveToWindow()
      watch.view?.removeGestureRecognizer(watch)
      window?.addGestureRecognizer(watch)
    }
  }

  final class Watch: UIGestureRecognizer, UIGestureRecognizerDelegate {
    private var from = CGPoint.zero
    private var moved = false

    override init(target: Any?, action: Selector?) {
      super.init(target: target, action: action)
      cancelsTouchesInView = false
      delaysTouchesEnded = false
      delegate = self
    }

    /// `at`: when the system had the touch; the line's own time: when the app got it.
    private func say(_ what: String, _ touch: UITouch) {
      TouchTrial.log(String(format: "%@ at %.3f", what, touch.timestamp))
    }
    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
      guard let touch = touches.first else { return }
      (from, moved) = (touch.location(in: nil), false)
      say("began", touch)
    }
    override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent) {
      guard let touch = touches.first, !moved else { return }
      let now = touch.location(in: nil)
      guard hypot(now.x - from.x, now.y - from.y) > 4 else { return }
      moved = true
      say("moved", touch)
    }
    override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent) {
      if let touch = touches.first { say("ended", touch) }
      state = .failed
    }
    override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent) {
      if let touch = touches.first { say("cancelled", touch) }
      state = .failed
    }
    func gestureRecognizer(_: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith _: UIGestureRecognizer) -> Bool {
      true
    }
    override func canPrevent(_: UIGestureRecognizer) -> Bool { false }
    override func canBePrevented(by _: UIGestureRecognizer) -> Bool { false }
  }
}
