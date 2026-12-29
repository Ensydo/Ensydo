import Foundation

// Updates › For you as the core has it (screens/updates.rs, feed.rs, reminders.rs): what others did
// in shared lists, and the reminders missed. Facts only; the app words them.

public struct Updates: Hashable, Sendable, Decodable {
  public struct Person: Hashable, Sendable, Decodable {
    public let id: String
    public let name: String
    public let you: Bool
    public let avatar: Avatar
  }
  /// A section something moved from or to.
  public struct Section: Hashable, Sendable, Decodable {
    public enum Is: String, Sendable, Decodable { case none, gone, named }
    public let `is`: Is
    public let name: String?
  }
  /// One kind of change, and how often in a row.
  public struct Said: Hashable, Sendable, Decodable {
    /// `completed`, `movedTo`…: one this build doesn't know is worded "changed".
    public let said: String
    public let count: Int
    /// The list moved to or from; nil: one the user can't see.
    public let list: String?
    public let inbox: Bool?
    /// Who it was assigned to.
    public let name: String?
    public let from: Section?
    public let to: Section?
    /// Said of an area, not a list.
    public let area: Bool?

    private enum Keys: String, CodingKey { case said, count, list, inbox, name, from, to, area }
    public init(from decoder: any Decoder) throws {
      let c = try decoder.container(keyedBy: Keys.self)
      said = try c.decode(String.self, forKey: .said)
      // Only a run of changes counts them; a change on the own card is one (`OwnChange`).
      count = try c.decodeIfPresent(Int.self, forKey: .count) ?? 1
      list = try c.decodeIfPresent(String.self, forKey: .list)
      inbox = try c.decodeIfPresent(Bool.self, forKey: .inbox)
      name = try c.decodeIfPresent(String.self, forKey: .name)
      from = try c.decodeIfPresent(Section.self, forKey: .from)
      to = try c.decodeIfPresent(Section.self, forKey: .to)
      area = try c.decodeIfPresent(Bool.self, forKey: .area)
    }
  }
  /// The values that changed.
  public enum Detail: Hashable, Sendable, Decodable {
    case names(old: String, new: String)
    case dates(old: DateFact?, new: DateFact?)
    case priorities(old: Int, new: Int)
    case tags(String)
    case noRepeat
    /// One this build doesn't know.
    case other

    private enum Keys: String, CodingKey { case detail, old, new, text }
    public init(from decoder: any Decoder) throws {
      let c = try decoder.container(keyedBy: Keys.self)
      switch try c.decode(String.self, forKey: .detail) {
      case "names":
        self = .names(
          old: try c.decode(String.self, forKey: .old), new: try c.decode(String.self, forKey: .new))
      case "dates":
        self = .dates(
          old: try c.decodeIfPresent(DateFact.self, forKey: .old),
          new: try c.decodeIfPresent(DateFact.self, forKey: .new))
      case "priorities":
        self = .priorities(
          old: try c.decode(Int.self, forKey: .old), new: try c.decode(Int.self, forKey: .new))
      case "tags": self = .tags(try c.decode(String.self, forKey: .text))
      case "noRepeat": self = .noRepeat
      default: self = .other
      }
    }
  }
  public struct When: Hashable, Sendable, Decodable {
    /// Nil today: just now.
    public let ago: SearchResults.Ago?
    public let today: Bool
    public let time: String
  }
  public struct Line: Hashable, Sendable, Decodable, Identifiable {
    public let key: String
    public let by: Person?
    public let fresh: Bool
    public let says: [Said]
    public let detail: Detail?
    public let viaAi: Bool
    /// A comment's first lines.
    public let quote: String?
    public let when: When
    public var id: String { key }
  }
  public struct List: Hashable, Sendable, Decodable {
    public let id: String
    public let name: String
    public let mark: ListMark
    public let trashed: Bool
  }
  /// What happened to a task (or list) on a day.
  public struct Card: Hashable, Sendable, Decodable, Identifiable {
    public let key: String
    public let item: String
    public let day: DateFact
    public let firstOfDay: Bool
    public let task: TaskRow?
    public let list: List?
    /// What it was called, when it's gone.
    public let title: String?
    public let onList: Bool
    public let lines: [Line]
    /// How many lines at the end show only when asked for.
    public let folded: Int
    public let fresh: Int
    public var id: String { key }
  }
  /// A reminder that came and wasn't looked at.
  public struct Missed: Hashable, Sendable, Decodable, Identifiable {
    /// The task or routine it's of.
    public struct Subject: Hashable, Sendable, Decodable {
      /// Empty: untitled.
      public let title: String
      public let color: String?
      public let habit: Bool
      public let listId: String?
      public let listName: String?
      public let inbox: Bool
    }
    public struct Reminder: Hashable, Sendable, Decodable {
      /// The task's or routine's id.
      public let id: String
      /// Which occurrence: a task's start date, a routine's day.
      public let occ: String
      /// When it came, ms.
      public let at: Double
      public let subject: Subject?
      public let date: String
      public let time: String
      public let mark: ListIcon?
    }
    /// Why it still waits.
    public struct Why: Hashable, Sendable, Decodable {
      /// `starts`, `deadline` (both with their day) or `routine`.
      public let why: String
      public let day: DateFact?
    }
    public let last: Reminder
    /// The days it came, oldest first; more than one: said on the row.
    public let occs: [String]
    public let seen: Bool
    public let today: Bool
    /// Nil: nothing more to say, as after a snooze.
    public let why: Why?
    public var id: String { last.id }
  }

  /// How many changes are new.
  public let fresh: Int
  public let nothingNew: Bool
  public let missed: [Missed]
  public let cards: [Card]
  /// The card "Seen up to here" stands above.
  public let seenAt: Int?
  public let more: Bool
  /// The spaces a look at the page marks as seen.
  public let look: [String]
  public let empty: Bool

  /// How many changes the first page and each "Show more" bring.
  public static let step = 40
}
