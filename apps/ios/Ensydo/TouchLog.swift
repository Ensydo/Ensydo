import QuartzCore
import SwiftUI

extension View {
  /// `-touches YES`, for the tests and in the simulator only: what became of each touch, in
  /// `/tmp/ensydo-touches.json`. A busy Mac hands a touch over late, or holds the app up while one is
  /// down, and a test can't tell that from a fault of the app's. Times only, nothing of what's shown.
  func logsTouches() -> some View {
    #if targetEnvironment(simulator)
      background { if UserDefaults.standard.bool(forKey: "touches") { TouchLog() } }
        .background { if UserDefaults.standard.string(forKey: "stand") != nil { Stand() } }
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
/// only, no field's words and nothing of what's pasted; of the page's own keys, / and ?.
enum FocusLog {
  static func asked() {
    #if targetEnvironment(simulator)
      say("asked for")
    #endif
  }

  /// Who hears a connected keyboard's keys took the focus (Look/Keys.swift).
  static func keys() {
    #if targetEnvironment(simulator)
      say("taken for the page's keys")
    #endif
  }

  /// A connected keyboard's key as iOS gave it to the page: a test whose Shift + / opened the search
  /// says whether Shift came. Of the letter only whether it's one of these two; never one typed in a field.
  static func key(_ key: UIKey) {
    #if targetEnvironment(simulator)
      let letter =
        switch key.characters {
        case "/": "/"
        case "?": "?"
        default: "another key"
        }
      say("the page got \(letter), \(key.modifierFlags.contains(.shift) ? "with" : "without") Shift")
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
    private nonisolated struct Entry: Encodable {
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
      LogFile.write(log, to: "/tmp/ensydo-focus.json")
    }
  #endif
}

#if targetEnvironment(simulator)
  /// Off the main thread, one after the other: writing a log mustn't hold up what it watches, and an
  /// older one never replaces a newer one.
  private nonisolated enum LogFile {
    private static let queue = DispatchQueue(label: "ensydo.touches", qos: .userInitiated)

    static func write(_ log: some Encodable & Sendable, to path: String) {
      queue.async { try? JSONEncoder().encode(log).write(to: URL(filePath: path), options: .atomic) }
    }
  }

  private struct TouchLog: UIViewRepresentable {
    func makeUIView(context: Context) -> UIView { Listener() }
    func updateUIView(_: UIView, context: Context) {}

    /// By the device's clock, in seconds. EnsydoUITests/Touches.swift reads it.
    nonisolated struct Entry: Encodable {
      /// When the system had it.
      let down: Double
      /// When it reached the app.
      let reached: Double
      /// What it landed on, as the class of the view.
      let on: String?
      /// When it was let go.
      var up: Double?
      /// When iOS took it for a drag.
      var lifted: Double?
      /// When a list was first told of what's dragged.
      var carried: Double?
      /// The longest the main thread stood still until it was let go.
      var stall = 0.0
      /// Let go while a popover, a sheet or a menu was open: what was open and which gestures had the
      /// finger, by class and state only. A tap beside one that closes nothing says so why.
      var around: [String]?
    }

    /// Only looked at as the finger goes up, which costs nothing. Put into words afterwards: the name
    /// of a class takes a millisecond, and the tap is still to be taken. Holds on to nothing it saw.
    private struct Around {
      struct Open {
        let kind: AnyClass
        let by: AnyClass?
        let coming, going, moving: Bool
        let through: Int
      }
      struct Gesture {
        let kind: AnyClass
        let name: String?
        let at: AnyClass?
        let state: Int
        let on: Bool
      }
      let open: [Open]
      let gestures: [Gesture]

      init?(_ touch: UITouch) {
        open = Self.opened()
        guard !open.isEmpty else { return nil }
        gestures = (touch.gestureRecognizers ?? []).map {
          Gesture(
            kind: Swift.type(of: $0), name: $0.name, at: $0.view.map { Swift.type(of: $0) },
            state: $0.state.rawValue, on: $0.isEnabled)
        }
      }

      static func opened() -> [Open] {
        var found: [Open] = []
        for case let scene as UIWindowScene in UIApplication.shared.connectedScenes {
          for window in scene.windows {
            var next = window.rootViewController?.presentedViewController
            while let one = next {
              let by = one.presentationController
              let pop = by as? UIPopoverPresentationController
              found.append(
                Open(
                  kind: Swift.type(of: one), by: by.map { Swift.type(of: $0) },
                  coming: one.isBeingPresented, going: one.isBeingDismissed,
                  moving: one.transitionCoordinator != nil, through: pop?.passthroughViews?.count ?? 0))
              next = one.presentedViewController
            }
          }
        }
        return found
      }

      var words: [String] {
        Self.words(open, "let go")
          + gestures.map {
            let state = "state \($0.state)\($0.on ? "" : " off")"
            return "had by \(state) \(Self.named($0.kind)) \($0.name ?? "-") at \(Self.named($0.at))"
          }
      }

      static func words(_ open: [Open], _ when: String) -> [String] {
        guard !open.isEmpty else { return ["over it, \(when): nothing"] }
        return open.map {
          let flags = [$0.coming ? " coming" : "", $0.going ? " going" : "", $0.moving ? " moving" : ""]
          let who = "over it, \(when): \(named($0.kind)) by \(named($0.by))"
          return who + ", through \($0.through)" + flags.joined()
        }
      }

      private static func named(_ kind: AnyClass?) -> String {
        kind.map { String(_typeName($0, qualified: false).prefix(70)) } ?? "none"
      }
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
        let on = touch.view.map { String(_typeName(Swift.type(of: $0), qualified: false).prefix(60)) }
        log.append(Entry(down: touch.timestamp, reached: now, on: on))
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
      }

      func ended(_ touch: UITouch, lifted: Bool) {
        guard let at = log.indices.last else { return }
        if lifted { RedrawLog.taken(off: on) }
        if lifted { log[at].lifted = CACurrentMediaTime() } else { log[at].up = touch.timestamp }
        if let around = Around(touch) { tell(around, at) }
        Stir.after()
        write()
      }

      private func tell(_ around: Around, _ at: Int) {
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { [weak self] in
          self?.log[at].around = around.words
          self?.write()
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 1) { [weak self] in
          self?.log[at].around?.append(contentsOf: Around.words(Around.opened(), "a second later"))
          self?.write()
        }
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
        LogFile.write(log, to: "/tmp/ensydo-touches.json")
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

  /// Trial only. `-stand after`, `in` or `often` with `-standms N`: the main thread stands still for
  /// N ms right after a touch, while it's handed over, or again and again whatever happens.
  private struct Stand: UIViewRepresentable {
    func makeUIView(context: Context) -> UIView { Still() }
    func updateUIView(_: UIView, context: Context) {}

    final class Still: UIView {
      override func didMoveToWindow() {
        super.didMoveToWindow()
        guard let window else { return }
        let how = UserDefaults.standard.string(forKey: "stand") ?? ""
        let long = UInt32(UserDefaults.standard.integer(forKey: "standms")) * 1000
        if how == "often" {
          let timer = Timer(timeInterval: 0.25, repeats: true) { _ in usleep(long) }
          RunLoop.main.add(timer, forMode: .common)
        } else {
          window.addGestureRecognizer(Began(after: how == "after", long))
        }
        StillLog.hear()
      }
    }

    nonisolated struct Noted: Encodable {
      let down: Double
      let began: Double
      var up: Double?
      var ended: Double?
    }

    final class Began: UIGestureRecognizer, UIGestureRecognizerDelegate {
      private var noted: [Noted] = []
      private let after: Bool
      private let long: UInt32

      init(after: Bool, _ long: UInt32) {
        self.after = after
        self.long = long
        super.init(target: nil, action: nil)
        cancelsTouchesInView = false
        delaysTouchesEnded = false
        delegate = self
      }

      override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
        if let touch = touches.first {
          noted.append(Noted(down: touch.timestamp, began: CACurrentMediaTime()))
        }
        let long = long
        guard long > 0 else { return }
        if after { DispatchQueue.main.async { usleep(long) } } else { usleep(long) }
      }
      override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent) {
        if let touch = touches.first, !noted.isEmpty {
          noted[noted.count - 1].up = touch.timestamp
          noted[noted.count - 1].ended = CACurrentMediaTime()
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { [weak self] in
          guard let self else { return }
          LogFile.write(self.noted, to: "/tmp/ensydo-quiet.json")
        }
        state = .failed
      }
      override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent) { state = .failed }

      func gestureRecognizer(
        _: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith _: UIGestureRecognizer
      ) -> Bool { true }
      override func canPrevent(_: UIGestureRecognizer) -> Bool { false }
      override func canBePrevented(by _: UIGestureRecognizer) -> Bool { false }
    }
  }
#endif
