import Foundation

/// A list as a board: a column per section, or per group of a date, a priority or a tag.
public struct Board: Hashable, Sendable, Decodable, Identifiable {
  public struct Column: Hashable, Sendable, Decodable, Identifiable {
    public struct Key: Hashable, Sendable, Decodable {
      /// `noSection`, `section` or `group`
      public let kind: String
      public let id: String?
      public let group: ListScreen.Key?
    }
    public let key: Key
    /// Its cards, each followed by its subtasks.
    let rows: [ListScreen.Row]
    /// How many cards.
    public let count: Int

    public var id: Key { key }

    public var cards: [Card] { Board.cards(rows) }

    /// Where a card let go in it goes; nil: nowhere, its column says something about the task.
    var part: String? {
      switch key.kind {
      case "noSection": "none"
      case "section": key.id.map { "sec:\($0)" }
      default: nil
      }
    }
  }

  /// A task with its subtasks under it.
  public struct Card: Hashable, Sendable, Identifiable {
    public internal(set) var rows: [ListScreen.Row]
    public var id: String { rows[0].id }
  }

  static func cards(_ rows: [ListScreen.Row]) -> [Card] {
    rows.reduce(into: []) { cards, row in
      if row.depth == 0 || cards.isEmpty {
        cards.append(Card(rows: [row]))
      } else {
        cards[cards.count - 1].rows.append(row)
      }
    }
  }

  struct Section: Hashable, Sendable, Decodable {
    let id: String
    let name: String
  }

  /// The section whose column is nearest `middle`, from the first column's edge, where + adds; nil:
  /// that column is no section's. Only the tasks' columns count: over the routines' it's the first
  /// of them, over the finished ones' the last.
  public func section(at middle: Double, width: Double, gap: Double) -> String? {
    guard !columns.isEmpty else { return nil }
    let place = width > 0 ? Int(((middle - width / 2) / (width + gap)).rounded()) : 0
    let nearest = place - (routines.isEmpty ? 0 : 1)
    let key = columns[min(max(nearest, 0), columns.count - 1)].key
    return key.kind == "section" ? key.id : nil
  }

  public let id: String
  public let name: String
  public let options: ListOptions
  let sections: [Section]
  public let columns: [Column]
  /// The list's, for a column before the others.
  public let routines: [RoutineRow]
  /// The finished tasks, for a column at the end.
  public let done: [TaskRow]

  public var hasSections: Bool { !sections.isEmpty }

  /// A section's column's heading, as the list's page has it.
  public func head(_ column: Column) -> ListScreen.Head? {
    guard column.key.kind == "section",
      let at = sections.firstIndex(where: { $0.id == column.key.id })
    else { return nil }
    return ListScreen.Head(
      kind: "section", id: sections[at].id, name: sections[at].name, key: nil, icon: nil,
      color: nil, first: at == 0, last: at == sections.count - 1)
  }

  /// A card let go in a column, above another card of it or below them all. Nil: it stays.
  public func dropping(_ card: String, in column: Column, before next: String? = nil) -> Drop? {
    guard let part = column.part, card != next,
      let own = columns.first(where: { $0.cards.contains { $0.id == card } })
    else { return nil }
    // Sorted, a card's place in a column isn't the finger's to say.
    if options.sort != "manual" {
      return own.key == column.key ? nil : Drop(id: card, part: part, place: .start)
    }
    if own.key == column.key {
      let cards = column.cards.map(\.id)
      guard let from = cards.firstIndex(of: card) else { return nil }
      if from + 1 < cards.count ? cards[from + 1] == next : next == nil { return nil }
    }
    return Drop(id: card, part: part, place: next.map(Drop.Place.before) ?? .end)
  }
}

extension ListOptions {
  /// A board's tasks are cards on a ground of their column's.
  public var cards: Bool {
    if case .object(let v) = view { v["cards"] == true } else { false }
  }
}

extension ListScreen {
  /// It's shown as a board; an area as an `AreaBoard`.
  public var isBoard: Bool { layout == "board" }
  // @feature:notes.notebook
  public var isNotebook: Bool { notebook == true }
  /// What `setLayout` takes: `list`, `board` or `notebook`.
  public var shape: String { isNotebook ? "notebook" : layout ?? "list" }
}
