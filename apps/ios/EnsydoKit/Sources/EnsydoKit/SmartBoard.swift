import Foundation

/// Which page of tasks from every list a board shows (the core's `SmartOf`).
public enum SmartOf: Hashable, Sendable {
  case today
  case upcoming
  case gathered(Gathering)

  var json: JSON {
    switch self {
    case .today: ["kind": "today"]
    case .upcoming: ["kind": "upcoming"]
    case .gathered(let what): ["kind": "view", "view": what.json]
    }
  }
}

// @feature:views.smart-board
/// Today, Upcoming or tasks gathered from every list as a board: a column per group.
public struct SmartBoard: Hashable, Sendable, Decodable {
  public struct Column: Hashable, Sendable, Decodable, Identifiable {
    /// As the core named it, to name it back.
    let key: JSON
    let rows: [ListScreen.Row]
    /// How many cards.
    public let count: Int
    /// Grouped by list: its name.
    public let listName: String?
    /// What its tasks have in common; nil: they're this evening's.
    public let group: ListScreen.Key?
    /// A card of another column can be let go in it.
    public let takes: Bool
    /// By date: its day's events, above its cards.
    public let events: WeekEvents.Day?

    public var id: String { key.text }
    public var cards: [Board.Card] { Board.cards(rows) }

    private enum CodingKeys: CodingKey { case key, rows, count, listName, drops, events }
    private struct Key: Decodable { let group: ListScreen.Key? }

    public init(from decoder: any Decoder) throws {
      let c = try decoder.container(keyedBy: CodingKeys.self)
      key = try c.decode(JSON.self, forKey: .key)
      group = try c.decode(Key.self, forKey: .key).group
      rows = try c.decode([ListScreen.Row].self, forKey: .rows)
      count = try c.decode(Int.self, forKey: .count)
      listName = try c.decodeIfPresent(String.self, forKey: .listName)
      takes = try c.decodeIfPresent(Bool.self, forKey: .drops) ?? false
      events = try c.decodeIfPresent(WeekEvents.Day.self, forKey: .events)
    }
  }
  /// `2026-12-23`
  public let today: String
  public let options: ListOptions
  public let columns: [Column]
  /// Today's that are due, those still to do first.
  public let routines: [RoutineRow]
  /// The days with events, in a column of their own. Nil: there are none, or they're in their
  /// days' columns. (When one ends, the page the board is of asks for the `tick`.)
  public let schedule: [WeekEvents.Day]?

  /// A card let go in a column, above another card of it or below them all.
  public struct Drop: Hashable, Sendable {
    let id: String
    let from: JSON
    let to: JSON
    let place: EnsydoKit.Drop.Place
  }

  /// Nil: it stays.
  public func dropping(_ card: String, in column: Column, before next: String? = nil) -> Drop? {
    guard card != next, let own = columns.first(where: { $0.cards.contains { $0.id == card } })
    else { return nil }
    if own.id == column.id {
      let cards = column.cards.map(\.id)
      guard let at = cards.firstIndex(of: card) else { return nil }
      if at + 1 < cards.count ? cards[at + 1] == next : next == nil { return nil }
    } else if !column.takes {
      return nil
    }
    return Drop(
      id: card, from: own.key, to: column.key,
      place: next.map(EnsydoKit.Drop.Place.before) ?? .end)
  }
}

extension Session {
  /// It takes what the column's tasks have in common; the core knows how.
  public func drop(_ drop: SmartBoard.Drop, on board: SmartOf) {
    send(
      "batch", "dropColumn",
      [
        "id": .string(drop.id), "from": drop.from, "to": drop.to, "place": drop.place.json,
        "of": board.json,
      ])
  }
}
