import EnsydoKit
import SwiftUI
import UIKit

/// Takes the plus on a part of a List's row. A List takes every drop itself and never asks a
/// SwiftUI `onDrop` inside a row (https://developer.apple.com/forums/thread/730367), but iOS asks
/// the innermost view first: so the row's cell is asked, for this view's place in it. One a row.
struct RowDrop: UIViewRepresentable {
  /// Where the plus is; nil: it left.
  let over: (CGPoint?) -> Void
  let letGo: (CGPoint) -> Void

  func makeUIView(context: Context) -> Place { Place() }

  func updateUIView(_ place: Place, context: Context) {
    place.over = over
    place.letGo = letGo
  }

  static func dismantleUIView(_ place: Place, coordinator: ()) { place.leave() }

  final class Place: UIView, UIDropInteractionDelegate {
    var over: (CGPoint?) -> Void = { _ in }
    var letGo: (CGPoint) -> Void = { _ in }
    private lazy var drops = UIDropInteraction(delegate: self)

    func leave() { drops.view?.removeInteraction(drops) }

    override func didMoveToWindow() {
      super.didMoveToWindow()
      leave()
      guard window != nil else { return }
      var view = superview
      while let one = view, !(one is UICollectionReusableView) { view = one.superview }
      (view ?? superview)?.addInteraction(drops)
    }

    private func place(_ session: any UIDropSession) -> CGPoint? {
      let at = session.location(in: self)
      return bounds.contains(at) ? at : nil
    }

    func dropInteraction(_: UIDropInteraction, canHandle session: any UIDropSession) -> Bool {
      session.localDragSession != nil && session.canLoadObjects(ofClass: NSString.self)
    }

    func dropInteraction(
      _: UIDropInteraction, sessionDidUpdate session: any UIDropSession
    ) -> UIDropProposal {
      let at = place(session)
      over(at)
      return UIDropProposal(operation: at == nil ? .cancel : .move)
    }

    func dropInteraction(_: UIDropInteraction, sessionDidExit _: any UIDropSession) { over(nil) }
    func dropInteraction(_: UIDropInteraction, sessionDidEnd _: any UIDropSession) { over(nil) }

    func dropInteraction(_: UIDropInteraction, performDrop session: any UIDropSession) {
      over(nil)
      guard let at = place(session) else { return }
      _ = session.loadObjects(ofClass: NSString.self) { [weak self] items in
        guard (items.first as? NSString)?.isEqual(to: AddedFrom.plus) == true else { return }
        self?.letGo(at)
      }
    }
  }
}
