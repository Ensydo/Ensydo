import QuartzCore
import SwiftUI

/// With `-touches YES`, for the tests and in the simulator only: when a row, a list, the plus and their
/// menus were drawn again, when iOS built an open menu anew and when it took a touch away, in
/// `/tmp/ensydo-redraws.json`. A drag or a choice in a menu that came to nothing says so what moved
/// under the finger. Times and the program's own function names only, nothing of what's shown.
enum RedrawLog {
  /// From within its `body`: `what` is being drawn again.
  static func drawn(_ what: String) {
    #if targetEnvironment(simulator)
      say(what)
    #endif
  }

  #if targetEnvironment(simulator)
    /// By the device's clock, in seconds. scripts/redraws.py reads it.
    private nonisolated struct Entry: Sendable {
      let at: Double
      let what: String
      /// How often within a moment: a list draws all its rows at once.
      var times = 1
      var stack: [UInt] = []
    }

    private nonisolated struct Written: Encodable {
      let at: Double
      let what: String
      let times: Int
      let stack: [String]
    }

    private static let on = UserDefaults.standard.bool(forKey: "touches")
    private static let queue = DispatchQueue(label: "ensydo.redraws")
    private static var log: [Entry] = []
    private static var hearing = false
    private static var saving = false

    static func hear() {
      guard on, !hearing else { return }
      hearing = true
      let selector = #selector(UIContextMenuInteraction.updateVisibleMenu(_:))
      guard let method = class_getInstanceMethod(UIContextMenuInteraction.self, selector) else { return }
      typealias Call = @convention(c) (AnyObject, Selector, AnyObject) -> Void
      let old = unsafeBitCast(method_getImplementation(method), to: Call.self)
      let new: @convention(block) (AnyObject, AnyObject) -> Void = { menu, change in
        MainActor.assumeIsolated { say("an open menu is built anew", by: true) }
        old(menu, selector, change)
      }
      method_setImplementation(method, imp_implementationWithBlock(new))
    }

    /// A touch, off what it had gone down on: iOS forgets that as it takes the touch away.
    static func taken(off view: UIView?) {
      let there = view?.window != nil
      say(there ? "touch taken away" : "touch taken away, what it was on is gone", by: true)
    }

    private static func say(_ what: String, by: Bool = false) {
      guard on else { return }
      let now = CACurrentMediaTime()
      if !by, let last = log.indices.last, log[last].what == what, now - log[last].at < 0.05 {
        log[last].times += 1
      } else {
        if log.count > 600 { log.removeFirst(200) }
        let stack = by ? Thread.callStackReturnAddresses.prefix(40).map(\.uintValue) : []
        log.append(Entry(at: now, what: what, stack: stack))
      }
      save()
    }

    /// Off the main thread and once a second at most: writing it mustn't hold up what it watches.
    private static func save() {
      guard !saving else { return }
      saving = true
      DispatchQueue.main.asyncAfter(deadline: .now() + 1) {
        saving = false
        let log = log
        queue.async {
          let all = log.map {
            Written(at: $0.at, what: $0.what, times: $0.times, stack: $0.stack.map(name))
          }
          try? JSONEncoder().encode(all).write(
            to: URL(filePath: "/tmp/ensydo-redraws.json"), options: .atomic)
        }
      }
    }

    private nonisolated static func name(_ address: UInt) -> String {
      var info = Dl_info()
      guard dladdr(UnsafeRawPointer(bitPattern: address), &info) != 0, let name = info.dli_sname
      else { return "?" }
      return String(cString: name)
    }
  #endif
}
