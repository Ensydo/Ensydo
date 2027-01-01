import SwiftUI

/// Behind what's in a `safeAreaInset`: hands touches there on to what scrolls under it. SwiftUI itself
/// gives a list none there since iOS 18, though its rows can be seen (Apple's forums, thread 763370).
struct Through: UIViewRepresentable {
  func makeUIView(context: Context) -> UIView { Finder() }
  func updateUIView(_: UIView, context: Context) {}

  private final class Finder: UIView {
    /// The nearest list or page under the point, in the views around this one: no further than its
    /// own page, and never one that this is in itself, which would ask here again.
    override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
      guard bounds.contains(point) else { return nil }
      var around = superview
      while let view = around {
        if let found = scroller(in: view, at: convert(point, to: view)) {
          return found.hitTest(convert(point, to: found), with: event)
        }
        // A view controller's own view.
        if view.next is UIViewController { return nil }
        around = view.superview
      }
      return nil
    }

    private func scroller(in view: UIView, at point: CGPoint) -> UIScrollView? {
      for child in view.subviews.reversed()
      where !child.isHidden && child.alpha > 0.01 && child.isUserInteractionEnabled {
        let at = view.convert(point, to: child)
        if let scroller = child as? UIScrollView {
          if scroller.bounds.contains(at), !isDescendant(of: scroller) { return scroller }
        } else if let found = scroller(in: child, at: at) {
          return found
        }
      }
      return nil
    }
  }
}
