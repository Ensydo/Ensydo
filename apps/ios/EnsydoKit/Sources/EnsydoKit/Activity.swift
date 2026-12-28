import Foundation

// Activity as the core has it (screens/activity.rs): everything that happened in the user's lists,
// by them and those they share with, or what happened to one task.

public struct Activity: Hashable, Sendable, Decodable {
  public struct Person: Hashable, Sendable, Decodable, Identifiable {
    public let id: String
    public let name: String
    public let you: Bool
    public let avatar: Avatar
    public let chosen: Bool
  }
  public struct List: Hashable, Sendable, Decodable, Identifiable {
    /// `inbox`, `list`, `area`, `personal` or `sharedWithYou`.
    public let `is`: String
    /// `area:…` for an area: all its lists.
    public let id: String
    public let name: String
    /// 1 under its area.
    public let depth: Int
    public let mark: ListMark?
    public let chosen: Bool
  }
  public struct Kind: Hashable, Sendable, Decodable, Identifiable {
    public let kind: String
    public let chosen: Bool
    public var id: String { kind }
  }
  /// `nothing` has happened yet, or nothing `filtered` matches.
  public enum Empty: String, Sendable, Decodable { case nothing, filtered }

  public let any: Bool
  /// Empty with fewer than two, as the lists are: nothing to choose.
  public let people: [Person]
  public let lists: [List]
  public let kinds: [Kind]
  public let filtering: Bool
  public let cards: [Updates.Card]
  public let more: Bool
  /// How much happened to the one task it's of.
  public let total: Int?
  public let empty: Empty?

  /// How many changes the first page and each "Show more" bring.
  public static let step = 60

  /// What it's narrowed to; nothing chosen lets all through.
  public struct Filter: Hashable, Sendable {
    public var people: [String] = []
    public var lists: [String] = []
    public var kinds: [String] = []
    /// Words in a task's title.
    public var query = ""
    /// This one task's own.
    public var task = ""

    public init(task: String = "") { self.task = task }

    /// One more chosen, or one fewer.
    public mutating func tap(_ part: WritableKeyPath<Self, [String]>, _ id: String) {
      if let at = self[keyPath: part].firstIndex(of: id) {
        self[keyPath: part].remove(at: at)
      } else {
        self[keyPath: part].append(id)
      }
    }

    var json: [String: JSON] {
      var all: [String: JSON] = [:]
      if !people.isEmpty { all["people"] = .array(people.map(JSON.string)) }
      if !lists.isEmpty { all["lists"] = .array(lists.map(JSON.string)) }
      if !kinds.isEmpty { all["kinds"] = .array(kinds.map(JSON.string)) }
      if !query.isEmpty { all["query"] = .string(query) }
      if !task.isEmpty { all["task"] = .string(task) }
      return all
    }
  }
}
