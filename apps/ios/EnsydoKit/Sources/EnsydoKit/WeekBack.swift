import Foundation
import Observation

/// The last seven days, looked back on (the core's `week` screen): what got done on each, and what
/// has waited too long, the longest first.
public struct WeekBack: Hashable, Sendable, Decodable {
  public struct Day: Hashable, Sendable, Decodable, Identifiable {
    /// `YYYY-MM-DD`.
    public let date: String
    public let done: Int
    public var id: String { date }
  }
  public enum Unit: String, Sendable, Decodable { case days, weeks, months }
  public struct Waiting: Hashable, Sendable, Decodable, Identifiable {
    public let row: TaskRow
    /// How long, in `unit`.
    public let count: Int
    public let unit: Unit
    public var id: String { row.id }
  }
  /// Today last.
  public let days: [Day]
  public let done: Int
  public let waiting: [Waiting]
  /// With those not in `waiting`.
  public let waitingCount: Int

  public var hasMore: Bool { waitingCount > waiting.count }
}

/// The Your week page: whether every waiting task shows is part of the core's key. The old page
/// stays until the new one is there, so nothing blinks.
@MainActor
@Observable
public final class WeekBackPage {
  public private(set) var all = false
  public private(set) var shown: WeekBack?
  @ObservationIgnored private let hub: ScreenHub

  public init(_ hub: ScreenHub) { self.hub = hub }

  /// Until it's cancelled: in a `.task(id:)` of `all`.
  public func run() async {
    let screen = ScreenModel<WeekBack>(.weekBack(all: all), hub)
    screen.onModel = { [weak self] in self?.shown = $0 }
    await screen.run()
  }

  public func showAll() { all = true }
}
