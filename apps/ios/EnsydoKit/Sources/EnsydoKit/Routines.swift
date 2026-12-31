import Foundation

// Routines as Swift reads them (crates/ensydo-core/src/screens: routines.rs, routines_page.rs,
// routine_day.rs, routine_month.rs) and what a tap on one sends (features/routine.rs). What counts
// as done, a streak or a turn is the core's.

/// `build` (Do), `avoid` or `chore`.
public enum RoutineKind: String, Hashable, Sendable, Codable, CaseIterable {
  case build, avoid, chore
}

extension ListIcon {
  /// A routine's, stored as `lucide:…` or `emoji:…`; the target without one.
  public init(stored: String?) {
    if let emoji = stored?.dropping("emoji:") {
      self = .emoji(emoji)
    } else {
      self = .lucide(stored?.dropping("lucide:") ?? "target")
    }
  }
}

extension String {
  fileprivate func dropping(_ prefix: String) -> String? {
    hasPrefix(prefix) ? String(dropFirst(prefix.count)) : nil
  }
}

/// How far it is, as numbers: "2/3" or "12 / 20 pages".
public enum RoutineProgress: Hashable, Sendable, Decodable {
  case times(Double, of: Double)
  case amount(Double, of: Double, unit: String)

  private enum Keys: String, CodingKey { case type, done, amount, need, unit }
  public init(from decoder: any Decoder) throws {
    let c = try decoder.container(keyedBy: Keys.self)
    let need = try c.decode(Double.self, forKey: .need)
    if try c.decode(String.self, forKey: .type) == "times" {
      self = .times(try c.decode(Double.self, forKey: .done), of: need)
    } else {
      self = .amount(
        try c.decode(Double.self, forKey: .amount), of: need,
        unit: try c.decode(String.self, forKey: .unit))
    }
  }
}

/// A routine on Today.
public struct RoutineRow: Hashable, Sendable, Decodable, Identifiable {
  public let id: String
  public let name: String
  public let icon: String?
  public let color: String?
  public let kind: RoutineKind
  public let done: Bool
  public let skipped: Bool
  /// How much of today is done, 0 to 1.
  public let fraction: Double
  public let progress: RoutineProgress?
  /// Its next tap adds one more.
  public let more: Bool?
  public let listId: String?
  public let listName: String?
  /// False: the user only sees it.
  public let takesPart: Bool
  /// They could join.
  public let join: Bool
}

/// A day of a routine's. `state`: `done`, `partial`, `missed`, `open`, `overdue`, `off` (not due), `skipped`,
/// `kept`, `slip`, `over`, `none` (before the start, or ahead).
public struct RoutineDayMark: Hashable, Sendable, Decodable, Identifiable {
  public let date: String
  public let state: String
  /// A part-done day's pie, in degrees from the top.
  public let pie: Int?
  public let ahead: Bool?
  public var id: String { date }
}

/// How often, for the app to word.
public struct RoutineOften: Hashable, Sendable, Decodable {
  public let say: String
  public let count: Double?
  /// Weekdays (0 is Sunday), in the week's order.
  public let days: [Int]?
  public let per: String?
  public let amount: Double?
  public let unit: String?
  public let n: Double?
  public let afterDone: Bool?
  public let onSchedule: Bool?
}

public struct RoutineCard: Hashable, Sendable, Decodable, Identifiable {
  public struct Stats: Hashable, Sendable, Decodable {
    public struct OnTime: Hashable, Sendable, Decodable {
      public let count: Double
      public let of: Double
    }
    public let streak: Double?
    public let best: Double?
    /// What streaks count: `day`, `week`, `month`, `time`.
    public let unit: String?
    public let total: Double
    public let onTime: OnTime?
    /// Of the last 30 days (or 12 weeks), 0 to 1.
    public let rate: Double?
  }
  /// Who did a chore last.
  public struct Last: Hashable, Sendable, Decodable {
    public let you: Bool
    /// Nil for the user, and while it's not known.
    public let name: String?
    /// How many days ago.
    public let days: Int
  }
  public struct Label: Hashable, Sendable, Decodable {
    public let name: String
  }
  public let id: String
  public let name: String
  public let icon: String?
  public let color: String?
  public let kind: RoutineKind
  public let listId: String?
  /// Someone else's: seen, not checked off.
  public let watching: Bool
  public let takesPart: Bool
  public let done: Bool
  public let fraction: Double
  public let progress: RoutineProgress?
  public let more: Bool?
  public let stats: Stats
  /// A chore's: days until it's due, below 0 overdue.
  public let dueIn: Int?
  public let last: Last?
  /// It's the user's turn, or that of someone whose name is known.
  public let yourTurn: Bool?
  public let turnName: String?
  /// The list or category it's in, where the page's headings don't say it.
  public let label: Label?
  /// The last days, oldest first; nil where the page doesn't show them.
  public let recent: [RoutineDayMark]?
  /// Those of its card: the 7 days to today, the whole month, whole weeks of a year.
  public let week: [RoutineDayMark]?
  public let month: [RoutineDayMark]?
  public let year: [RoutineDayMark]?
  public let often: RoutineOften
  /// The keys of the groups that it can be put in; nil: none.
  let drops: [String]?
}

public struct RoutinesPage: Hashable, Sendable, Decodable {
  /// A card each with its week, month or year; a table of their last days; a line each.
  public enum Look: String, Hashable, Sendable, Codable, CaseIterable {
    case week, month, year, table, compact

    /// Cards, not a line each.
    public var isCards: Bool { self != .table && self != .compact }
  }
  /// Over a card's month.
  public struct Month: Hashable, Sendable, Decodable {
    /// 0 is Sunday, in the week's order.
    public let weekdays: [Int]
    /// The empty days before the 1st.
    public let pad: Int
  }
  public struct Group: Hashable, Sendable, Decodable, Identifiable {
    public struct Kind: Hashable, Sendable, Decodable {
      /// `none`, `category`, `shared`, `mine`, `list` or `people`.
      public let type: String
      /// A category's or a list's.
      public let id: String?
      public let name: String?
      public let icon: String?
      public let color: String?
      /// A category that has another one above it, or below it.
      public let up: Bool?
      public let down: Bool?
    }
    public let key: String
    public let kind: Kind
    public let routines: [RoutineCard]
    public var id: String { key }
  }
  public struct Day: Hashable, Sendable, Decodable, Identifiable {
    public let date: String
    /// 0 is Sunday.
    public let weekday: Int
    public let day: Int
    public let today: Bool
    public var id: String { date }
  }
  public struct Archived: Hashable, Sendable, Decodable, Identifiable {
    public let id: String
    public let name: String
    public let icon: String?
    public let color: String?
  }
  public let groups: [Group]
  /// The groups have headings.
  public let headed: Bool
  public let archived: [Archived]
  /// There are routines, shown or not.
  public let any: Bool
  /// There are, and none of them shows.
  public let allHidden: Bool
  /// How many show, of how many.
  public let shownCount: Int
  public let totalCount: Int
  public let layers: RoutineLayers
  public let today: String
  public let view: Look
  /// The table's days, or a week's; today the last.
  public let days: [Day]
  public let month: Month?
}

// @feature:habits.categories
extension RoutinesPage {
  /// Where a routine can be put, by its group's key: in a category, or out of its own.
  public struct Filing: Hashable, Sendable, Identifiable {
    public let key: String
    /// Nil: in none.
    public let category: String?
    /// The category's name; nil: "No category", or among those shared with the user.
    public let name: String?
    public let shared: Bool
    public var id: String { key }
  }

  /// Where `routine` can go, in the page's order.
  public func filings(of routine: RoutineCard) -> [Filing] {
    guard let drops = routine.drops else { return [] }
    return groups.filter { drops.contains($0.key) }.map {
      let category = $0.kind.type == "category"
      return Filing(
        key: $0.key, category: category ? $0.kind.id : nil,
        name: category ? $0.kind.name ?? "" : nil, shared: $0.kind.type == "shared")
    }
  }

  /// The first category's key while `routine` can go out of its own and no routine without one
  /// shows where that is: it's above that category then.
  public func noneAbove(for routine: RoutineCard) -> String? {
    guard routine.drops?.contains("") == true,
      !groups.contains(where: { $0.key.isEmpty && !$0.routines.isEmpty })
    else { return nil }
    return groups.first { $0.kind.type == "category" }?.key
  }
}

// @feature:habits.categories
extension RoutinesPage {
  /// The page as one run of headings and routines, a row each, so one can be dragged from group to
  /// group.
  public struct Line: Hashable, Sendable, Identifiable {
    /// Its group's key.
    public let part: String
    public let kind: Group.Kind
    /// Nil: the group's heading.
    public let card: RoutineCard?
    /// How many its group has.
    public let count: Int
    public var id: String { card.map { "\(part)/\($0.id)" } ?? "head:\(part)" }

    /// What comes after the last routine, so one can be let go below it. Not one of `lines`.
    public static let end = Line(
      part: "end",
      kind: .init(type: "end", id: nil, name: nil, icon: nil, color: nil, up: nil, down: nil),
      card: nil, count: 0)
  }

  /// A category has its heading always, the others with something in them.
  public var lines: [Line] {
    groups.flatMap { group in
      let count = group.routines.count
      let heads = headed && (group.kind.type == "category" || count > 0)
      return (heads ? [Line(part: group.key, kind: group.kind, card: nil, count: count)] : [])
        + group.routines.map { Line(part: group.key, kind: group.kind, card: $0, count: count) }
    }
  }

  /// Row `from` of what the page shows (its lines and `.end`) let go before row `to`: where the
  /// routine goes, and what the page shows until the core has it. Nil: nowhere. The page's rows are
  /// then as they were let go, since a List has them so already and takes one back only when told of
  /// a change.
  public func letGo(_ from: Int, before to: Int, of shown: [Line]) -> ((RoutineCard, Filing)?, [Line]) {
    guard shown.indices.contains(from), (0...shown.count).contains(to) else { return (nil, shown) }
    func line(_ row: Int) -> Int { shown[..<row].count { $0 != .end } }
    let lines = shown.filter { $0 != .end }
    if shown[from] != .end, let (card, way, page) = filing(line(from), before: line(to), of: lines) {
      return ((card, way), page + [.end])
    }
    var stays = shown
    let row = stays.remove(at: from)
    stays.insert(row, at: to > from ? to - 1 : to)
    return (nil, stays)
  }

  /// Line `from` let go before line `to` of `lines` (`lines.count`: at the end): where the routine
  /// goes, and the page as it is then until the core has it. Nil: it stays where it is.
  public func filing(_ from: Int, before to: Int, of lines: [Line]) -> (RoutineCard, Filing, [Line])? {
    guard lines.indices.contains(from), (0...lines.count).contains(to), let card = lines[from].card
    else { return nil }
    let ways = filings(of: card)
    // Between two groups it's the end of the one above; above every heading, the first. Out of its
    // category is also right above the first one, where nothing without a category shows the place.
    let above = to > 0 ? lines[to - 1].part : lines[0].kind.type == "category" ? nil : lines[0].part
    var way = ways.first { $0.key == above }
    if way == nil, to < lines.count, lines[to].card == nil,
      lines[to].part == groups.first(where: { $0.kind.type == "category" })?.key
    {
      way = ways.first { $0.category == nil }
    }
    guard let way, let group = groups.first(where: { $0.key == way.key }) else { return nil }
    // It comes last there.
    let at = lines.lastIndex { $0.part == way.key }.map { $0 + 1 } ?? to
    var page = lines
    page.remove(at: from)
    page.insert(
      Line(part: way.key, kind: group.kind, card: card, count: group.routines.count + 1),
      at: at > from ? at - 1 : at)
    return (card, way, page)
  }

  /// Where a new routine goes that was let go before line `to` of `lines`. Nil: as if + were tapped,
  /// also among those shared with others, since a new one is shared with nobody yet.
  public func adding(before to: Int, of lines: [Line]) -> RoutineSpot? {
    let to = min(max(to, 0), lines.count)
    guard let line = to < lines.count && lines[to].card != nil
      ? lines[to] : to > 0 ? lines[to - 1] : lines.first(where: { $0.kind.type != "category" }),
      !["shared", "people"].contains(line.kind.type)
    else { return nil }
    let own = lines.indices.filter { lines[$0].part == line.part && lines[$0].card != nil }
    let category = ["none": "", "category": line.kind.id ?? ""][line.kind.type]
    if own.isEmpty { return category.map { .into(category: $0) } }
    return RoutineSpot(
      before: own.firstIndex { $0 >= to } ?? own.count, of: own.compactMap { lines[$0].card?.id },
      category: category)
  }
}

public struct RoutineDetails: Hashable, Sendable, Decodable {
  public struct Month: Hashable, Sendable, Decodable {
    public let done: Int
    public let due: Int
    public let slips: Double
  }
  public let card: RoutineCard
  public let description: String
  public let archived: Bool
  /// This week's or month's, for a goal per period.
  public let period: RoutineProgress?
  public let month: Month
  public let todayAmount: Double
  public let todayNeed: Double
  public let skipped: Bool
  public let canSkip: Bool
  /// There's a minus, and it can be tapped.
  public let less: Bool
  public let lessOn: Bool
  /// There's an Add.
  public let add: Bool
  /// Whole weeks, oldest first.
  public let year: [RoutineDayMark]
  /// `day`, `week` or `month`: what `period` counts.
  public let per: String?
  public let owner: String?
  /// Someone else's that the user does too. One they only watch can always be left.
  public let canLeave: Bool
  /// The user's own category it's in.
  public let category: String?
  /// Those it can be put in.
  public let fileIn: [Category]?
  /// Without a category it's under "Shared with me".
  public let shared: Bool?
  /// The others who see it, agents aside.
  public let sharedWith: [RoutinePerson]?
  /// Who did what, in a list.
  public let people: RoutinePeople?

  public struct Category: Hashable, Sendable, Decodable, Identifiable {
    public let id: String
    public let name: String
  }
}

/// What the user does with their categories (the core's `CategoryAct`).
public enum RoutineCategory: Hashable, Sendable {
  case add(String)
  case rename(String, to: String)
  case move(String, up: Bool)
  /// Its routines stay.
  case delete(String)

  var json: JSON {
    switch self {
    case .add(let name): ["act": "add", "name": .string(name)]
    case .rename(let id, let name):
      ["act": "rename", "id": .string(id), "name": .string(name)]
    case .move(let id, let up): ["act": "move", "id": .string(id), "up": .bool(up)]
    case .delete(let id): ["act": "deleted", "id": .string(id), "deleted": true]
    }
  }
}

public struct RoutinePerson: Hashable, Sendable, Decodable, Identifiable {
  public let id: String
  public let name: String
  public let you: Bool
  public let avatar: Avatar
}

/// Who did what of a routine in a list (crates/ensydo-core/src/screens/routine_people.rs).
public struct RoutinePeople: Hashable, Sendable, Decodable {
  public struct Count: Hashable, Sendable, Decodable, Identifiable {
    public let person: RoutinePerson
    public let count: Double
    public var id: String { person.id }
  }
  public struct Day: Hashable, Sendable, Decodable, Identifiable {
    public let date: String
    /// From today: 0, -1…
    public let days: Int
    public let count: Double
    /// How many are drawn; the first `count` are done.
    public let marks: Int
    public let people: [Count]
    public var id: String { date }
  }
  public struct Week: Hashable, Sendable, Decodable, Identifiable {
    public let person: RoutinePerson
    public let streak: Double
    public let week: [RoutineDayMark]
    public var id: String { person.id }
  }
  /// The list's name; nil for one made for the routine.
  public let list: String?
  /// Nil for a chore.
  public let mode: RoutineEditor.Page.Mode?
  /// One track of everyone's: `days` and `byPerson`; else `joined` and `notIn`.
  public let together: Bool
  /// Today first.
  public let days: [Day]
  public let byPerson: [Count]
  public let joined: [Week]
  public let notIn: [RoutinePerson]
  public let canLeave: Bool
}

/// A day of a routine's, as its sheets ask about it.
public struct RoutineDay: Hashable, Sendable, Decodable {
  public struct Who: Hashable, Sendable, Decodable {
    public let turn: RoutinePerson
    public let next: RoutinePerson?
  }
  public let id: String
  public let name: String
  public let date: String
  /// Days from today: 0 today, -1 yesterday.
  public let days: Int
  public let thisYear: Bool
  public let kind: RoutineKind
  public let unit: String
  public let amount: Double
  public let need: Double
  public let step: Double
  /// The +n buttons.
  public let steps: [Double]
  /// The amount can be typed.
  public let field: Bool
  public let canSkipDay: Bool
  public let canAll: Bool
  public let max: Double
  public let less: Bool
  public let more: Bool
  /// "All N" is on: the day is below its goal.
  public let all: Bool
  public let skipped: Bool
  public let watching: Bool
  /// How long a run a slip would end.
  public let slipEnds: Double?
  /// Someone else's turn: whose, and whose comes then.
  public let who: Who?
  public let people: [RoutinePerson]
  /// Whom the check-in counts for.
  public let credited: String
}

/// Move to a list… (crates/ensydo-core/src/screens/routine_move.rs): where a routine can go, and
/// what the button does with what's picked.
public struct RoutineMove: Hashable, Sendable, Decodable {
  public struct Place: Hashable, Sendable, Decodable, Identifiable {
    public let id: String
    public let name: String
    /// Others are in it.
    public let others: Bool
    public let picked: Bool
  }
  public struct Pick: Hashable, Sendable, Decodable {
    /// Nil: only the user's own.
    public let list: String?
    public let mode: RoutineEditor.Page.Mode

    public init(list: String?, mode: RoutineEditor.Page.Mode) {
      self.list = list
      self.mode = mode
    }

    var json: JSON { ["list": list.map(JSON.string) ?? .null, "mode": .string(mode.rawValue)] }
  }
  public enum Action: Hashable, Sendable, Decodable {
    /// It's already there.
    case none
    /// Only whose check-ins count changes.
    case save
    case moveTo(String)
    case moveToMe

    private enum Keys: String, CodingKey { case action, name }
    public init(from decoder: any Decoder) throws {
      let c = try decoder.container(keyedBy: Keys.self)
      self =
        switch try c.decode(String.self, forKey: .action) {
        case "save": .save
        case "moveTo": .moveTo(try c.decode(String.self, forKey: .name))
        case "moveToMe": .moveToMe
        default: .none
        }
    }
  }
  public let lists: [Place]
  /// "Only me" is offered: others see it now.
  public let onlyMe: Bool
  public let onlyMePicked: Bool
  /// Whose check-ins count is asked.
  public let modeShown: Bool
  public let pick: Pick
  public let action: Action
}

public struct RoutineMonth: Hashable, Sendable, Decodable {
  public struct Day: Hashable, Sendable, Decodable, Identifiable {
    public enum Tap: String, Sendable, Decodable { case cycle, edit }
    public struct Of: Hashable, Sendable, Decodable {
      public let amount: Double
      public let need: Double
    }
    public let date: String
    public let day: Int
    public let state: String
    public let pie: Int?
    public let ahead: Bool?
    public let today: Bool?
    /// Its number stands on a full fill.
    public let onFill: Bool?
    /// Nil: no button.
    public let tap: Tap?
    /// Days from today.
    public let days: Int
    public let of: Of?
    public var id: String { date }
  }
  public enum Hint: String, Sendable, Decodable { case plain, count }
  /// `2026-12`
  public let month: String
  public let thisYear: Bool
  /// It has a name and ‹ ›.
  public let nav: Bool
  public let prev: String
  public let next: String?
  public let weekdays: [Int]
  /// Blanks before the 1st.
  public let pad: Int
  public let days: [Day]
  public let hint: Hint?
}

// MARK: What's tapped

/// A tap on a routine's day (the core's `routine::Tap`), which works out what it writes.
public enum RoutineTap: Hashable, Sendable {
  case ring, slip, tableDay, day, all, less, skip, skipDay
  /// Nil: the user.
  case who(String?), credit(String?)
  case by(Double), set(Double)

  var json: JSON {
    switch self {
    case .ring: ["tap": "ring"]
    case .slip: ["tap": "slip"]
    case .tableDay: ["tap": "tableDay"]
    case .day: ["tap": "day"]
    case .all: ["tap": "all"]
    case .less: ["tap": "less"]
    case .skip: ["tap": "skip"]
    case .skipDay: ["tap": "skipDay"]
    case .who(let member): ["tap": "who", "member": JSON(member)]
    case .credit(let member): ["tap": "credit", "member": JSON(member)]
    case .by(let by): ["tap": "by", "by": .double(by)]
    case .set(let count): ["tap": "set", "count": .double(count)]
    }
  }
}

/// What a tap asks before it's written, about a day of a routine: a sheet.
public struct RoutineAsk: Hashable, Sendable, Identifiable {
  public enum What: String, Sendable {
    /// "Log a slip"
    case slip
    /// "Sam's turn. Who did it?"
    case who
    /// How much, or skip the day.
    case add
    /// Who did it, once it's done.
    case credit
  }
  public let routine: String
  public let date: String
  public let what: What
  public var id: Self { self }

  public init(_ routine: String, _ date: String, _ what: What) {
    self.routine = routine
    self.date = date
    self.what = what
  }
}

/// How a routine's write is taken back.
public enum RoutineUndo: Hashable, Sendable {
  /// A check-in: the day as it was.
  case day(id: String, date: String, change: JSON)
  /// Archived or deleted.
  case set(id: String, JSON)
  /// A category deleted.
  case category(JSON)

  func event(now: JSON) -> JSON {
    switch self {
    case .day(let id, let date, let change):
      [
        "feature": "routine", "event": "checkin", "id": .string(id), "date": .string(date),
        "now": now, "tap": ["tap": "undo", "change": change],
      ]
    case .set(let id, let set):
      ["feature": "routine", "event": "set", "id": .string(id), "now": now, "set": set]
    case .category(let act):
      ["feature": "routine", "event": "category", "act": act, "now": now]
    }
  }
}

/// How a check-in ended: asked, or written with something to say.
enum CheckinEnd {
  case asks(RoutineAsk)
  case says(Undoable)

  init?(call: JSON) {
    guard call["call"] == "checkin", let id = call["id"]?.string, let date = call["date"]?.string,
      let outcome = call["outcome"]
    else { return nil }
    if let ask = outcome["ask"]?["ask"]?.string.flatMap(RoutineAsk.What.init) {
      self = .asks(RoutineAsk(id, date, ask))
    } else if let toast = outcome["toast"]?.present, let kind = toast["kind"]?.string,
      let change = toast["undo"]
    {
      self = .says(Undoable(routine: .day(id: id, date: date, change: change), kind: kind))
    } else {
      return nil
    }
  }
}
