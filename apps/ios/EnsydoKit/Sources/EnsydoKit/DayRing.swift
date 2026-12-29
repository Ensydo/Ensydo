/// How a day's routines went, as one ring (screens/calendar_rings.rs).
// @feature:calendar.routine-rings
public struct DayRing: Hashable, Sendable, Decodable {
  /// One the rings count.
  public struct Routine: Hashable, Sendable, Decodable, Identifiable {
    public let id: String
    public let name: String
    public let icon: String
    public let color: String?
    /// On someone else's turn, a tap today asks who did it.
    public let chore: Bool
  }
  /// How the day went for each of the page's routines, in their order.
  public let states: [String]
  public let done: Int
  /// Those that count that day: a segment each.
  public let count: Int

  /// Whether a routine counts on a day that went so.
  public static func counts(_ state: String) -> Bool { !["none", "off", "skipped"].contains(state) }
}

extension Session {
  /// Checked off for the day, or back; the core may ask how much or who.
  public func tap(_ routine: DayRing.Routine, on day: CalendarDays.Day) {
    tap(routine: routine.id, on: day.date, routine.chore && day.today ? .ring : .day)
  }
}
