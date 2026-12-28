import Foundation

/// Browse's areas and lists as one run of lines, for dragging them into place (Android's
/// ArrangeSheet): a list among its area's, into another area, or an area among the user's own.
public struct Arrange: Equatable, Sendable {
  public enum Line: Equatable, Sendable, Identifiable {
    case area(Browse.Area, at: Int)
    case list(Browse.Place)

    public var id: String {
      switch self {
      case .area(let area, let at): "area \(area.id ?? "\(at)")"
      case .list(let list): "list \(list.id)"
      }
    }
    /// Others' areas and the ones without a record of their own stay where they are.
    public var movable: Bool {
      switch self {
      case .area(let area, _): area.id != nil && area.movable != nil
      case .list: true
      }
    }
  }

  /// What a drop asks of the core.
  public enum Drop: Equatable, Sendable {
    case area(String, to: Int)
    /// `area`: nil is none. `ask`: it changes who sees the list, so the user is asked first.
    case list(String, area: String?, to: Int, ask: MoveTarget.Ask?)
  }

  public private(set) var lines: [Line]

  public init(_ areas: [Browse.Area]) {
    lines = areas.enumerated().flatMap { at, area in
      [.area(area, at: at)] + area.lists.map(Line.list)
    }
  }

  /// The line it's before (`lines.count`: last; `from`: where it is) when the one at `from` is
  /// dragged until its middle is at `middle`: past another once it covers half of that one.
  /// `heights` are the lines', from the top.
  public static func place(of from: Int, middle: Double, heights: [Double]) -> Int {
    let half = heights[from] / 2
    var top = 0.0
    var above = 0
    for (i, height) in heights.enumerated() {
      let edge = i < from ? middle - half : middle + half
      if i != from, top + height / 2 < edge { above = i + 1 }
      top += height
    }
    return above
  }

  /// The next place up or down that `from` may go, without dragging: VoiceOver's way.
  public func step(_ from: Int, up: Bool) -> Int? {
    let places = up ? Array((0..<from).reversed()) : Array(from..<lines.count).map { $0 + 1 }
    return places.first { to in
      var tried = self
      return tried.move(from: from, to: to) != nil
    }
  }

  /// Moves the line at `from` before the one at `to`. Nil, and nothing moved, where it may not go or
  /// already is.
  public mutating func move(from: Int, to: Int) -> Drop? {
    guard lines.indices.contains(from), (0...lines.count).contains(to), lines[from].movable
    else { return nil }
    switch lines[from] {
    case .area(let area, _): return move(area, from: from, to: to)
    case .list(let list): return move(list, from: from, to: to)
    }
  }

  private mutating func move(_ list: Browse.Place, from: Int, to: Int) -> Drop? {
    guard let (here, was) = area(before: from) else { return nil }
    // Above the first heading is under it.
    guard let (area, head) = area(before: max(to, 1)) else { return nil }
    let same = head == was
    // Shared with you: it isn't an area lists go into by themselves.
    if !same, list.reach == .stays || (list.reach != .others && area.id == nil && area.shared) {
      return nil
    }
    let place = lines[(head + 1)..<max(to, head + 1)].count { $0.id != lines[from].id }
    if same, place == from - was - 1 { return nil }
    let ask = same || here.id == area.id
      ? nil : list.asks?.first { $0.area == area.id }?.ask
    var rest = lines
    let line = rest.remove(at: from)
    rest.insert(line, at: (from < head ? head - 1 : head) + 1 + place)
    lines = rest
    return .list(list.id, area: area.id, to: place, ask: ask)
  }

  private mutating func move(_ area: Browse.Area, from: Int, to: Int) -> Drop? {
    guard let id = area.id, let at = area.movable?.at else { return nil }
    let block = from..<(end(of: from))
    if block.contains(to) || to == block.upperBound { return nil }
    let place = lines[..<to].enumerated().count { index, line in
      if index != from, case .area = line { line.movable } else { false }
    }
    if place == at { return nil }
    // Never into the middle of another's lists: before the next area.
    let next = lines[to...].firstIndex { if case .area = $0 { true } else { false } } ?? lines.count
    let moved = Array(lines[block])
    var rest = lines
    rest.removeSubrange(block)
    rest.insert(contentsOf: moved, at: next > from ? next - moved.count : next)
    lines = rest
    return .area(id, to: place)
  }

  private func end(of head: Int) -> Int {
    lines[(head + 1)...].firstIndex { if case .area = $0 { true } else { false } } ?? lines.count
  }

  /// The area whose lines the one before `index` is among, and where its heading is.
  private func area(before index: Int) -> (Browse.Area, Int)? {
    for at in stride(from: min(index, lines.count) - 1, through: 0, by: -1) {
      if case .area(let area, _) = lines[at] { return (area, at) }
    }
    return nil
  }
}
