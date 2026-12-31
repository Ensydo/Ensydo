import Foundation
import Observation

/// Pulling a page down past its top opens Search. The list's own bounce has the finger's resistance
/// in it already, so what's pulled is how far it stands below its top. Only a finger that came down
/// at the top pulls: one that scrolled up to it stops there.
/// A page that opens may show it for a moment (the "peek"): on this phone three times at most, on
/// each page once a start, and no more once somebody pulled.
// @feature:search.open-shortcut
// @feature:search.pull-hint
@MainActor
@Observable
public final class PullToSearch {
  /// So far down Search opens: Android's and the web's, so that nobody opens it by accident.
  public static let arm = 80.0
  public static let peeks = 3
  /// How far a peek comes.
  static let peek = 0.9
  private static let key = "pullPeeks"

  /// How far the field has come down, 0 to 1.
  public private(set) var shown = 0.0
  /// How often it was opened: each time is felt.
  public private(set) var opened = 0

  /// A finger is on the page, and may still pull.
  @ObservationIgnored private var pulling = false
  @ObservationIgnored private var touched = false
  @ObservationIgnored private var peeking = false
  /// Nothing is open over the pages, and nothing else shows itself on them.
  @ObservationIgnored public var calm: () -> Bool = { true }
  @ObservationIgnored private var peeked: Set<String> = []
  @ObservationIgnored private let kept: UserDefaults
  /// Off for a UI test, which it would surprise.
  @ObservationIgnored private let hints: Bool

  public init(kept: UserDefaults, hints: Bool = true) {
    self.kept = kept
    self.hints = hints
  }

  // MARK: The finger

  public func down(atTop: Bool) {
    guard !touched else { return }
    touched = true
    pulling = atTop
  }

  /// `by`: how far below its top the page stands, less than 0 once it's scrolled. True: Search
  /// opens now, once for each pull.
  public func pulled(_ by: Double) -> Bool {
    guard touched, pulling else { return false }
    if by < -1 {
      pulling = false
      if shown > 0 { shown = 0 }
      return false
    }
    // Under a finger that hasn't pulled yet a peek plays on.
    if peeking, by <= 0 { return false }
    peeking = false
    guard by >= Self.arm else {
      let now = max(by, 0) / Self.arm
      if now != shown { shown = now }
      return false
    }
    pulling = false
    opened += 1
    learned()
    return true
  }

  /// Let go: the field goes back up.
  public func up() {
    (touched, pulling) = (false, false)
    back()
  }

  /// Back up, for the finger or for what came over the page.
  public func back() {
    peeking = false
    if shown != 0 { shown = 0 }
  }

  // MARK: The hint

  /// Whether `page` is still to show it, once it has settled.
  public func due(_ page: String) -> Bool {
    hints && kept.integer(forKey: Self.key) < Self.peeks && !peeked.contains(page)
  }

  /// `page` shows it now, unless a finger is on it. It goes `back()` a moment later.
  public func peeks(_ page: String) -> Bool {
    guard due(page), !touched, shown == 0 else { return false }
    peeked.insert(page)
    kept.set(kept.integer(forKey: Self.key) + 1, forKey: Self.key)
    (peeking, shown) = (true, Self.peek)
    return true
  }

  /// The peek is over; a finger that took over keeps what it has.
  public func peekOver() { if peeking { back() } }

  private func learned() { kept.set(Self.peeks, forKey: Self.key) }
}
