import SwiftUI
import UIKit

/// A drag to the side: up or down is left to the page, which goes on scrolling.
struct SidewaysPan: UIGestureRecognizerRepresentable {
  /// How far it went since the last call.
  let moved: (CGFloat) -> Void
  /// How fast it was let go, in points a second.
  let ended: (CGFloat) -> Void

  final class Coordinator: NSObject, UIGestureRecognizerDelegate {
    func gestureRecognizerShouldBegin(_ recognizer: UIGestureRecognizer) -> Bool {
      guard let pan = recognizer as? UIPanGestureRecognizer else { return true }
      let speed = pan.velocity(in: pan.view)
      return abs(speed.x) > abs(speed.y)
    }
  }

  func makeCoordinator(converter: CoordinateSpaceConverter) -> Coordinator { Coordinator() }

  func makeUIGestureRecognizer(context: Context) -> UIPanGestureRecognizer {
    let pan = UIPanGestureRecognizer()
    pan.maximumNumberOfTouches = 1
    pan.delegate = context.coordinator
    return pan
  }

  func handleUIGestureRecognizerAction(_ pan: UIPanGestureRecognizer, context: Context) {
    switch pan.state {
    case .changed:
      moved(pan.translation(in: pan.view).x)
      pan.setTranslation(.zero, in: pan.view)
    case .ended, .cancelled: ended(pan.velocity(in: pan.view).x)
    default: break
    }
  }
}
