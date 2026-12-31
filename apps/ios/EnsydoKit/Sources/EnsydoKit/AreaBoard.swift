import Foundation

/// An area as a board: a column per list, in it that list's sections.
public struct AreaBoard: Hashable, Sendable, Decodable {
  public struct Column: Hashable, Sendable, Decodable, Identifiable {
    public let id: String
    public let name: String
    public let icon: ListIcon
    public let color: String?
    /// How many open tasks the list has.
    public let open: Int
    let sections: [Board.Section]
    /// What's in no section first, then each section, empty ones too.
    let columns: [Board.Column]
    /// The cards that aren't here: its list has them all.
    public let more: Int
    /// The user may only look at it; nil: they can change it.
    public let lookOnly: Bool?

    public var parts: [Part] {
      columns.map { part in
        Part(
          id: part.key.id ?? "", count: part.count, cards: part.cards,
          hasHeading: !sections.isEmpty, name: sections.first { $0.id == part.key.id }?.name)
      }
    }
  }

  /// A section of a list's, or what's in none.
  public struct Part: Hashable, Sendable, Identifiable {
    /// Empty: in none.
    public let id: String
    public let count: Int
    public let cards: [Board.Card]
    /// The list has sections, so it's said which one this is.
    public let hasHeading: Bool
    /// Nil: these are in none.
    public let name: String?
  }

  public let id: String
  public let options: ListOptions
  public let columns: [Column]
  /// The area's own, for a column before the lists'.
  public let routines: [RoutineRow]
  /// The day they're checked in on.
  public let today: String
}
