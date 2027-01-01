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
  /// What's held has text to edit: that's held too, until it's typed in. Then a hold on its words is
  /// the text's own, to select, and only one beside them counts here.
  var overText = false
  /// Off: it's as if it weren't there.
  var on = true
  /// `at` in that space, `own` in the view held.
  let act: (_ phase: Phase, _ at: CGPoint, _ own: CGPoint) -> Void

  func makeCoordinator(converter: CoordinateSpaceConverter) -> Beside { Beside(overText: overText) }

  /// A button under it doesn't keep it from being held; the page doesn't scroll along.
  final class Beside: NSObject, UIGestureRecognizerDelegate {
    private let overText: Bool
    init(overText: Bool) { self.overText = overText }

    func gestureRecognizer(
      _: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer
    ) -> Bool { !(other is UIPanGestureRecognizer) }

    func gestureRecognizer(_: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
      guard overText else { return true }
      var view = touch.view
      while let here = view {
        if let text = here as? UIView & UITextInput {
          return !(text.isFirstResponder && Self.onWords(touch.location(in: text), of: text))
        }
        view = here.superview
      }
      return true
    }

    /// The text's own hold, which would begin to edit or select, waits for this one.
    func gestureRecognizer(
      _: UIGestureRecognizer, shouldBeRequiredToFailBy other: UIGestureRecognizer
    ) -> Bool { overText && other is UILongPressGestureRecognizer && other.view is UITextInput }

    /// An empty text is all its own: a hold there pastes.
    private static func onWords(_ point: CGPoint, of text: UIView & UITextInput) -> Bool {
      guard text.hasText, let nearest = text.closestPosition(to: point) else { return true }
      let caret = text.caretRect(for: nearest)
      return abs(point.x - caret.midX) <= caret.height
    }
  }

  func makeUIGestureRecognizer(context: Context) -> UILongPressGestureRecognizer {
    let hold = UILongPressGestureRecognizer()
    hold.delegate = context.coordinator
    hold.minimumPressDuration = after
    hold.isEnabled = on
    return hold
  }

  func updateUIGestureRecognizer(_ hold: UILongPressGestureRecognizer, context: Context) {
    if hold.isEnabled != on { hold.isEnabled = on }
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
