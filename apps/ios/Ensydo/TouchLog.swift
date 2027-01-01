import QuartzCore
import SwiftUI

extension View {
  /// `-touches YES`, for the tests and in the simulator only: what became of each touch, in
  /// `/tmp/ensydo-touches.json`. A busy Mac hands a touch over late, or holds the app up while one is
  /// down, and a test can't tell that from a fault of the app's. Times only, nothing of what's shown.
  func logsTouches() -> some View {
    #if targetEnvironment(simulator)
      background { if UserDefaults.standard.bool(forKey: "touches") { TouchLog() } }
    #else
      self
    #endif
  }

  /// `-stirrows YES`, for the tests and in the simulator only: `move` runs while every second finger
  /// is down, the one that chooses in a menu which the first has opened.
  func stirsRows(_ move: @escaping () -> Void) -> some View {
    #if targetEnvironment(simulator)
      onChange(of: Stir.touches) { _, now in if now > 0, now.isMultiple(of: 2) { move() } }
    #else
      self
    #endif
  }
}

/// `-stir YES`, for the tests and in the simulator only: whatever looks at it is drawn again while a
/// finger is down and again just after it's up, as a sync may do at any time.
enum Stir {
  static func look() {
    #if targetEnvironment(simulator)
      if on { _ = shared.count }
    #endif
  }

  #if targetEnvironment(simulator)
    private static let on = UserDefaults.standard.bool(forKey: "stir")
    private static let rows = UserDefaults.standard.bool(forKey: "stirrows")
    fileprivate static var touches: Int { shared.touches }
    private static let shared = Count()

    @Observable fileprivate final class Count {
      var count = 0
      var touches = 0
    }

    fileprivate static func soon() {
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.03) {
        if on { shared.count += 1 }
        if rows { shared.touches += 1 }
      }
    }

    /// Before the menu has taken the choice.
    fileprivate static func after() {
      guard on else { return }
      shared.count += 1
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.03) { shared.count += 1 }
    }
  #endif
}

/// With `-touches YES`, for the tests and in the simulator only: when a field was to have the focus, had
/// it and lost it, and when the keyboard came and went, in `/tmp/ensydo-focus.json`. A missing keyboard
/// says so whether the app never asked or iOS took it away. And how far pasting into a note came. Times
/// only, no field's words and nothing of what's pasted.
enum FocusLog {
  static func asked() {
    #if targetEnvironment(simulator)
      say("asked for")
    #endif
  }

  enum Paste: String {
    case offered = "pasting: iOS would paste"
    case refused = "pasting: iOS found nothing to paste"
    case empty = "pasting: the clipboard gave no words"
    case words = "pasting: the clipboard gave words"
    case nowhere = "pasting: the note wasn't there for them"
    case nothing = "pasting: the note took nothing"
    case done = "pasting: in the note"
  }

  static func paste(_ step: Paste) {
    #if targetEnvironment(simulator)
      // iOS asks again and again whether there's something to paste, for a menu too.
      if let last = log.last, last.what == step.rawValue, CACurrentMediaTime() - last.at < 0.5 { return }
      say(step.rawValue)
    #endif
  }

  #if targetEnvironment(simulator)
    /// By the device's clock, in seconds. scripts/focus.py reads it.
    private struct Entry: Codable {
      let at: Double
      let what: String
    }

    private static let on = UserDefaults.standard.bool(forKey: "touches")
    private static var log: [Entry] = []
    private static var hearing: [any NSObjectProtocol] = []

    fileprivate static func hear() {
      guard on, hearing.isEmpty else { return }
      let said: [(Notification.Name, String)] = [
        (UITextField.textDidBeginEditingNotification, "field has it"),
        (UITextView.textDidBeginEditingNotification, "field has it"),
        (UITextField.textDidEndEditingNotification, "field lost it"),
        (UITextView.textDidEndEditingNotification, "field lost it"),
        (UIResponder.keyboardDidShowNotification, "keyboard is up"),
        (UIResponder.keyboardDidHideNotification, "keyboard is gone"),
      ]
      hearing = said.map { name, what in
        NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { _ in
          MainActor.assumeIsolated { say(what) }
        }
      }
    }

    private static func say(_ what: String) {
      guard on else { return }
      log.append(Entry(at: CACurrentMediaTime(), what: what))
      try? JSONEncoder().encode(log).write(
        to: URL(filePath: "/tmp/ensydo-focus.json"), options: .atomic)
    }
  #endif
}

#if targetEnvironment(simulator)
  private struct TouchLog: UIViewRepresentable {
    func makeUIView(context: Context) -> UIView { Listener() }
    func updateUIView(_: UIView, context: Context) {}

    /// By the device's clock, in seconds. EnsydoUITests/Touches.swift reads it.
    struct Entry: Codable {
      /// When the system had it.
      let down: Double
      /// When it reached the app.
      let reached: Double
      /// What it landed on, as the class of the view.
      let on: String?
      let old: Bool
      let took: Double
      /// All the log does as the finger comes down, and as it's gone.
      var began = 0.0
      var ended = 0.0
      /// When it was let go.
      var up: Double?
      /// When iOS took it for a drag.
      var lifted: Double?
      /// When a list was first told of what's dragged.
      var carried: Double?
      /// The longest the main thread stood still until it was let go.
      var stall = 0.0
    }

    final class Listener: UIView {
      private var log: [Entry] = []
      private var beat: Timer?
      private var last = 0.0
      private var written = 0.0
      private var lists: [UICollectionView] = []
      private weak var on: UIView?

      override func didMoveToWindow() {
        super.didMoveToWindow()
        guard let window else { return }
        window.addGestureRecognizer(Ear(self))
        FocusLog.hear()
        RedrawLog.hear()
        StillLog.hear()
        write()
      }

      func began(_ touch: UITouch) {
        let now = CACurrentMediaTime()
        // Swift.: a view has a `type` of its own here (Look).
        // `_typeName`: `String(describing:)` first looks for how a class describes itself, which took
        // half a second at the first touch on one, with the finger down.
        let old = UserDefaults.standard.bool(forKey: "oldname")
        let on = touch.view.map {
          old
            ? String(String(describing: Swift.type(of: $0)).prefix(60))
            : String(_typeName(Swift.type(of: $0), qualified: false).prefix(60))
        }
        let took = CACurrentMediaTime() - now
        log.append(Entry(down: touch.timestamp, reached: now, on: on, old: old, took: took))
        if let window { lists = Self.lists(in: window) }
        self.on = touch.view
        last = now
        Stir.soon()
        beat?.invalidate()
        let beat = Timer(timeInterval: 0.02, repeats: true) { [weak self] _ in
          MainActor.assumeIsolated { self?.look() }
        }
        RunLoop.main.add(beat, forMode: .common)
        self.beat = beat
        write()
        log[log.count - 1].began = CACurrentMediaTime() - now
      }

      func ended(_ touch: UITouch, lifted: Bool) {
        guard let at = log.indices.last else { return }
        let now = CACurrentMediaTime()
        if lifted { RedrawLog.taken(off: on) }
        if lifted { log[at].lifted = CACurrentMediaTime() } else { log[at].up = touch.timestamp }
        Stir.after()
        write()
        log[at].ended = CACurrentMediaTime() - now
        write()
      }

      private func look() {
        guard let at = log.indices.last else { return }
        let now = CACurrentMediaTime()
        log[at].stall = max(log[at].stall, now - last - 0.02)
        last = now
        let carried = log[at].carried == nil && lists.contains { $0.hasActiveDrop }
        if carried { log[at].carried = now }
        // Let go: what the test does next holds the main thread up too.
        let over = log[at].carried != nil && !lists.contains { $0.hasActiveDrop }
        if over || log[at].up != nil || now - log[at].reached > 30 { beat?.invalidate() }
        if carried || over || now - written > 0.5 { write() }
      }

      private func write() {
        written = CACurrentMediaTime()
        try? JSONEncoder().encode(log).write(
          to: URL(filePath: "/tmp/ensydo-touches.json"), options: .atomic)
        try? JSONEncoder().encode(log).write(
          to: URL(filePath: "/tmp/name-trial-\(getpid())-touches.json"), options: .atomic)
      }

      private static func lists(in view: UIView) -> [UICollectionView] {
        (view as? UICollectionView).map { [$0] } ?? view.subviews.flatMap { lists(in: $0) }
      }
    }

    /// Hears every touch and takes none.
    private final class Ear: UIGestureRecognizer, UIGestureRecognizerDelegate {
      private weak var listener: TouchLog.Listener?

      init(_ listener: TouchLog.Listener) {
        self.listener = listener
        super.init(target: nil, action: nil)
        cancelsTouchesInView = false
        delaysTouchesEnded = false
        delegate = self
      }

      override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
        if let touch = touches.first { listener?.began(touch) }
      }

      override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent) {
        if let touch = touches.first { listener?.ended(touch, lifted: false) }
        state = .failed
      }

      override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent) {
        if let touch = touches.first { listener?.ended(touch, lifted: true) }
        state = .failed
      }

      func gestureRecognizer(
        _: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith _: UIGestureRecognizer
      ) -> Bool { true }
      override func canPrevent(_: UIGestureRecognizer) -> Bool { false }
      override func canBePrevented(by _: UIGestureRecognizer) -> Bool { false }
    }
  }
#endif
