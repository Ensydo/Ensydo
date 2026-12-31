import Foundation

/// Above or below a task: where one added by dragging the plus goes (the core's `Beside`).
public struct Beside: Hashable, Sendable {
  let id: String
  let before: Bool

  var json: JSON { ["id": .string(id), "before": .bool(before)] }

  /// Before `rows[to]`, or after the last. Nil: there's none.
  static func at(_ to: Int, of rows: [String]) -> Beside? {
    if rows.indices.contains(to) { return Beside(id: rows[to], before: true) }
    return rows.last.map { Beside(id: $0, before: false) }
  }
}

/// A place in a list: in a section or in none, beside a task or at the end (the core's `Place`).
public struct AddPlace: Hashable, Sendable {
  var section: String?
  var beside: Beside?
  var pinned = false

  var json: JSON {
    var all: [String: JSON] = ["section": section.map(JSON.string) ?? .null]
    if let beside { all["beside"] = beside.json }
    if pinned { all["pinned"] = true }
    return .object(all)
  }
}

/// A group of a page: what a task added in it gets from it, a day, a priority, a tag, is the
/// core's to say (its `AddGroup`).
public struct AddGroup: Hashable, Sendable {
  let kind: String
  var date: String?
  var id: String?
  var priority: Int?
  var tag: String?

  public static let pinned = AddGroup(kind: "pinned")
  public static let overdue = AddGroup(kind: "overdue")
  public static let evening = AddGroup(kind: "evening")
  /// Its tasks have nothing in common.
  static let all = AddGroup(kind: "all")
  static func list(_ id: String) -> AddGroup { AddGroup(kind: "list", id: id) }

  private init(kind: String, date: String? = nil, id: String? = nil) {
    self.kind = kind
    self.date = date
    self.id = id
  }

  public init(_ key: ListScreen.Key) {
    kind = key.kind
    date = key.date
    id = key.id
    priority = key.priority ?? (key.kind == "priority" ? 0 : nil)
    tag = key.tag
  }

  public init(_ group: Upcoming.Group) {
    switch group.kind {
    case .overdue: self = .overdue
    case .day: self.init(kind: "day", date: group.date)
    case .later: self.init(kind: "later")
    case .none: self.init(kind: "noDate")
    }
  }

  var json: JSON {
    var all: [String: JSON] = ["kind": .string(kind)]
    if let date { all["date"] = .string(date) }
    if let id { all["id"] = .string(id) }
    if let priority { all["priority"] = .int(Int64(priority)) }
    if let tag { all["tag"] = .string(tag) }
    return .object(all)
  }
}

extension AddedFrom: Identifiable {
  public var id: Self { self }

  /// What's dragged when the plus is: it stands beside the ids of tasks, and is none.
  public static let plus = "+"

  /// The list whose page or board it is.
  public var list: String? {
    switch self {
    case .list(let id), .section(_, let id), .place(_, let id): id
    case .group(_, _, let page): page.list
    default: nil
    }
  }

  // @feature:tasks.add-drag-plus
  /// The plus let go in a group of this page, before `rows[to]` or after the last.
  public func dropped(before to: Int, of rows: [String], in group: AddGroup) -> AddedFrom {
    .group(group, beside: .at(to, of: rows), of: self)
  }

  /// Where the next one goes once `added` is there: below it, or they'd end up the wrong way round.
  /// Above a task they do that by themselves.
  // @feature:tasks.add-again
  public func next(after added: String) -> AddedFrom {
    let below = Beside(id: added, before: false)
    switch self {
    case .group(let group, let beside?, let page) where !beside.before:
      return .group(group, beside: below, of: page)
    case .place(var place, let list) where place.beside?.before == false:
      place.beside = below
      return .place(place, list: list)
    default: return self
    }
  }

  // @feature:keys.new-task
  /// A new task right below `task`, which is in one of these groups of this page. Nil: it's in none,
  /// or in one without a place for new tasks.
  func below(_ task: String, in groups: [(AddGroup?, [TaskRow])]) -> AddedFrom? {
    for (group, rows) in groups {
      guard let at = rows.firstIndex(where: { $0.id == task }) else { continue }
      return group.map { dropped(before: at + 1, of: rows.map(\.id), in: $0) }
    }
    return nil
  }
}

// @feature:keys.new-task
/// A page that can say where a new task goes for it to be right below one of its own.
extension ListScreen {
  public func adding(below task: String, folded: Set<String>) -> AddedFrom? {
    let lines = lines(folded: folded)
    guard let at = lines.firstIndex(where: { $0.row?.id == task }) else { return nil }
    return adding(before: at + 1, of: lines)
  }
}

extension Today {
  public func adding(below task: String) -> AddedFrom? {
    AddedFrom.today.below(
      task,
      in: [(.pinned, pinned), (.overdue, overdue)] + groups.map { (AddGroup($0.key), $0.rows) }
        + [(.evening, evening)])
  }
}

extension Upcoming {
  public func adding(below task: String) -> AddedFrom? {
    AddedFrom.upcoming.below(
      task,
      in: [(.pinned, pinned)] + groups.map { (AddGroup($0), $0.rows) }
        + parts.map { (AddGroup($0.key), $0.rows) })
  }
}

extension Gathered {
  public func adding(below task: String, of page: AddedFrom) -> AddedFrom? {
    page.below(
      task, in: groups.map { ($0.key.kind == "earlier" ? nil : AddGroup($0.key), $0.rows) })
  }
}

extension ListScreen {
  /// The plus let go before line `to` of `lines` (`lines.count`: at the end). Over the finished
  /// tasks, it's as if it were tapped.
  public func adding(before to: Int, of lines: [Line]) -> AddedFrom {
    let page: AddedFrom = area == true ? .area : .list(id)
    let to = min(max(to, 0), lines.count)
    // Between two parts it's the end of the one above; above every heading, the first.
    guard let line = lines.indices.contains(to) && lines[to].row != nil
      ? lines[to] : to > 0 ? lines[to - 1] : lines.first
    else { return page }
    let part = line.part
    let head = parts.first { $0.key == part }?.head
    if head?.kind == "completed" || head?.key?.kind == "earlier" { return page }

    // Never between a task and its subtasks: before the next task.
    var at = to
    while at < lines.count, lines[at].part == part, let row = lines[at].row, row.depth > 0,
      row.plus != true
    { at += 1 }
    let own = lines.enumerated().filter { $1.part == part && $1.row.map(tops) == true }
    let beside = Beside.at(
      own.firstIndex { $0.offset >= at } ?? own.count, of: own.compactMap { $0.element.row?.id })

    guard options.group == "section", area != true else {
      if head?.kind == "sublist", let list = head?.id {
        return .group(.list(list), beside: beside, of: page)
      }
      let group = head?.kind == "pinned" ? .pinned : head?.key.map(AddGroup.init) ?? .all
      return .group(group, beside: beside, of: page)
    }
    if part == "pinned" { return .place(AddPlace(pinned: true), list: id) }
    // Sorted, its place among the others isn't the finger's to say.
    return .place(
      AddPlace(section: head?.id, beside: options.sort == "manual" ? beside : nil), list: id)
  }

  /// A task of its own, not one shown under another.
  private func tops(_ row: Row) -> Bool { row.depth == 0 || row.plus == true }
}

extension Board {
  /// The plus let go in a column, above a card or below them all.
  public func adding(in column: Column, before next: String? = nil) -> AddedFrom {
    let cards = column.cards.map(\.id)
    let beside = Beside.at(next.flatMap(cards.firstIndex) ?? cards.count, of: cards)
    if let group = column.key.group { return .group(.init(group), beside: beside, of: .list(id)) }
    return .place(
      AddPlace(section: column.key.id, beside: options.sort == "manual" ? beside : nil), list: id)
  }

  // @feature:keys.new-task
  public func adding(below task: String) -> AddedFrom? {
    for column in columns {
      guard let at = column.cards.firstIndex(where: { $0.id == task }) else { continue }
      return adding(in: column, before: column.cards.dropFirst(at + 1).first?.id)
    }
    return nil
  }
}

extension SmartBoard {
  /// The plus let go in a column of `page`, above a card or below them all.
  public func adding(
    in column: Column, before next: String? = nil, of page: AddedFrom
  ) -> AddedFrom {
    let cards = column.cards.map(\.id)
    return page.dropped(
      before: next.flatMap(cards.firstIndex) ?? cards.count, of: cards,
      in: column.group.map(AddGroup.init) ?? .evening)
  }

  // @feature:keys.new-task
  public func adding(below task: String, of page: AddedFrom) -> AddedFrom? {
    for column in columns {
      guard let at = column.cards.firstIndex(where: { $0.id == task }) else { continue }
      return adding(in: column, before: column.cards.dropFirst(at + 1).first?.id, of: page)
    }
    return nil
  }
}
