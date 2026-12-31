import EnsydoKit
import SwiftUI
import UIKit
import UniformTypeIdentifiers

/// Takes the plus, or something else that's dragged in the app, on a part of a List's row, laid over it. There SwiftUI's `onDrop` is told where
/// the plus is, but not that it was let go: the List keeps that for itself. iOS asks the innermost
/// view that a drag hits, so this one is hit by drags, and by nothing else.
struct RowDrop: UIViewRepresentable {
  /// The type of what it takes; nil: the plus.
  var carried: String?
  /// Whether there's something for it now: else no drag hits it. Asked as one comes, so that no row
  /// changes when something is lifted from the list: iOS could drop that at once.
  var hit: () -> Bool = { true }
  /// It's told where that is, but doesn't take it.
  var refuses: () -> Bool = { false }
  /// Where the plus is; nil: it left.
  let over: (CGPoint?) -> Void
  let letGo: (CGPoint) -> Void
  /// Asked as a drag comes over it, for what to do when that one is over: let go here, somewhere
  /// else or not at all.
  var ending: () -> () -> Void = { {} }
  /// Something else is dragged in the app: what this one was for isn't on its way any more, whether
  /// iOS said so yet or not.
  var other: () -> Void = {}

  func makeUIView(context: Context) -> Place { Place() }

  func updateUIView(_ place: Place, context: Context) {
    place.carried = carried
    place.hit = hit
    place.refuses = refuses
    place.over = over
    place.letGo = letGo
    place.ending = ending
    place.other = other
  }

  final class Place: UIView, UIDropInteractionDelegate {
    var carried: String?
    var hit: () -> Bool = { true }
    var refuses: () -> Bool = { false }
    var over: (CGPoint?) -> Void = { _ in }
    var letGo: (CGPoint) -> Void = { _ in }
    var ending: () -> () -> Void = { {} }
    var other: () -> Void = {}
    /// Of the drag that came over it: by its end another one may be under way.
    private var end: (() -> Void)?

    override init(frame: CGRect) {
      super.init(frame: frame)
      addInteraction(UIDropInteraction(delegate: self))
    }

    required init?(coder: NSCoder) { nil }

    /// A drag comes as an event of a kind that UIKit has no name for.
    override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
      switch event?.type {
      case nil, .touches, .motion, .remoteControl, .presses, .scroll, .hover, .transform: nil
      default: bounds.contains(point) && hit() ? self : nil
      }
    }

    func dropInteraction(_: UIDropInteraction, canHandle session: any UIDropSession) -> Bool {
      guard let drag = session.localDragSession else { return false }
      guard let carried else { return session.canLoadObjects(ofClass: NSString.self) }
      let mine = drag.items.contains {
        $0.itemProvider.registeredTypeIdentifiers.contains(carried)
      }
      if !mine { other() }
      return mine
    }

    func dropInteraction(
      _: UIDropInteraction, sessionDidUpdate session: any UIDropSession
    ) -> UIDropProposal {
      over(session.location(in: self))
      return UIDropProposal(operation: refuses() ? .cancel : .move)
    }

    func dropInteraction(_: UIDropInteraction, sessionDidExit _: any UIDropSession) { over(nil) }
    func dropInteraction(_: UIDropInteraction, sessionDidEnter _: any UIDropSession) {
      end = ending()
    }

    func dropInteraction(_: UIDropInteraction, sessionDidEnd _: any UIDropSession) {
      over(nil)
      end?()
      end = nil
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

/// What iOS carries of a task or a routine: nothing that a page's other drops, or another app,
/// would take. What it is, the page's own drag knows.
nonisolated final class Carried: NSItemProvider, @unchecked Sendable {
  static let type = UTType.data.identifier
  private let gone: @Sendable () -> Void

  /// `gone`: iOS is done with it, let go somewhere or not. That can be much later than the drag's
  /// end, but it's told of one that was never over a place that takes it, too.
  init(gone: @escaping @Sendable () -> Void) {
    self.gone = gone
    super.init()
    registerDataRepresentation(forTypeIdentifier: Self.type, visibility: .ownProcess) { done in
      done(Data(), nil)
      return nil
    }
  }

  deinit { gone() }
}
