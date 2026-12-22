import Foundation

// The core's screens as Swift reads them: the fields the app draws, named as the core names them
// (crates/ensydo-core/src/screens: row.rs, today.rs, list.rs, browse.rs). A field left out here is
// ignored; ModelTests reads each model from the real core.

/// A list's icon: a Lucide icon's name or an emoji.
public enum ListIcon: Hashable, Sendable, Decodable {
  case lucide(String)
  case emoji(String)

  private enum Keys: String, CodingKey { case kind, name, emoji }
  public init(from decoder: any Decoder) throws {
    let c = try decoder.container(keyedBy: Keys.self)
    if try c.decode(String.self, forKey: .kind) == "emoji" {
      self = .emoji(try c.decode(String.self, forKey: .emoji))
    } else {
      self = .lucide(try c.decode(String.self, forKey: .name))
    }
  }
}

public struct DateFact: Hashable, Sendable, Decodable {
  public enum Word: String, Sendable, Decodable {
    case today, tomorrow, yesterday, weekday, date, dateWithYear
  }
  /// `2026-12-22`
  public let date: String
  /// `18:00`
  public let time: String?
  /// Days from today.
  public let days: Int
  public let word: Word
}

/// The date a row shows, and how.
public struct RowDate: Hashable, Sendable, Decodable {
  public enum Said: String, Sendable, Decodable { case date, time, nothing }
  public enum Tone: String, Sendable, Decodable { case plain, today, late }
  public let deadline: Bool
  public let date: DateFact
  public let said: Said
  public let tone: Tone
  public let `repeat`: Bool
  public let calendar: Bool
  public let bell: Bool
  public let left: Int?
}

public struct TaskRow: Hashable, Sendable, Decodable, Identifiable {
  public struct Progress: Hashable, Sendable, Decodable {
    public let done: Int
    public let total: Int
  }
  public let id: String
  public let listId: String
  public let listName: String
  public let kind: String
  public let title: String
  public let done: Bool
  public let cancelled: Bool
  public let hasNotes: Bool
  public let priority: Int
  public let pinned: Bool
  public let overdue: Bool
  public let evening: Bool
  public let progress: Progress?
  public let tags: [String]
  public let comments: Int
  public let attachments: Int
  public let when: RowDate?
  public let tagColor: String?

  public var isNote: Bool { kind == "note" }
}

public struct Today: Hashable, Sendable, Decodable {
  public struct Group: Hashable, Sendable, Decodable, Identifiable {
    public let listId: String
    public let name: String
    public let icon: ListIcon
    public let color: String?
    public let inbox: Bool
    public let rows: [TaskRow]
    public var id: String { listId }
  }
  public let today: String
  /// When the day turns (ms): the core wants a `tick` then.
  public let nextDayAt: Int64?
  public let pinned: [TaskRow]
  public let overdue: [TaskRow]
  public let groups: [Group]
  public let evening: [TaskRow]
  public let done: [TaskRow]

  /// Open tasks on the page.
  public var open: Int {
    pinned.count + overdue.count + evening.count + groups.reduce(0) { $0 + $1.rows.count }
  }
}

public struct ListScreen: Hashable, Sendable, Decodable, Identifiable {
  public struct Row: Hashable, Sendable, Decodable, Identifiable {
    public let depth: Int
    public let task: TaskRow
    public var id: String { task.id }
  }
  public struct Head: Hashable, Sendable, Decodable {
    public let kind: String
    public let id: String?
    public let name: String?
  }
  public struct Part: Hashable, Sendable, Decodable, Identifiable {
    public let key: String
    public let head: Head?
    public let rows: [Row]
    public let open: Int
    public var id: String { key }
  }
  public let id: String
  public let name: String
  public let description: String?
  public let inbox: Bool
  public let icon: ListIcon
  public let color: String?
  /// The page from top to bottom, finished tasks last.
  public let parts: [Part]
}

public struct Browse: Hashable, Sendable, Decodable {
  public struct Count: Hashable, Sendable, Decodable {
    public let late: Int
    public let today: Int
  }
  public struct Place: Hashable, Sendable, Decodable, Identifiable {
    public let id: String
    public let name: String
    public let count: Count
    public let icon: ListIcon
    public let color: String?
  }
  public struct Smart: Hashable, Sendable, Decodable, Identifiable {
    public let view: String
    public let count: Count
    public var id: String { view }
  }
  public struct Area: Hashable, Sendable, Decodable {
    public let id: String?
    public let name: String?
    public let shared: Bool
    public let lists: [Place]
  }
  public let inbox: Place?
  public let smart: [Smart]
  public let areas: [Area]
  /// Whether the areas' names are shown.
  public let headings: Bool
  /// The colour a new list gets.
  public let freshColor: String
}

/// What quick add reads out of a title while it's typed (screens/quick_add.rs).
public struct QuickAdd: Hashable, Sendable, Decodable {
  public struct Due: Hashable, Sendable, Decodable {
    public let date: String
    public let time: String?
  }
  /// The title the task gets.
  public let text: String
  public let start: Due?
  public let deadline: Due?
  public let evening: Bool
  public let priority: Int
  public let tags: [String]
  /// The list a "~name" names.
  public let listId: String?
}
