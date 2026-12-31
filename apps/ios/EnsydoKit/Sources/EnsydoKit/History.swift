import Foundation
import Observation

/// The archived lists, or what's in the trash (the core's `Bin`).
public struct Bin: Hashable, Sendable, Decodable {
  public struct List: Hashable, Sendable, Decodable, Identifiable {
    public let id: String
    public let name: String
    public let icon: ListIcon
    public let color: String?
    /// Its open tasks in the archive, all of them in the trash.
    public let tasks: Int
    public let daysLeft: Int?
    /// In the trash: the user's own, to delete for good.
    public let owned: Bool?
    /// The user may only look at it: no restoring it.
    public let lookOnly: Bool?
  }
  public struct Item: Hashable, Sendable, Decodable, Identifiable {
    public let id: String
    public let title: String
    /// Nil: a list that isn't there any more.
    public let list: String?
    public let daysLeft: Int
    /// The user may delete it for good, and restore it.
    public let canPurge: Bool?
  }
  public let lists: [List]
  public let tasks: [Item]?
  /// The days what's deleted stays in the trash.
  public let keepDays: Int?

  public var isEmpty: Bool { lists.isEmpty && tasks?.isEmpty != false }
}

/// What was done, newest day first (the core's `Completed`).
public struct Completed: Hashable, Sendable, Decodable {
  public struct Day: Hashable, Sendable, Decodable, Identifiable {
    public let day: String
    public let days: Int
    public let thisYear: Bool
    public let count: Int
    public let folded: Bool?
    public let rows: [TaskRow]
    public var id: String { day }
  }
  /// The tasks that won't be done.
  public let wontdo: Bool?
  public let hasWontdo: Bool?
  public let days: [Day]
  /// There are older ones.
  public let more: Bool?
}

/// The Completed page: which of its two halves, the days folded and how many rows are part of the
/// core's key. The old page stays until the new one is there, so nothing blinks.
@MainActor
@Observable
public final class CompletedList {
  public struct Look: Hashable, Sendable {
    public var wontdo = false
    public var folded: Set<String> = []
    /// Pages of the core's `completed::PAGE` rows.
    public var pages = 1

    static let page = 200

    var key: ScreenKey {
      .completed(
        wontdo: wontdo, folded: folded.sorted(), limit: pages == 1 ? nil : pages * Self.page)
    }
  }

  public private(set) var look = Look()
  public private(set) var shown: Completed?
  @ObservationIgnored private let hub: ScreenHub
  /// The look `shown` answers.
  @ObservationIgnored private var answered: Look?

  public init(_ hub: ScreenHub) { self.hub = hub }

  /// Until it's cancelled: in a `.task(id:)` of the look.
  public func run() async {
    let look = look
    let screen = ScreenModel<Completed>(look.key, hub)
    screen.onModel = { [weak self] in
      self?.answered = look
      self?.shown = $0
    }
    await screen.run()
  }

  public func show(wontdo: Bool) { if look.wontdo != wontdo { look = Look(wontdo: wontdo) } }
  public func fold(_ day: String) { look.folded.formSymmetricDifference([day]) }
  /// The page's end came near: more, once for each answer.
  public func more() { if shown?.more == true, answered == look { look.pages += 1 } }
}
