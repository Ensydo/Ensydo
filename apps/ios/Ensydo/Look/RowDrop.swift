import EnsydoKit
import QuartzCore
import SwiftUI
import UIKit

/// A TRIAL, never to land.
nonisolated enum DropTrial {
  static var way: Int { UserDefaults.standard.integer(forKey: "plusway") }
  static func log(_ what: String) {
    let line = String(format: "%.3f %@\n", CACurrentMediaTime(), what)
    let path = "/tmp/ensydo-drops.log"
    if let file = FileHandle(forWritingAtPath: path) {
      _ = try? file.seekToEnd()
      try? file.write(contentsOf: Data(line.utf8))
      try? file.close()
    } else {
      try? Data(line.utf8).write(to: URL(fileURLWithPath: path))
    }
  }
}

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
      var chain: [String] = []
      var each: UIView? = self
      while let one = each {
        chain.append("\(Swift.type(of: one))[\(one.interactions.filter { $0 is UIDropInteraction }.count)]")
        each = one.superview
      }
      DropTrial.log("way \(DropTrial.way) in " + chain.joined(separator: " < "))
      if DropTrial.way == 2 {
        addInteraction(drops)
        return
      }
      var view = superview
      while let one = view, !(one is UICollectionReusableView) { view = one.superview }
      (view ?? superview)?.addInteraction(drops)
    }

    override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
      guard DropTrial.way == 2 else { return super.hitTest(point, with: event) }
      let kind = event.map { $0.type.rawValue } ?? -1
      if bounds.contains(point) { DropTrial.log("hit test, kind \(kind)") }
      switch event?.type {
      case nil, .touches, .hover, .scroll, .transform, .presses: return nil
      default: return bounds.contains(point) ? self : nil
      }
    }

    private func place(_ session: any UIDropSession) -> CGPoint? {
      let at = session.location(in: self)
      return bounds.contains(at) ? at : nil
    }

    func dropInteraction(_: UIDropInteraction, canHandle session: any UIDropSession) -> Bool {
      DropTrial.log("canHandle, local \(session.localDragSession != nil)")
      return session.localDragSession != nil && session.canLoadObjects(ofClass: NSString.self)
    }

    func dropInteraction(
      _: UIDropInteraction, sessionDidUpdate session: any UIDropSession
    ) -> UIDropProposal {
      let at = place(session)
      over(at)
      DropTrial.log("update \(at.map { "\($0)" } ?? "outside")")
      return UIDropProposal(operation: at == nil ? .cancel : .move)
    }

    func dropInteraction(_: UIDropInteraction, sessionDidExit _: any UIDropSession) {
      DropTrial.log("exit")
      over(nil)
    }
    func dropInteraction(_: UIDropInteraction, sessionDidEnd _: any UIDropSession) {
      DropTrial.log("end")
      over(nil)
    }

    func dropInteraction(_: UIDropInteraction, performDrop session: any UIDropSession) {
      DropTrial.log("performDrop")
      over(nil)
      guard let at = place(session) else { return }
      _ = session.loadObjects(ofClass: NSString.self) { [weak self] items in
        DropTrial.log("loaded \(items.count), here \(self != nil)")
        guard (items.first as? NSString)?.isEqual(to: AddedFrom.plus) == true else { return }
        self?.letGo(at)
      }
    }
  }
}

/// The three ways: 1 SwiftUI's onDrop, 2 a view above that only drags hit, 3 the row's cell.
struct DropWays: ViewModifier {
  let over: (CGPoint?) -> Void
  let letGo: @MainActor (CGPoint) -> Void
  func body(content: Content) -> some View {
    switch DropTrial.way {
    case 1:
      content.onDrop(
        of: [.text],
        delegate: PlusDrop { at in
          DropTrial.log("onDrop over \(at.map { "\($0)" } ?? "nil")")
          over(at)
        } letGo: { at in
          DropTrial.log("onDrop let go")
          letGo(at)
        })
    case 2: content.overlay { RowDrop(over: over, letGo: letGo) }
    default: content.background { RowDrop(over: over, letGo: letGo) }
    }
  }
}
