import EnsydoKit
import SwiftUI
import UIKit

/// Takes the plus, or something else that's dragged in the app, on a part of a List's row, laid over it. There SwiftUI's `onDrop` is told where
/// the plus is, but not that it was let go: the List keeps that for itself. iOS asks the innermost
/// view that a drag hits, so this one is hit by drags, and by nothing else.
struct RowDrop: UIViewRepresentable {
  /// The type of what it takes; nil: the plus.
  var carried: String?
  /// Where the plus is; nil: it left.
  let over: (CGPoint?) -> Void
  let letGo: (CGPoint) -> Void
  /// The drag is over, let go here, somewhere else or not at all. Every place it was over is told.
  var ended: () -> Void = {}

  func makeUIView(context: Context) -> Place { Place() }

  func updateUIView(_ place: Place, context: Context) {
    place.carried = carried
    place.over = over
    place.letGo = letGo
    place.ended = ended
  }

  final class Place: UIView, UIDropInteractionDelegate {
    var carried: String?
    var over: (CGPoint?) -> Void = { _ in }
    var letGo: (CGPoint) -> Void = { _ in }
    var ended: () -> Void = {}
    /// Of the drag that came over it: by its end `ended` may be the next one's.
    private var ending: (() -> Void)?

    override init(frame: CGRect) {
      super.init(frame: frame)
      addInteraction(UIDropInteraction(delegate: self))
    }

    required init?(coder: NSCoder) { nil }

    /// A drag comes as an event of a kind that UIKit has no name for.
    override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
      switch event?.type {
      case nil, .touches, .motion, .remoteControl, .presses, .scroll, .hover, .transform: nil
      default: bounds.contains(point) ? self : nil
      }
    }

    func dropInteraction(_: UIDropInteraction, canHandle session: any UIDropSession) -> Bool {
      guard let drag = session.localDragSession else { return false }
      guard let carried else { return session.canLoadObjects(ofClass: NSString.self) }
      return drag.items.contains {
        $0.itemProvider.registeredTypeIdentifiers.contains(carried)
      }
    }

    func dropInteraction(
      _: UIDropInteraction, sessionDidUpdate session: any UIDropSession
    ) -> UIDropProposal {
      over(session.location(in: self))
      return UIDropProposal(operation: .move)
    }

    func dropInteraction(_: UIDropInteraction, sessionDidExit _: any UIDropSession) { over(nil) }
    func dropInteraction(_: UIDropInteraction, sessionDidEnter _: any UIDropSession) {
      ending = ended
    }

    func dropInteraction(_: UIDropInteraction, sessionDidEnd _: any UIDropSession) {
      over(nil)
      ending?()
      ending = nil
    }

    func dropInteraction(_: UIDropInteraction, performDrop session: any UIDropSession) {
      over(nil)
      let at = session.location(in: self)
      guard carried == nil else { return letGo(at) }
      _ = session.loadObjects(ofClass: NSString.self) { [weak self] items in
        guard (items.first as? NSString)?.isEqual(to: AddedFrom.plus) == true else { return }
        self?.letGo(at)
      }
    }
  }
}
