import Foundation

// The core's screens as Swift reads them: the fields the app draws, named as the core names them
// (crates/ensydo-core/src/screens: row.rs, today.rs, list.rs, browse.rs, upcoming.rs, task.rs). A field left out here is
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

/// A list's mark on a row of another page: its icon in its colour.
public struct ListMark: Hashable, Sendable, Decodable {
  public let icon: ListIcon
  public let color: String?
  public let inbox: Bool
}

/// A person's picture (a `data:` URL), else their letters on their colour.
public struct Avatar: Hashable, Sendable, Decodable {
  public let picture: String?
  public let color: String
  public let letters: String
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
  /// The area of its list, on pages that mix lists.
  public struct Area: Hashable, Sendable, Decodable {
    /// `named`, or one the app words itself: `sharedWithYou`, `default`.
    public let kind: String
    public let name: String?
    /// The list's name when the area alone doesn't say it.
    public let listName: String?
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
  /// Its subtasks and the lines of its checklist.
  public let progress: Progress?
  public let tags: [String]
  public let comments: Int
  public let unread: Int
  public let attachments: Int
  public let when: RowDate?
  public let tagColor: String?
  public let listMark: ListMark?
  public let area: Area?
  public let sectionName: String?

  public var isNote: Bool { kind == "note" }
}

public struct Today: Hashable, Sendable, Decodable {
  public struct Group: Hashable, Sendable, Decodable, Identifiable {
    public struct List: Hashable, Sendable, Decodable {
      public let listId: String
      public let name: String
      public let icon: ListIcon
      public let color: String?
      public let inbox: Bool
    }
    /// Always there while this app has no View options: Today is grouped by list until chosen.
    public let list: List?
    public let rows: [TaskRow]
    public var id: String { list?.listId ?? "" }
  }
  public let today: String
  /// When the day turns (ms): the core wants a `tick` then.
  public let nextDayAt: Int64?
  public let pinned: [TaskRow]
  public let overdue: [TaskRow]
  public let groups: [Group]
  public let evening: [TaskRow]
  public let done: [TaskRow]
  /// How many Reschedule would move.
  public let reschedule: Int

  /// Open tasks on the page.
  public var open: Int {
    pinned.count + overdue.count + evening.count + groups.reduce(0) { $0 + $1.rows.count }
  }
}

public struct Upcoming: Hashable, Sendable, Decodable {
  public struct Group: Hashable, Sendable, Decodable, Identifiable {
    public enum Kind: String, Sendable, Decodable { case overdue, day, later, none }
    public let kind: Kind
    /// A day's date.
    public let date: String?
    /// Its distance from today.
    public let days: Int?
    public let rows: [TaskRow]
    public var id: String { date ?? kind.rawValue }
  }
  public let today: String
  public let pinned: [TaskRow]
  public let groups: [Group]
  public let done: [TaskRow]
}

/// A task's card.
public struct TaskCard: Hashable, Sendable, Decodable, Identifiable {
  public struct CheckItem: Hashable, Sendable, Decodable, Identifiable {
    public let id: String
    public let text: String
    public let done: Bool
  }
  public struct Comment: Hashable, Sendable, Decodable, Identifiable {
    public let id: String
    public let body: String
    /// Empty when the author shares no profile.
    public let name: String
    public let own: Bool
    public let avatar: Avatar
    public let unread: Bool
    /// ISO time.
    public let createdAt: String?
  }
  /// What the When chip says.
  public struct WhenChip: Hashable, Sendable, Decodable {
    public let start: DateFact?
    public let ends: String?
    public let lastDay: DateFact?
    public let someday: Bool
    public let deadline: DateFact?
    /// The deadline's last week counts down.
    public let left: Int?
    public let dueBy: Bool
    public let `repeat`: Bool
    public let bell: Bool
  }
  public struct When: Hashable, Sendable, Decodable {
    public enum Tone: String, Sendable, Decodable { case late, now }
    public let tone: Tone?
    public let chip: WhenChip?
  }
  /// A day the When menu offers.
  public struct QuickDay: Hashable, Sendable, Decodable, Identifiable {
    /// `today`, `evening`, `tomorrow`, `nextWeek`; for a deadline also `friday`.
    public let kind: String
    public let date: String
    /// The task has it.
    public let on: Bool
    public var id: String { kind }
  }
  /// What the When sheet shows.
  public struct Picker: Hashable, Sendable, Decodable {
    public struct Due: Hashable, Sendable, Decodable {
      public let date: String
      public let time: String?
    }
    /// The start it works from: the task's, or today as a draft; nil once it's put off to Someday.
    public let start: Due?
    /// The start is only today's draft.
    public let draft: Bool
    public let quick: [QuickDay]
    public let deadlineQuick: [QuickDay]
    /// The weekdays in the order the user's week runs, 0 Sunday … 6 Saturday.
    public let week: [Int]
    public let `repeat`: RepeatFacts?
  }
  /// A reminder that's set.
  public struct Reminder: Hashable, Sendable, Decodable {
    /// From the date's time, or from midnight of its day without one.
    public let minutes: Double
    public let fires: DateFact?
    public let word: ReminderWord
  }
  /// The usual reminders, to set or take away.
  public struct ReminderChoices: Hashable, Sendable, Decodable {
    public let chips: [Int]
    public let words: [ReminderWord]
    public let on: [Bool]
    /// The chips are tonight's hours.
    public let tonight: Bool
    /// No more can be added.
    public let full: Bool
    public let due: DateFact?
  }
  public struct Section: Hashable, Sendable, Decodable, Identifiable {
    public let id: String
    public let name: String
  }
  public let row: TaskRow
  /// The notes, as Markdown.
  public let body: String
  public let checklist: [CheckItem]
  public let checklistDone: [CheckItem]
  /// The checklist is the task's body.
  public let checklistMode: Bool
  public let checklistAllowed: Bool
  public let subtasks: [TaskRow]
  public let subtaskProgress: TaskRow.Progress?
  public let comments: [Comment]
  /// Its section, and those its list has.
  public let section: Section?
  public let sections: [Section]
  /// The task it's under.
  public let parentTitle: String?
  public let when: When
  public let picker: Picker
  public let reminders: [Reminder]
  public let deadlineReminders: [Reminder]
  public let reminderChoices: ReminderChoices
  public let deadlineReminderChoices: ReminderChoices
  public var id: String { row.id }
}

/// A repeat rule in facts, which the app words.
public struct RepeatFacts: Hashable, Sendable, Decodable {
  public enum Unit: String, Hashable, Sendable, Decodable { case day, week, month, year }
  public enum Frequency: String, Hashable, Sendable, Decodable {
    case daily, weekly, monthly, yearly
  }
  public enum End: String, Hashable, Sendable, Decodable { case never, date, count }
  /// Monday to Friday counts as `day`.
  public let unit: Unit
  public let freq: Frequency
  public let interval: Int
  public let workdays: Bool
  /// A weekly rule's weekdays, 0 Sunday … 6 Saturday.
  public let days: [Int]
  public let monthDay: Int
  /// On the month's last day.
  public let last: Bool
  /// Counted from the day it's completed.
  public let fromDone: Bool
  public let end: End
  public let until: String?
  public let untilDay: DateFact?
  /// Its weekdays, when they aren't just the start's.
  public let ownDays: [Int]
  /// How many times are left.
  public let left: Int?
  public let paused: Bool
}

/// How a reminder is said.
public struct ReminderWord: Hashable, Sendable, Decodable {
  public enum Kind: String, Hashable, Sendable, Decodable {
    case onTime, before, after, sameDay, daysBefore, daysAfter, at
  }
  public enum Unit: String, Hashable, Sendable, Decodable { case minute, hour, day, week }
  public let kind: Kind
  public let amount: Int
  public let unit: Unit
  public let time: String?
}

/// What a date typed in words reads as.
public struct WhenReading: Hashable, Sendable, Decodable {
  public let someday: Bool
  public let start: DateFact?
  public let evening: Bool
  public let `repeat`: RepeatFacts?
  public let deadline: DateFact?
  public let left: Int?
}

public struct ListScreen: Hashable, Sendable, Decodable, Identifiable {
  public struct Row: Hashable, Sendable, Decodable, Identifiable {
    public let depth: Int
    public let task: TaskRow
    /// Its notes' first lines, when the list shows them.
    public let description: String?
    public var id: String { task.id }
  }
  /// What a group of a sorted page has in common (the core's `GroupKey`).
  public struct Key: Hashable, Sendable, Decodable {
    /// `day`, `priority`, `tag`, `list`, `overdue`, `later`, `noDate`, `noTag`, …
    public let kind: String
    public let date: String?
    public let days: Int?
    public let priority: Int?
    public let tag: String?
    public let id: String?
  }
  public struct Head: Hashable, Sendable, Decodable {
    /// `pinned`, `section`, `group`, `completed`, `sublist`
    public let kind: String
    public let id: String?
    public let name: String?
    public let key: Key?
    public let icon: ListIcon?
    public let color: String?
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
    public let icon: ListIcon?
    public let color: String?
    public let lists: [Place]
  }
  public struct Filter: Hashable, Sendable, Decodable, Identifiable {
    public let id: String
    public let name: String
    public let icon: ListIcon
  }
  public let inbox: Place?
  public let smart: [Smart]
  public let filters: [Filter]
  public let areas: [Area]
  /// Whether the areas' names are shown.
  public let headings: Bool
  /// The colour a new list gets.
  public let freshColor: String
  /// The account's own face; none in local mode.
  public let me: Avatar?
}

/// What quick add reads out of a title while it's typed (screens/quick_add.rs).
public struct QuickAdd: Hashable, Sendable, Decodable {
  public struct Due: Hashable, Sendable, Decodable {
    public let date: String
    public let time: String?
  }
  /// A piece of what's typed that was read as a date, in UTF-16 units.
  public struct Span: Hashable, Sendable, Decodable {
    public let start: Int
    public let end: Int
    public let deadline: Bool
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
  /// What to mark in the field.
  public let spans: [Span]
}
