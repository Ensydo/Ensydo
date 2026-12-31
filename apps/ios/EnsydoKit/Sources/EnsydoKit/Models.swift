import Foundation

// The core's screens as Swift reads them: the fields the app draws, named as the core names them
// (crates/ensydo-core/src/screens: row.rs, today.rs, list.rs, browse.rs, upcoming.rs, task.rs). A field left out here is
// ignored; ModelTests reads each model from the real core.

/// A list's icon: a Lucide icon's name or an emoji.
public enum ListIcon: Hashable, Sendable, Decodable {
  case lucide(String)
  case emoji(String)

  /// A list's without one of its own.
  public static let usual = ListIcon.lucide("list")

  /// Out of how it's stored; nil: neither of the two.
  public init?(stored: String) {
    if stored.hasPrefix("lucide:") {
      self = .lucide(String(stored.dropFirst(7)))
    } else if stored.hasPrefix("emoji:") {
      self = .emoji(String(stored.dropFirst(6)))
    } else {
      return nil
    }
  }

  /// As it's stored.
  public var stored: String {
    switch self {
    case .lucide(let name): "lucide:\(name)"
    case .emoji(let emoji): "emoji:\(emoji)"
    }
  }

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

/// What Edit list can change; nil: back to none, or to the usual icon.
public enum ListChange: Hashable, Sendable {
  case name(String)
  case color(String?)
  case icon(ListIcon?)
  /// Markdown. `over`: the text it was typed over, so that what another device wrote since stays.
  case description(String, over: String? = nil)
  /// Its tasks show its colour in Today and other views that mix lists.
  case marked(Bool)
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

/// Who a task is assigned to.
public struct Assignee: Hashable, Sendable, Decodable, Identifiable {
  public let id: String
  /// Empty when they share no profile.
  public let name: String
  public let you: Bool
  public let avatar: Avatar
}

/// A row says only its person's id; the screen says each of those people once.
struct RowPerson: Hashable, Sendable, Decodable {
  /// Those a screen names, by id, and the lists they're no longer in.
  struct Named: Sendable {
    static let key = CodingUserInfoKey(rawValue: "rowPeople")!
    let people: [String: Assignee]
    let gone: [String: [String]]

    /// Nil when it names nobody: they come first in its text (screens/row_people.rs).
    init?(_ text: String) throws {
      guard text.hasPrefix(#"{"rowPeople":"#) else { return nil }
      func read<T: Decodable>(_ name: String) throws -> T? {
        try RawJSON.field(text, name).map { try JSONDecoder().decode(T.self, from: Data($0.utf8)) }
      }
      people = try read("rowPeople") ?? [:]
      gone = try read("rowGone") ?? [:]
    }
  }

  let id: String
  let person: Assignee?
  let left: [String]

  init(from decoder: any Decoder) throws {
    id = try decoder.singleValueContainer().decode(String.self)
    let named = decoder.userInfo[Named.key] as? Named
    person = named?.people[id]
    left = named?.gone[id] ?? []
  }
}

/// A link in a task's title, which the row shows by its words alone.
public struct TitleLink: Hashable, Sendable, Decodable {
  /// The titles of the tasks a screen's links go to, by the link's code.
  struct Tasks: Sendable {
    static let key = CodingUserInfoKey(rawValue: "linkedTasks")!
    let titles: [String: String]

    /// Nil when it links to none, as most.
    init?(_ text: String, _ data: Data) throws {
      guard data.range(of: Data(#""linkedTasks":"#.utf8)) != nil,
        let field = RawJSON.field(text, "linkedTasks")
      else { return nil }
      struct Task: Decodable {
        let code: String
        let title: String
      }
      let tasks = try JSONDecoder().decode([Task].self, from: Data(field.utf8))
      titles = .init(tasks.map { ($0.code, $0.title) }) { first, _ in first }
    }
  }

  /// Where it is in the title, in UTF-16 units.
  let range: NSRange
  /// Its label, else its address.
  let text: String
  /// A bare link to a task shows that task's title.
  let task: String?
  public let url: URL?

  private enum CodingKeys: String, CodingKey { case from, to, text, url, task, bare }

  public init(from decoder: any Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    let from = try c.decode(Int.self, forKey: .from)
    range = NSRange(location: from, length: try c.decode(Int.self, forKey: .to) - from)
    text = try c.decode(String.self, forKey: .text)
    url = URL(string: try c.decode(String.self, forKey: .url))
    let tasks = decoder.userInfo[Tasks.key] as? Tasks
    let bare = try c.decodeIfPresent(Bool.self, forKey: .bare) ?? false
    let title = try bare ? c.decodeIfPresent(String.self, forKey: .task).flatMap { tasks?.titles[$0] } : nil
    task = title?.isEmpty == false ? title : nil
  }
}

/// A piece of a title as it's shown.
public struct TitlePiece: Hashable, Sendable {
  public let text: String
  /// Where it is in the title as written, in UTF-16 units; nil: these words aren't in it.
  public let start: Int?
  /// Where it leads, if it's a link.
  public let url: URL?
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
    public init(done: Int, total: Int) {
      self.done = done
      self.total = total
    }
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
  /// As written: a link in it is Markdown.
  public let title: String
  private let titleLinks: [TitleLink]?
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
  /// Whom it's assigned to: an id, which the screen's `rowPeople` says who it is.
  let assignee: RowPerson?
  /// A note's first lines, on the page of all notes.
  public let preview: [String]?

  /// Who it's assigned to, to show; nil also for someone no longer in its list.
  public var who: Assignee? { assignee.flatMap { $0.left.contains(listId) ? nil : $0.person } }
  public var isNote: Bool { kind == "note" }
  public var hasTitleLinks: Bool { titleLinks?.isEmpty == false }
  /// Its title as it's read: a link by its words.
  public var name: String { hasTitleLinks ? titlePieces.map(\.text).joined() : title }
  public var titlePieces: [TitlePiece] {
    let written = title as NSString
    var out: [TitlePiece] = []
    var at = 0
    func plain(to end: Int) {
      guard end > at else { return }
      let text = written.substring(with: NSRange(location: at, length: end - at))
      out.append(.init(text: text, start: at, url: nil))
    }
    for link in titleLinks ?? [] where link.range.location >= at && link.range.upperBound <= written.length {
      plain(to: link.range.location)
      let words = written.range(of: link.text, range: link.range)
      out.append(
        .init(
          text: link.task ?? link.text,
          start: link.task == nil && words.location != NSNotFound ? words.location : nil, url: link.url))
      at = link.range.upperBound
    }
    plain(to: written.length)
    return out
  }
}

public struct Today: Hashable, Sendable, Decodable, Viewed {
  public struct Group: Hashable, Sendable, Decodable, Identifiable {
    public struct List: Hashable, Sendable, Decodable {
      public let listId: String
      public let name: String
      public let icon: ListIcon
      public let color: String?
      public let inbox: Bool
    }
    public let key: ListScreen.Key
    /// Grouped by list: which.
    public let list: List?
    public let rows: [TaskRow]
    /// What a task let go on it gets; nil: it takes none.
    let drop: JSON?
    public var id: ListScreen.Key { key }
  }
  /// A group without tasks, there while one is dragged: a list's, or This Evening.
  public struct Empty: Hashable, Sendable, Decodable, Identifiable {
    /// Nil: This Evening.
    public let list: Group.List?
    let drop: JSON
    /// The part it stands before, of those with tasks.
    let before: Int
    public var id: JSON { drop }
  }
  public let today: String
  /// When the day turns (ms): the core wants a `tick` then.
  public let nextDayAt: Int64?
  public let options: ListOptions
  public let pinned: [TaskRow]
  public let overdue: [TaskRow]
  public let groups: [Group]
  public let evening: [TaskRow]
  public let done: [TaskRow]
  /// The ones due today, those still to do first.
  public let routines: [RoutineRow]
  /// How many Reschedule would move.
  public let reschedule: Int
  public let filters: ListFilters
  /// The calendars' events of the day.
  public let events: DayEvents
  let empty: [Empty]

  /// Open tasks on the page.
  public var open: Int {
    pinned.count + overdue.count + evening.count + groups.reduce(0) { $0 + $1.rows.count }
  }
}

public struct Upcoming: Hashable, Sendable, Decodable, Viewed {
  public struct Group: Hashable, Sendable, Decodable, Identifiable {
    public enum Kind: String, Sendable, Decodable { case overdue, day, later, none }
    public let kind: Kind
    /// A day's date.
    public let date: String?
    /// Its distance from today.
    public let days: Int?
    public let rows: [TaskRow]
    /// What a task let go on it gets; nil: it takes none.
    let drop: JSON?
    public var id: String { date ?? kind.rawValue }
  }
  /// A group without tasks, there while one is dragged.
  public struct Empty: Hashable, Sendable, Decodable, Identifiable {
    public let kind: Group.Kind
    public let date: String?
    public let days: Int?
    let drop: JSON?
    /// The part it stands before: Pinned, if it's there, then the groups.
    let before: Int
    public var id: String { date ?? kind.rawValue }
  }
  /// Grouped otherwise than by date: what its tasks have in common.
  public struct Part: Hashable, Sendable, Decodable, Identifiable {
    public let key: ListScreen.Key
    public let listName: String?
    public let rows: [TaskRow]
    public var id: ListScreen.Key { key }
  }
  public let today: String
  public let options: ListOptions
  public let pinned: [TaskRow]
  /// By date, else empty.
  public let groups: [Group]
  /// By anything else, else empty.
  public let parts: [Part]
  public let done: [TaskRow]
  public let filters: ListFilters
  /// The calendars' events of the week.
  public let events: WeekEvents
  let empty: [Empty]
}

/// Tasks from every list that have something in common (the core's `ViewScreen`), or every note
/// (its `NotesScreen`).
public struct Gathered: Hashable, Sendable, Decodable, Viewed {
  public struct Color: Hashable, Sendable, Decodable {
    public let color: String
    /// Chosen by the user, not the tag's automatic one.
    public let picked: Bool
  }
  /// A saved filter's.
  public let name: String?
  public let description: String?
  public let options: ListOptions
  public let groups: [Upcoming.Part]
  private let finished: [TaskRow]?
  /// Whether finished tasks can be shown: a filter can choose them itself.
  private let canShowDone: Bool?
  /// A tag's.
  public let tagColor: Color?
  public let filters: ListFilters
  /// When a note moves from This week to Earlier.
  public let nextChangeAt: Int64?

  private enum CodingKeys: String, CodingKey {
    case name, description, options, groups, tagColor, filters, nextChangeAt
    case finished = "done"
    case canShowDone = "offersDone"
  }
  public var done: [TaskRow] { finished ?? [] }
  /// Notes are never finished.
  public var offersDone: Bool { canShowDone ?? false }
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
    public let editedAt: String?
    /// How long ago; nil: just now.
    public let ago: SearchResults.Ago?
    /// What a link to it ends in: the task's, then `#c-` and this.
    public let code: String
    public let files: [Attachment]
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
    /// What a deadline's tile says under it: `weekday` or `dayMonth`.
    public let note: String?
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
    /// How long the task takes.
    public let length: Length
  }
  public struct Length: Hashable, Sendable, Decodable {
    /// Whole days from two on, else hours and minutes.
    public struct Word: Hashable, Sendable, Decodable {
      public let days: Int
      public let hours: Int
      public let minutes: Int
    }
    /// A length offered with one tap.
    public struct Choice: Hashable, Sendable, Decodable {
      public let minutes: Int
      public let word: Word
      public let on: Bool
    }
    /// Hours and minutes with a time, days without one.
    public let choices: [Choice]
    /// Nil: no length.
    public let picked: Word?
    /// The picked one isn't among the choices.
    public let other: Bool
    /// The start it counts from; nil: there's none to give a length.
    public let from: DateFact?
    /// When a timed start with a length ends, `17:30`.
    public let ends: String?
    /// The last day of a task over several.
    public let lastDay: DateFact?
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
  public let assignee: Assignee?
  /// Its tags' colours as stored, by tag.
  public let tagColors: [String: String]?
  /// What stands for it in its link (`/t/<code>`).
  public let code: String
  /// What its menu offers: Won't do (which asks first, for one that repeats) and Skip this one.
  public let wontDo: Bool
  public let wontDoAsks: Bool
  public let skip: Bool
  /// The notes, as Markdown.
  public let body: String
  /// The tasks its title, notes and comments link to.
  public let linked: [LinkedTask]
  public let checklist: [CheckItem]
  public let checklistDone: [CheckItem]
  /// The checklist is the task's body.
  public let checklistMode: Bool
  public let checklistAllowed: Bool
  public let subtasks: [TaskRow]
  public let subtaskProgress: TaskRow.Progress?
  public let comments: [Comment]
  /// The comment written and not sent, kept on this device; nil: none.
  public let draft: String?
  /// The ids it had before it was moved to another list, newest first; nil: none.
  public let former: [String]?
  /// Up to when its comments are read once they're shown; nil: nothing is new.
  public let readUpTo: String?
  /// Oldest first.
  public let attachments: [Attachment]
  /// The user is told of its comments and when it's done.
  public let following: Bool
  /// Its list is shared with the user to look at only; nil: no.
  public let viewOnly: Bool?
  /// It's in the trash; nil: no.
  public let trashed: Bool?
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

  /// Nothing of its own: every one of its unit, without an end.
  public var plain: Bool {
    interval == 1 && end == .never && !fromDone && !paused && !last && ownDays.isEmpty
  }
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

/// Where the wheels of a reminder of one's own stand: `amount` of `unit` before a time, or the day
/// before an all-day date and the time on it.
public struct ReminderWheel: Hashable, Sendable {
  public var day = 0
  public var hour = 9
  public var minute = 0
  public var amount = 15
  /// In minutes, one of the answer's `units`.
  public var unit = 1

  public init() {}

  var json: JSON {
    [
      "day": .int(Int64(day)), "hour": .int(Int64(hour)), "minute": .int(Int64(minute)),
      "amount": .int(Int64(amount)), "unit": .int(Int64(unit)),
    ]
  }
}

/// What the wheels come to (the core's `reminder_other`).
public struct OtherReminder: Hashable, Sendable, Decodable {
  /// Amount and unit; else a day and a time on it.
  public let timed: Bool
  public let days: [Int]
  public let units: [Int]
  /// How far the amount goes for the wheel's unit, and the amount within it.
  public let most: Int
  public let amount: Int
  public let minutes: Int
  public let fires: DateFact?
  /// It isn't set already, nor one too many.
  public let canAdd: Bool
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

public struct ListScreen: Hashable, Sendable, Decodable, Identifiable, Viewed {
  public struct Row: Hashable, Sendable, Decodable, Identifiable {
    public let depth: Int
    public let task: TaskRow
    /// Its notes' first lines, when the list shows them.
    public let description: String?
    /// Its subtasks are folded; nil: it has none to fold.
    public let fold: Bool?
    /// A new task can be placed beside it.
    var plus: Bool?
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
    /// The list's first section, its last: nowhere further to move it.
    public let first: Bool?
    public let last: Bool?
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
  public let canAddSection: Bool
  public let icon: ListIcon
  public let color: String?
  /// The page from top to bottom, finished tasks last.
  public let parts: [Part]
  public let options: ListOptions
  public let filters: ListFilters
  public let archived: Bool
  /// The areas it can go to; none: it can't be moved.
  public let moveTargets: [MoveTarget]?
  /// Someone else's, shared with the user: not theirs to archive or delete.
  public let member: Bool?
  /// An area, not a list.
  public let area: Bool?
  /// `list` or `board`: the user's choice, on all their devices.
  public let layout: String?
  /// It holds notes alone, whose rows carry their first lines (`isNotebook`).
  let notebook: Bool?
  /// The tour's first list.
  public let tour: Bool?
  /// Its routines; none while the filter hides them.
  public let routines: [RoutineRow]
  /// How much of what others do in it the user is told (`default`, `all`, `mine`, `off`); nil:
  /// nobody else is in it.
  public let notify: String?
  /// The day its routines are checked in on, and when that ends (ms).
  public let today: String
  public let nextDayAt: Int64?
}

/// A list's view options: what applies and what there is to choose, in order.
public struct ListOptions: Hashable, Sendable, Decodable {
  /// `none`, `section`, `due`, `priority`, `tag`, …
  public let group: String
  /// `manual`, `due`, `priority`, `title`, `changed`
  public let sort: String
  /// `asc`: the sorting's natural order.
  public let dir: String
  /// The sorting has a direction to choose.
  public let dirApplies: Bool
  public let groupings: [String]
  public let sortings: [String]
  /// A title's most lines, 0 for all.
  public let lines: Int
  public let lineChoices: [Int]
  /// Rows show their notes' first lines.
  public let notes: Bool
  /// What's unlike this device's defaults (`sort`, `group`, `titleLines`, …).
  public let changed: [String]
  /// How finished tasks show: `off`, `section`, `inline`.
  public let doneMode: String
  /// A board's columns, 200 to 640 wide.
  public let columnWidth: Int
  let view: JSON
  let reset: JSON?

  /// Where Today's overdue tasks go (`overdue` in the view).
  public var overdue: OverduePlace {
    if case .object(let v) = view { v["overdue"]?.string.flatMap(OverduePlace.init) ?? .default } else { .default }
  }
}

/// Where Today's overdue tasks are: above the routines, after them, or after everything else.
public enum OverduePlace: String, CaseIterable, Sendable {
  case top, `default`, bottom
}

/// An area a list can go to.
public struct MoveTarget: Hashable, Sendable, Decodable, Identifiable {
  /// The move changes who sees the list, so the user is asked first.
  public struct Ask: Hashable, Sendable, Decodable {
    /// `share`: its people get the list; `unshare`: it leaves the shared `area`.
    public let kind: String
    public let area: String?
  }
  public let id: String
  public let name: String
  /// It's there now.
  public let here: Bool?
  public let ask: Ask?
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
    /// Its tasks show its colour in views that mix lists.
    public let marked: Bool?
    /// Where it may be dragged; nil: its owner is the user, so into any area.
    public let reach: Reach?
    /// The areas a drop into asks first.
    public let asks: [DropAsk]?
    /// Its sections, in order.
    public let sections: [TaskCard.Section]?

    /// `others`: someone else's, into any area; `stays`: only within its own.
    public enum Reach: String, Sendable, Decodable { case own, others, stays }
    public struct DropAsk: Hashable, Sendable, Decodable {
      /// Nil: no area.
      public let area: String?
      public let ask: MoveTarget.Ask
    }

    public init(id: String, name: String, icon: ListIcon, color: String?) {
      marked = nil
      reach = nil
      asks = nil
      sections = nil
      self.id = id
      self.name = name
      count = Count(late: 0, today: 0)
      self.icon = icon
      self.color = color
    }

    /// A list search found: it can be one Browse doesn't show (archived).
    public init(_ found: SearchResults.ListHit) {
      self.init(id: found.id, name: found.name, icon: found.icon, color: found.color)
    }
  }
  public struct Smart: Hashable, Sendable, Decodable, Identifiable {
    public let view: String
    public let count: Count
    public var id: String { view }
  }
  public struct Movable: Hashable, Sendable, Decodable {
    public let at: Int
    public let last: Bool
  }
  public struct Area: Hashable, Sendable, Decodable {
    public let id: String?
    public let name: String?
    public let shared: Bool
    public let icon: ListIcon?
    public let color: String?
    /// A list heading others, from before there were areas: it's drawn and worded as a list.
    public let legacy: Bool
    /// The names of the lists inside, theirs and so on: they go along with it, or stay.
    public let inside: [String]?
    /// Theirs to archive or delete.
    public let mine: Bool?
    /// Where it is among the areas the user can move; none: they can't.
    public let movable: Movable?
    public let lists: [Place]

    /// Its page: the core shows an area as it does a list.
    public var place: Place? {
      id.map { Place(id: $0, name: name ?? "", icon: icon ?? .usual, color: color) }
    }
  }
  public struct Filter: Hashable, Sendable, Decodable, Identifiable {
    public let id: String
    public let name: String
    public let icon: ListIcon
  }
  public struct Template: Hashable, Sendable, Decodable, Identifiable {
    public let id: String
    public let name: String
    /// As stored; nil: the usual one.
    public let icon: String?
    public let color: String?
  }
  public let inbox: Place?
  public let smart: [Smart]
  public let filters: [Filter]
  public let areas: [Area]
  /// Whether the areas' names are shown.
  public let headings: Bool
  /// The colour a new list gets.
  public let freshColor: String
  /// What a new list can be made from.
  public let templates: [Template]?
  /// The account's own face; none in local mode.
  public let me: Avatar?
  /// What the account is called: its profile's name, else its address's; none in local mode.
  public let meName: String?

  /// The account's name as Browse has it; until it's here, its address without the server.
  public static func accountName(_ shown: Browse?, email: String?) -> String? {
    shown?.meName ?? email?.split(separator: "@").first.map(String.init)
  }
}

/// What search shows (screens/search.rs).
public struct SearchResults: Hashable, Sendable, Decodable {
  /// Where words are in a text, in UTF-16 units.
  public struct Span: Hashable, Sendable, Decodable {
    public let start: Int
    public let end: Int
  }
  public struct Ago: Hashable, Sendable, Decodable {
    public enum Unit: String, Sendable, Decodable { case day, hour, minute }
    public let count: Int
    public let unit: Unit
  }
  /// Where a word was found besides the title.
  public struct Source: Hashable, Sendable, Decodable {
    public enum Kind: String, Sendable, Decodable { case body, checklist, comment, file, tag }
    public let kind: Kind
    /// A checklist's line is ticked.
    public let done: Bool?
    /// A comment's author, or a file's name.
    public let name: String?
    public let you: Bool?
    /// When the comment was written; none: just now.
    public let ago: Ago?
  }
  public struct Context: Hashable, Sendable, Decodable {
    public let source: Source
    public let text: String
    public let ranges: [Span]
  }
  public struct TaskHit: Hashable, Sendable, Decodable, Identifiable {
    public let row: TaskRow
    /// The words in its title.
    public let title: [Span]
    public let context: Context?
    /// How many more times they appear.
    public let more: Int
    public var id: String { row.id }
  }
  public struct ListHit: Hashable, Sendable, Decodable, Identifiable {
    public let id: String
    public let name: String
    /// The section that matched, when the list's name didn't.
    public let section: String?
    public let icon: ListIcon
    public let color: String?
    public let inbox: Bool
  }
  public struct EventHit: Hashable, Sendable, Decodable, Identifiable {
    /// As `EventRow.key`.
    public let key: String
    public let title: String
    public let color: String
    public let date: String
    /// From today.
    public let days: Int
    public let thisYear: Bool
    /// In minutes from midnight; nil: it's over the whole day.
    public let start: Int?
    public var id: String { key }
  }
  public enum FilterKind: String, Sendable, Codable, CaseIterable {
    case tag, list, person, status

    /// What it's typed as.
    public var prefix: String {
      switch self {
      case .tag: "#"
      case .list: "in:"
      case .person: "@"
      case .status: "is:"
      }
    }
  }
  /// A filter on or offered. Written without its mark, which may be another by the time it's read.
  public struct Filter: Hashable, Sendable, Codable, Identifiable {
    public let kind: FilterKind
    /// What it is in a query.
    public let token: String
    public let name: String
    public let you: Bool
    public let mark: ListMark?
    public var id: String { token }

    /// A tag as a filter.
    public init(tag: String) {
      kind = .tag
      token = "#" + tag
      name = tag
      you = false
      mark = nil
    }

    /// Without its list's icon and colour.
    var unmarked: Filter { Filter(self) }
    private init(_ marked: Filter) {
      (kind, token, name, you) = (marked.kind, marked.token, marked.name, marked.you)
      mark = nil
    }

    private enum CodingKeys: String, CodingKey { case kind, token, name, you, mark }

    public func encode(to encoder: any Encoder) throws {
      var all = encoder.container(keyedBy: CodingKeys.self)
      try all.encode(kind, forKey: .kind)
      try all.encode(token, forKey: .token)
      try all.encode(name, forKey: .name)
      try all.encode(you, forKey: .you)
    }
  }
  public let query: String
  public let tasks: [TaskHit]
  public let lists: [ListHit]
  public let tags: [String]
  /// Those of the calendars shown.
  public let events: [EventHit]
  /// Nothing typed: `tasks` are the recent ones.
  public let recent: Bool
  /// The kind being typed at the end, and what can follow it.
  public let typing: FilterKind?
  public let options: [Filter]
  /// The colours of the tags it names as stored, by tag.
  public let tagColors: [String: String]?

  /// A filter other than a tag is being typed: only what can follow it shows.
  public var picking: Bool { typing != nil && typing != .tag }

  /// The query for the filters on and the words: a space after each filter, so the core doesn't
  /// take it for one being typed.
  public static func query(_ filters: [Filter], _ words: String) -> String {
    filters.map { $0.token + " " }.joined() + words
  }
  /// The words without the one being typed at the end.
  public static func withoutTyped(_ words: String) -> String {
    let rest = words.split(separator: " ", omittingEmptySubsequences: false).dropLast()
      .joined(separator: " ").trimmingCharacters(in: .whitespaces)
    return rest.isEmpty ? "" : rest + " "
  }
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

/// What Browse says on its two tiles, Routines and Calendar (screens/tiles.rs).
public struct Tiles: Hashable, Sendable, Decodable {
  /// Today's next event that hasn't started.
  public struct Next: Hashable, Sendable, Decodable {
    /// Empty without one.
    public let title: String
    /// Minutes from midnight.
    public let start: Int
    public var time: String { String(format: "%02d:%02d", start / 60, start % 60) }
  }
  /// How many the user takes part in, how many today asks for and how many of those are done.
  public let routines: Int
  public let due: Int
  public let done: Int
  public let calendars: Bool
  public let next: Next?
  /// When `next` starts or the day ends (ms): asked for again then.
  public let nextChangeAt: Double?
}

/// The tag sheet: the tags there are and what a tap on each does.
public struct TagPicker: Hashable, Sendable, Decodable {
  public struct Row: Hashable, Sendable, Decodable, Identifiable {
    public let tag: String
    public let color: String
    public let on: Bool
    /// A tap adds it, or takes it off; nil: the task has no room for more.
    public let add: Bool?
    /// How many of a selection's tasks have it, `2/5`; nil: all or none.
    public let trail: String?
    public var id: String { tag }
  }
  /// Those on when the sheet opened: asked for again, they stay on top.
  public let first: [String]
  public let rows: [Row]
  /// What's typed, as a tag.
  public let typed: String
  /// It's no tag yet.
  public let canCreate: Bool
}

/// How far each list is, in percent by its id.
public struct ListProgress: Hashable, Sendable, Decodable {
  public let lists: [String: Int]
}

/// The synced settings this app has a page for.
public struct Settings: Hashable, Sendable, Decodable {
  public struct Prefs: Hashable, Sendable, Decodable {
    /// Counts beside the lists.
    public let showCounts: Bool
    /// How far each list is, beside it.
    public let showProgress: Bool
    /// The page's colour in light and in dark, by name.
    public let lightBackground: String
    public let darkBackground: String
    /// What swiping a task does, of `Settings.swipeOptions`.
    public let swipeRight: String
    public let swipeLeft: String
    /// When a day can be planned, Sunday first; nil: not on that day.
    public let planHours: [PlanDay?]
    /// Now and then a tip shows.
    public let tips: Bool
    /// The tips known on any of the user's devices, each with when.
    let tipsSeen: [String: JSON]?
    /// The plus was dragged into a list on one of them.
    public var knowsPlusDrag: Bool { tipsSeen?["add-drag"]?.string?.isEmpty == false }
    /// After a crash, ask whether to send its report, or send it without asking.
    public let askReports: Bool
    public let alwaysReports: Bool
    /// What's told of others' changes in shared lists.
    public let notifyAssigned: Bool
    public let notifyComments: Bool
    public let notifyCompleted: Bool
    public let notifyAll: Bool
    /// A card says what the user changed on another device.
    public let notifyOwnDevices: Bool
  }
  /// `08:00` to `21:00`; `24:00` is the day's end.
  public struct PlanDay: Hashable, Sendable, Decodable {
    public let from: String
    public let to: String
    public init(from: String, to: String) {
      self.from = from
      self.to = to
    }
  }
  /// When the overdue digest comes: `daily`, `weekdays` or `off`, and its time.
  public struct Nudge: Hashable, Sendable, Decodable {
    public let days: String
    public let time: String?
  }
  public struct Notify: Hashable, Sendable, Decodable {
    /// In minutes from the task's time; nil: none.
    public let reminders: [Int?]
    public let reminder: Int?
    public let nudges: [Nudge]
    public let nudge: Nudge
    /// The times the streak's reminder can have; nil: none.
    public let streaks: [String?]
    public let streak: String?
  }
  public struct ReminderWords: Hashable, Sendable, Decodable {
    /// Of each of `Notify.reminders`.
    public let choices: [ReminderWord?]
    public let picked: ReminderWord?
  }
  public struct Tag: Hashable, Sendable, Decodable, Identifiable {
    public let tag: String
    /// The open tasks that have it.
    public let open: Double
    public let color: String
    /// The colour was chosen, else it's the tag's own.
    public let picked: Bool
    public var id: String { tag }
  }
  /// One of the pages Settings lists, and the group it's in.
  public struct Page: Hashable, Sendable, Decodable, Identifiable {
    public let id: String
    public let group: String?
  }
  /// The user's own, as they set it. Empty: not set.
  public struct Own: Hashable, Sendable, Decodable {
    public let name: String
    public let initials: String
    public let color: String
    /// As others see it.
    public let avatar: Avatar
  }
  /// What swiping a row does; `none`: nothing on one like that.
  public struct Swipes: Hashable, Sendable, Decodable {
    public let right: String
    public let left: String
  }
  public let prefs: Prefs
  /// What a swipe can do, in the order offered.
  public let swipeOptions: [String]
  /// What a task's details can have as buttons, and those chosen; both in the row's order.
  public let detailOptions: [String]
  public let detailShown: [String]
  /// On a `task` and on a `note`.
  public let swipes: [String: Swipes]
  /// `auto`, `12` or `24`.
  public let timeFormat: String
  /// `auto`, `dmy`, `mdy` or `ymd`.
  public let dateFormat: String
  /// `auto`, `mon` or `sun`.
  public let weekStart: String
  public let notify: Notify
  public let reminderWords: ReminderWords
  public let tags: [Tag]
  /// In the order they're listed.
  public let sections: [Page]
  /// Nil until it was read.
  public let profile: Own?
  /// The picture uploaded, kept while the letters show.
  public let ownAvatar: String?
  /// The colours the letters can be on.
  public let profileColors: [String]
}
