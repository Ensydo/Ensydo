import Foundation
import Observation

/// When the plus shows, once on this device, that it can be dragged into the list (Android's
/// PlusDemo): after the third time it was tapped where that works. Dragged before that, it's known.
// @feature:onboarding.plus-drag-demo
@MainActor
@Observable
public final class PlusDemo {
  public static let key = "add-demo"
  /// After this many taps.
  static let after = 3
  static let done = -1

  private var taps: Int
  @ObservationIgnored private let kept: UserDefaults

  public init(kept: UserDefaults = .standard) {
    self.kept = kept
    taps = kept.integer(forKey: Self.key)
  }

  /// It plays as soon as the screen is calm.
  public var due: Bool { taps >= Self.after }

  public func tapped() {
    if (0..<Self.after).contains(taps) { keep(taps + 1) }
  }

  /// It plays now, or the plus was dragged: never again.
  public func finish() {
    if taps != Self.done { keep(Self.done) }
  }

  private func keep(_ now: Int) {
    taps = now
    kept.set(now, forKey: Self.key)
  }
}
