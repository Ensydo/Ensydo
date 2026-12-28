import SwiftUI
import UIKit

/// A hold that can be dragged, beside a tap and in a page that scrolls: only once it's held does it
/// keep the page still. (SwiftUI's own long press before a drag stops the page scrolling there.)
struct Hold: UIGestureRecognizerRepresentable {
  enum Phase { case began, moved, ended, cancelled }
  /// The coordinate space `at` is in.
  let space: String
  /// How long until it's held; 0: at once, for a grip.
  var after = 0.4
  /// `at` in that space, `own` in the view held.
  let act: (_ phase: Phase, _ at: CGPoint, _ own: CGPoint) -> Void

  func makeCoordinator(converter: CoordinateSpaceConverter) -> Beside { Beside() }

  /// A button under it doesn't keep it from being held; the page doesn't scroll along.
  final class Beside: NSObject, UIGestureRecognizerDelegate {
    func gestureRecognizer(
      _: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer
    ) -> Bool { !(other is UIPanGestureRecognizer) }
  }

  func makeUIGestureRecognizer(context: Context) -> UILongPressGestureRecognizer {
    let hold = UILongPressGestureRecognizer()
    hold.delegate = context.coordinator
    hold.minimumPressDuration = after
    return hold
  }

  func handleUIGestureRecognizerAction(_ hold: UILongPressGestureRecognizer, context: Context) {
    let phase: Phase
    switch hold.state {
    case .began: phase = .began
    case .changed: phase = .moved
    case .ended: phase = .ended
    case .cancelled, .failed: phase = .cancelled
    default: return
    }
    act(phase, context.converter.location(in: .named(space)), context.converter.localLocation)
  }
}
