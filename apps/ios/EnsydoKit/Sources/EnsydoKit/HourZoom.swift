import Foundation

/// How tall an hour of the calendar's days is, as pinched on this device (Android's CalendarZoom):
/// from the whole day on the screen up to `most`.
// @feature:calendar.pinch-zoom
public struct HourZoom: Hashable, Sendable {
  public static let usual = 48.0
  static let most = 110.0
  private static let key = "calendar.hour"

  public private(set) var hour: Double
  private var pinch: Pinch?
  public var pinching: Bool { pinch != nil }

  private struct Pinch: Hashable {
    let hour: Double
    /// What's between the fingers, in hours from midnight, and how far down the screen.
    let at: Double
    let y: Double
  }

  public init(kept: UserDefaults) {
    let was = kept.double(forKey: Self.key)
    hour = was > 0 ? min(was, Self.most) : Self.usual
  }

  public func keep(in kept: UserDefaults) { kept.set(hour, forKey: Self.key) }

  /// Two fingers are down around `y`, with the day scrolled by `scrolled`.
  public mutating func begin(y: Double, scrolled: Double) {
    pinch = Pinch(hour: hour, at: (scrolled + y) / hour, y: y)
  }

  /// The fingers are `by` times as far apart in a page `tall` high: how far the day is scrolled now
  /// for the hour between them to stay there.
  public mutating func pinch(by: Double, tall: Double) -> Double {
    guard let pinch else { return 0 }
    let least = min(max(tall / 24, 1), Self.most)
    hour = min(max((pinch.hour * by * 10).rounded() / 10, least), Self.most)
    return min(max(pinch.at * hour - pinch.y, 0), max(0, hour * 24 - tall))
  }

  public mutating func end() { pinch = nil }
}
