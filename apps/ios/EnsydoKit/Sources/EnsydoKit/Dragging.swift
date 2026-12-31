import Foundation

/// Where a dragged task goes in its list (the core's batch `drop`, which decides its order and its
/// section): this only names the place among the rows on the page.
public struct Drop: Hashable, Sendable {
  public enum Place: Hashable, Sendable {
    case start, end
    /// Right before this task.
    case before(String)

    var json: JSON {
      switch self {
      case .start: "start"
      case .end: "end"
      case .before(let id): ["before": .string(id)]
      }
    }
  }
  public let id: String
  /// The part's key: `none`, `pinned` or `sec:<id>`; `done`: it's ticked off.
  public let part: String
  public let place: Place
}

extension ListScreen {
  /// The page as one run of headings and rows, so a row can be dragged from part to part. Neither a
  /// heading nor a row: the gap between the pinned tasks and those without a section, which have no
  /// heading; above it is the end of Pinned, below it the first place that isn't pinned.
  public struct Line: Hashable, Sendable, Identifiable {
    public let part: String
    public let head: Head?
    public let row: Row?
    /// Its part's rows: what the heading of the finished ones counts.
    public let count: Int
    /// A heading whose rows are folded away.
    public var folded = false
    public var id: String {
      row.map { "\(part)/\($0.id)" } ?? (head == nil ? "gap:\(part)" : "head:\(part)")
    }

    /// Room under the last row, so a task can be let go below it. Not one of `lines`.
    public static let end = Line(part: "end", head: nil, row: nil, count: 0)

    func moved(to part: String) -> Line { Line(part: part, head: nil, row: row, count: count) }
  }

  private static var finished: String { "done" }

  public var lines: [Line] { lines(folded: []) }

  /// `folded`: the parts (their keys) of which only the heading shows.
  public func lines(folded: Set<String>) -> [Line] {
    let sections = options.group == "section" && parts.first?.key == "pinned"
    let gap = Line(part: "none", head: nil, row: nil, count: 0)
    return parts.flatMap { part in
      // Finished tasks have a heading only while there are some.
      let heads = part.head != nil && !(part.head?.kind == "completed" && part.rows.isEmpty)
      // Without a heading there's nothing to open it with.
      let shut = heads && folded.contains(part.key)
      let head = Line(
        part: part.key, head: part.head, row: nil, count: part.rows.count, folded: shut)
      return (heads ? [head] : [])
        + (shut ? [] : part.rows).map { Line(part: part.key, head: nil, row: $0, count: part.rows.count) }
        + (sections && part.key == "pinned" ? [gap] : [])
    }
  }

  private func takes(_ part: String) -> Bool {
    options.group == "section" && (part == "none" || part == "pinned" || part.hasPrefix("sec:"))
  }

  /// Whether anything on the page can be dragged.
  public var sorts: Bool { options.group == "section" }

  /// Whether its row can be dragged: a task with its subtasks. A subtask alone can't, here.
  public func drags(_ line: Line) -> Bool {
    guard let row = line.row, row.depth == 0 else { return false }
    return takes(line.part) || (line.part == Self.finished && options.group == "section")
  }

  /// Row `from` of what the page shows (its lines and `.end`) let go before row `to`: the drop, and
  /// what the page shows until the core has it. Nil: it stays. The page's rows are then as they were
  /// let go, since a List has them so already and takes one back only when told of a change.
  public func letGo(_ from: Int, before to: Int, of shown: [Line]) -> (Drop?, [Line]) {
    guard shown.indices.contains(from), (0...shown.count).contains(to) else { return (nil, shown) }
    func line(_ row: Int) -> Int { shown[..<row].count { $0 != .end } }
    let lines = shown.filter { $0 != .end }
    if shown[from] != .end, let (drop, page) = dropping(line(from), before: line(to), of: lines) {
      return (drop, page + [.end])
    }
    var stays = shown
    let row = stays.remove(at: from)
    stays.insert(row, at: to > from ? to - 1 : to)
    return (nil, stays)
  }

  /// Line `from` let go before line `to` of `lines` (`lines.count`: at the end): the drop, and the
  /// page as it is then until the core has it. Nil: it stays where it is.
  public func dropping(_ from: Int, before to: Int, of lines: [Line]) -> (Drop, [Line])? {
    guard lines.indices.contains(from), (0...lines.count).contains(to), drags(lines[from]),
      let id = lines[from].row?.id
    else { return nil }
    let own = lines[from].part
    // It and its subtasks.
    var after = from + 1
    while after < lines.count, (lines[after].row?.depth ?? 0) > 0 { after += 1 }
    if (from...after).contains(to) { return nil }

    // Between two parts it's the end of the one above; above every heading, the top.
    let part: String
    if to < lines.count, lines[to].row != nil {
      part = lines[to].part
    } else if to > 0 {
      part = lines[to - 1].part
    } else {
      part = lines[0].part == "pinned" ? "pinned" : "none"
    }
    let open = lines[from].row?.task.done == false

    if part == Self.finished {
      // Over the finished ones it's ticked off; one of them has no place of its own there.
      guard own != Self.finished, open, lines[from].row?.task.isNote == false else { return nil }
      return (Drop(id: id, part: part, place: .start), lines)
    }
    guard takes(part), open || part != "pinned" else { return nil }
    let manual = options.sort == "manual"
    let anywhere = manual || part == "pinned"
    // Sorted by title or change there's nowhere else to go in its own part; by date or priority
    // it takes its new neighbour's.
    if part == own, !anywhere, options.sort != "due", options.sort != "priority" { return nil }

    // Never between a task and its subtasks: before the next task.
    var at = to
    while at < lines.count, lines[at].part == part, let row = lines[at].row, row.depth > 0 {
      at += 1
    }
    var place = Drop.Place.start
    if anywhere || part == own {
      if at < lines.count, lines[at].part == part, let next = lines[at].row {
        if next.id == id { return nil }
        place = .before(next.id)
      } else if at > 0, lines[at - 1].part == part, lines[at - 1].row != nil {
        place = .end
      }
    }
    // Onto a folded one: at its end, out of sight with the others.
    if to > 0, lines[to - 1].part == part, lines[to - 1].folded {
      var page = lines
      page.removeSubrange(from..<after)
      return (Drop(id: id, part: part, place: anywhere ? .end : .start), page)
    }

    let block = lines[from..<after].map { $0.moved(to: part) }
    var page = lines
    page.replaceSubrange(from..<after, with: [])
    page.insert(contentsOf: block, at: at > from ? at - block.count : at)
    return (Drop(id: id, part: part, place: place), page)
  }
}

/// What a task let go on a part of Today or Upcoming gets. Those pages are sorted by date, so it
/// goes to the part, not to a place in it; what changes is the core's to say.
public struct DropPart: Hashable, Sendable {
  let event: String
  let field: String
  let to: JSON

  static func today(_ to: JSON) -> DropPart { .init(event: "dropToday", field: "to", to: to) }
  static func day(_ to: JSON) -> DropPart { .init(event: "dropDay", field: "day", to: to) }
  public static let evening = today("evening")
}

extension Today.Group {
  public var part: DropPart? { drop.map(DropPart.today) }
}

extension Today.Empty {
  public var part: DropPart { .today(drop) }
}

extension Today {
  /// The groups without tasks that stand before `group`; nil: after the last one.
  public func empties(before group: Group?) -> [Empty] {
    let above =
      (pinned.isEmpty ? 0 : 1) + (options.overdue == .bottom || overdue.isEmpty ? 0 : 1)
    let at = group.flatMap(groups.firstIndex) ?? groups.count
    return empty.filter { $0.before == above + at }
  }

  /// Whether a task can be let go anywhere on it.
  public var takesDrops: Bool { !empty.isEmpty || !evening.isEmpty || groups.contains { $0.part != nil } }
}

extension Upcoming.Group {
  public var part: DropPart? { drop.map(DropPart.day) }
}

extension Upcoming.Empty {
  public var part: DropPart? { drop.map(DropPart.day) }
  /// As it is with tasks.
  public var group: Upcoming.Group {
    .init(kind: kind, date: date, days: days, rows: [], drop: drop)
  }
}

extension Upcoming {
  /// The days without tasks that stand before `group`; nil: after the last one.
  public func empties(before group: Group?) -> [Empty] {
    let at = group.flatMap(groups.firstIndex) ?? groups.count
    return empty.filter { $0.before == (pinned.isEmpty ? 0 : 1) + at }
  }

  /// Whether a task can be let go anywhere on it.
  public var takesDrops: Bool { !empty.isEmpty || groups.contains { $0.part != nil } }
}

extension Session {
  // @feature:tasks.drag-reorder
  public func drop(_ task: String, on part: DropPart) {
    send("batch", part.event, ["id": .string(task), part.field: part.to])
  }
}
