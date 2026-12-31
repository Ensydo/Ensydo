import ObjectiveC
import XCTest

/// TRIAL, never to land: XCTest waits a minute before every touch while a held view's menu is open,
/// for an animation that iOS keeps paused. Without that wait there are ten times as many tries.
@MainActor enum Restless {
  private static var on = false

  static func start() {
    guard !on else { return }
    on = true
    var count: UInt32 = 0
    guard let type = NSClassFromString("XCUIApplicationProcess"),
      let methods = class_copyMethodList(type, &count)
    else { return print(" | quiescence: no such class") }
    defer { free(methods) }
    for at in 0..<Int(count) {
      let name = NSStringFromSelector(method_getName(methods[at]))
      guard name.hasPrefix("waitForQuiescence") else { continue }
      print(" | quiescence: \(name) no longer waits")
      let nothing: @convention(block) (AnyObject) -> Bool = { _ in true }
      method_setImplementation(methods[at], imp_implementationWithBlock(nothing))
    }
  }
}
