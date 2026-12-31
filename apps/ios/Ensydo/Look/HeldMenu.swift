import SwiftUI
import Synchronization

/// A menu that isn't built anew while a finger is down. iOS builds an open menu's lines again when
/// the page behind it is drawn again (a sync, a change that has just been saved), and a tap that's
/// under way on one of them is lost: the menu stays open and nothing happens. What changed
/// meanwhile is taken in as soon as the finger is up.
struct HeldMenu<Items: View, Label: View>: View {
  @ViewBuilder let items: Items
  @ViewBuilder let label: Label
  @State private var turn = MenuTurn()

  var body: some View {
    let _ = turn.count
    Inner(items: items, label: label, turn: turn).equatable()
  }

  private struct Inner: View, Equatable {
    let items: Items
    let label: Label
    let turn: MenuTurn

    /// Not whether they're the same: whether this one may stand for now.
    nonisolated static func == (one: Self, other: Self) -> Bool { Finger.holds(other.turn) }

    var body: some View {
      Menu { items } label: { label }
    }
  }
}

/// Counts up when a menu has something to catch up on.
@Observable final class MenuTurn {
  fileprivate(set) var count = 0
}

/// Whether a finger is down anywhere in the app, and which menus wait for it.
nonisolated enum Finger {
  private struct Now {
    var down = false
    var waiting: [MenuTurn] = []
  }
  private static let now = Mutex(Now())

  fileprivate static func holds(_ turn: MenuTurn) -> Bool {
    now.withLock {
      if $0.down { $0.waiting.append(turn) }
      return $0.down
    }
  }

  fileprivate static func down() { now.withLock { $0.down = true } }

  @MainActor fileprivate static func up() {
    let waiting = now.withLock { now in
      defer { now = Now() }
      return now.waiting
    }
    guard !waiting.isEmpty else { return }
    // The menu takes the choice just after the finger is up.
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) {
      for turn in waiting { turn.count += 1 }
    }
  }
}

extension View {
  /// Once, around the whole app: what a `HeldMenu` needs.
  func hearsFingers() -> some View { background { FingerEar() } }
}

private struct FingerEar: UIViewRepresentable {
  func makeUIView(context: Context) -> UIView { Listener() }
  func updateUIView(_: UIView, context: Context) {}

  private final class Listener: UIView {
    private let ear = Ear()

    override func didMoveToWindow() {
      super.didMoveToWindow()
      ear.view?.removeGestureRecognizer(ear)
      window?.addGestureRecognizer(ear)
    }
  }

  /// Hears every touch and takes none.
  private final class Ear: UIGestureRecognizer, UIGestureRecognizerDelegate {
    private var fingers: Set<UITouch> = []

    init() {
      super.init(target: nil, action: nil)
      cancelsTouchesInView = false
      delaysTouchesEnded = false
      delegate = self
    }

    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
      fingers.formUnion(touches)
      Finger.down()
    }

    override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent) { gone(touches) }
    override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent) { gone(touches) }

    private func gone(_ touches: Set<UITouch>) {
      fingers.subtract(touches)
      if fingers.isEmpty { state = .failed }
    }

    /// Comes at the end of every touch, however it ended.
    override func reset() {
      super.reset()
      fingers = []
      Finger.up()
    }

    func gestureRecognizer(
      _: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith _: UIGestureRecognizer
    ) -> Bool { true }
    override func canPrevent(_: UIGestureRecognizer) -> Bool { false }
    override func canBePrevented(by _: UIGestureRecognizer) -> Bool { false }
  }
}
