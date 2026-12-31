import QuartzCore
import SwiftUI
import UIKit
import os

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
  /// TRIAL: when the plus was drawn again.
  static var drawn: [(what: String, at: Double)] = []
  static func drew(_ what: String) {
    drawn.append((what, CACurrentMediaTime()))
    say("drawn \(what)")
  }
  /// By iOS's own clock, beside what it says about a drag.
  static func say(_ what: String) {
    Logger(subsystem: "ensydo.trial", category: "drag").notice("TRIAL \(what, privacy: .public)")
  }
  static var down = false

  /// TRIAL: who tells an open menu of new lines.
  static func watchMenus() {
    let selector = #selector(UIContextMenuInteraction.updateVisibleMenu(_:))
    guard let method = class_getInstanceMethod(UIContextMenuInteraction.self, selector) else { return }
    typealias Call = @convention(c) (AnyObject, Selector, AnyObject) -> Void
    let old = unsafeBitCast(method_getImplementation(method), to: Call.self)
    let new: @convention(block) (AnyObject, AnyObject) -> Void = { one, block in
      MainActor.assumeIsolated {
        drew("MENU UPDATED")
        if down {
          for line in Thread.callStackSymbols.prefix(24) { drew("  \(line)") }
        }
      }
      old(one, selector, block)
    }
    method_setImplementation(method, imp_implementationWithBlock(new))
  }

  static func look() {
    #if targetEnvironment(simulator)
      if on || UserDefaults.standard.string(forKey: "atlift") == "rows" { _ = shared.count }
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

    /// TRIAL: `-atlift rows|data|block`: what happens just as something is lifted.
    fileprivate static func lifted() {
      switch UserDefaults.standard.string(forKey: "atlift") {
      case "rows":
        for turn in 0..<15 {
          DispatchQueue.main.asyncAfter(deadline: .now() + 0.1 * Double(turn)) { shared.count += 1 }
        }
      case "data":
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) { shared.touches += 2 }
      case "block":
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.1) { Thread.sleep(forTimeInterval: 2) }
      default: break
      }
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
      /// When it was let go.
      var up: Double?
      /// When iOS took it for a drag.
      var lifted: Double?
      /// When a list was first told of what's dragged.
      var carried: Double?
      /// The longest the main thread stood still until it was let go.
      var stall = 0.0
      /// TRIAL: who had it as it was let go or taken away.
      var by: [String]?
    }

    final class Listener: UIView {
      private var log: [Entry] = []
      private var beat: Timer?
      private var last = 0.0
      private var written = 0.0
      private var told = 0.0
      private var lists: [UICollectionView] = []

      override func didMoveToWindow() {
        super.didMoveToWindow()
        guard let window else { return }
        window.addGestureRecognizer(Ear(self))
        Stir.watchMenus()
        write()
      }

      func began(_ touch: UITouch) {
        let now = CACurrentMediaTime()
        let on = touch.view.map { String(String(describing: Swift.type(of: $0)).prefix(60)) }
        log.append(Entry(down: touch.timestamp, reached: now, on: on))
        if let window { lists = Self.lists(in: window) }
        last = now
        Stir.down = true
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
        Stir.down = false
        if lifted { Stir.lifted() }
        Stir.say(lifted ? "LIFTED" : "let go")
        if lifted { log[at].lifted = CACurrentMediaTime() } else { log[at].up = touch.timestamp }
        var by: [String] = []
        by.append("what it was on is still in a window: \(touch.view?.window != nil)")
        for one in touch.gestureRecognizers ?? [] {
          let kind = String(describing: Swift.type(of: one)).prefix(70)
          let view = one.view.map { String(describing: Swift.type(of: $0)).prefix(50) } ?? "none"
          by.append("state \(one.state.rawValue) \(kind) name \(one.name ?? "none") on \(view)")
        }
        for one in Stir.drawn where one.at > log[at].reached - 1 {
          by.append("drawn \(one.what) at \(Int((one.at - log[at].reached) * 1000)) ms")
        }
        by.append("over at \(Int((CACurrentMediaTime() - log[at].reached) * 1000)) ms")
        if lifted { by += Thread.callStackSymbols.prefix(30).map { "stack \($0)" } }
        log[at].by = by
        Stir.after()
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
        if over || log[at].up != nil || now - log[at].reached > 30 {
          beat?.invalidate()
          try? FileManager.default.removeItem(atPath: "/tmp/ensydo-beat")
        } else if now - told > 0.1 {
          told = now
          try? Data().write(to: URL(filePath: "/tmp/ensydo-beat"))
        }
        if carried || over || now - written > 0.5 { write() }
      }

      private func write() {
        written = CACurrentMediaTime()
        try? JSONEncoder().encode(log).write(
          to: URL(filePath: "/tmp/ensydo-touches.json"), options: .atomic)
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
