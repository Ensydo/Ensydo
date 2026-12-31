import SwiftUI
import Synchronization

/// A menu whose choices all count, also while the page behind it changes. iOS builds an open menu's
/// lines again when what it's on is drawn again (a sync, a change that has just been saved), and a
/// tap that's under way on one of them is lost: the menu stays open and nothing happens. So a menu
/// isn't built anew while a finger is down; what changed meanwhile is in it as soon as it's up.
/// Every menu on a page or a card is one of these. One within a menu is a plain `Menu`, and a held
/// row's (`contextMenu`) loses no choice that way.
struct HeldMenu<Items: View, Label: View>: View {
  @ViewBuilder let items: Items
  @ViewBuilder let label: Label
  /// What a tap does; the menu is there when it's held.
  var primaryAction: (() -> Void)?

  var body: some View {
    Held {
      if let primaryAction {
        Menu { items } label: { label } primaryAction: { primaryAction() }
      } else {
        Menu { items } label: { label }
      }
    }
  }
}

/// Stays as it is while a finger is down.
struct Held<Content: View>: View {
  @ViewBuilder let content: Content
  @State private var turn = MenuTurn()

  /// TRIAL: as on main.
  private static var plain: Bool { UserDefaults.standard.bool(forKey: "plainmenus") }

  @ViewBuilder var body: some View {
    let _ = turn.count
    if Self.plain { content } else { Still(content: content, turn: turn).equatable() }
  }

  private struct Still: View, Equatable {
    let content: Content
    let turn: MenuTurn

    /// Not whether they're the same: whether this one may stand for now.
    nonisolated static func == (one: Self, other: Self) -> Bool { Finger.holds(other.turn) }

    var body: some View { content }
  }
}

/// Counts up when a menu has something to catch up on.
@Observable final class MenuTurn {
  fileprivate(set) var count = 0
}

/// Whether a finger is down anywhere in the app, or was just now, and which menus wait for it.
nonisolated enum Finger {
  private struct Now {
    var down = false
    /// Which touch it is: the end of an earlier one doesn't let go of a later one's menu.
    var touch = 0
    var waiting: [MenuTurn] = []
  }
  private static let now = Mutex(Now())

  fileprivate static func holds(_ turn: MenuTurn) -> Bool {
    now.withLock {
      if $0.down { $0.waiting.append(turn) }
      return $0.down
    }
  }

  fileprivate static func down() {
    now.withLock {
      $0.down = true
      $0.touch += 1
    }
  }

  /// The menu takes the choice just after the finger is up, so it stays as it is until then.
  @MainActor fileprivate static func up() {
    let touch = now.withLock { $0.touch }
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { letGo(of: touch) }
  }

  /// Of whichever touch there is, without one.
  @MainActor fileprivate static func letGo(of touch: Int? = nil) {
    let waiting: [MenuTurn] = now.withLock { now in
      if let touch, touch != now.touch { return [] }
      let waiting = now.waiting
      now.down = false
      now.waiting = []
      return waiting
    }
    for turn in waiting { turn.count += 1 }
  }
}

extension View {
  /// Once, around the whole app: what a `HeldMenu` needs.
  func hearsFingers() -> some View {
    // TRIAL: `-noear YES`: without its listener.
    background { if !UserDefaults.standard.bool(forKey: "noear") { FingerEar() } }
  }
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
      NotificationCenter.default.removeObserver(self)
      NotificationCenter.default.addObserver(
        self, selector: #selector(left), name: UIApplication.didEnterBackgroundNotification,
        object: nil)
    }

    /// A touch that iOS ended without a word mustn't hold the menus for good.
    @objc private func left() {
      ear.forget()
      Finger.letGo()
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
      // One whose end never came here is over too.
      fingers = fingers.filter { $0.phase != .ended && $0.phase != .cancelled }.union(touches)
      Finger.down()
    }

    func forget() { fingers = [] }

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
