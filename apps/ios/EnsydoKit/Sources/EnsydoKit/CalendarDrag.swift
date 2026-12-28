import Foundation

/// A task dragged in the calendar. The core snaps the time and writes the change
/// (features/calendar.rs); here it's only shown where it would go before it's let go.
public enum CalendarDrag {
  /// Where a task is: a day of those shown, and minutes from midnight; nil: all day.
  public struct Place: Hashable, Sendable {
    public var day: Int
    public var minute: Int?
    public init(day: Int, minute: Int?) {
      self.day = day
      self.minute = minute
    }
  }

  public static let quarter = 15
  static let day = 24 * 60
  /// Where a task without a time goes on the hours by an action; from there it's moved as any other.
  public static let firstHour = 9 * 60

  /// The quarter hour nearest, in the day: the core's `snapped`.
  public static func snapped(_ minute: Int) -> Int {
    let down = Int((Double(minute + quarter / 2) / Double(quarter)).rounded(.down)) * quarter
    return min(max(down, 0), day - quarter)
  }

  /// Where it goes at `x`, `y` of the hours, all of them `width` wide with `days` beside each
  /// other: its top is `grab` above the finger. Above the hours' visible part (`top`) it's all day.
  public static func place(
    x: Double, y: Double, grab: Double, top: Double, width: Double, days: Int, hour: Double,
    mirrored: Bool = false
  ) -> Place {
    let count = max(days, 1)
    let at = min(max(Int((x / max(width, 1) * Double(count)).rounded(.down)), 0), count - 1)
    return Place(
      day: mirrored ? count - 1 - at : at,
      minute: y < top ? nil : snapped(Int(((y - grab) / hour * 60).rounded())))
  }

  /// Where one that starts at `start` ends with its edge let go at `y`: a quarter hour at least.
  public static func end(y: Double, start: Int, hour: Double) -> Int {
    max(snapped(Int((y / hour * 60).rounded())), start + quarter)
  }

  /// The times an action moves it to: the hour before and after, the quarters beside it.
  public static func times(around start: Int) -> [Int] {
    var seen = Set<Int>()
    return [start - 60, (start - 1) / quarter * quarter, (start / quarter + 1) * quarter, start + 60]
      .filter { (0...(day - quarter)).contains($0) && $0 != start }
      .map(snapped).filter { seen.insert($0).inserted }
  }

  /// The ends an action gives it: the quarters beside its own.
  public static func ends(of block: CalendarDays.Block) -> [Int] {
    ends(start: block.start, end: block.point ? block.start : block.end)
  }

  static func ends(start: Int, end: Int) -> [Int] {
    let least = start + quarter
    let later = max(end + 1, least)
    return [(end - 1) / quarter * quarter, (later + quarter - 1) / quarter * quarter]
      .filter { $0 >= least && $0 <= day - quarter }
  }
}

extension Session {
  /// Let go on a day of the calendar, at minutes from midnight; nil: all day.
  // @feature:calendar.drag-move
  public func schedule(_ id: String, on date: String, minute: Int?) {
    send(
      "calendar", "move",
      ["id": .string(id), "date": .string(date), "minute": minute.map { .int(Int64($0)) } ?? .null])
  }

  /// To another day, at the time it has.
  public func schedule(_ id: String, keepingItsTimeOn date: String) {
    send("calendar", "move", ["id": .string(id), "date": .string(date), "keep": true])
  }

  /// It ends then, minutes from midnight.
  public func stretch(_ id: String, to end: Int) {
    send("calendar", "resize", ["id": .string(id), "end": .int(Int64(end))])
  }
}
