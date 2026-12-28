/// A week's days and how much is planned on each (the core's `CalendarDays`).
public struct Week: Hashable, Sendable, Decodable {
  public struct Day: Hashable, Sendable, Decodable, Identifiable {
    /// `YYYY-MM-DD`.
    public let date: String
    /// Of the month.
    public let day: Int
    /// 0 is Sunday.
    public let weekday: Int
    public let today: Bool
    /// Tasks and deadlines not done yet, and repeats to come. No events: iOS doesn't show them yet.
    public let planned: Int
    /// Whether a task of Upcoming's is among them; a repeat to come isn't one yet.
    public let listed: Bool
    public var id: String { date }

    private struct Item: Decodable {
      let kind: String
      let done: Bool
    }
    private struct Block: Decodable { let item: Item }
    private enum Key: CodingKey { case date, day, weekday, today, spans, untimed, blocks }

    public init(from decoder: any Decoder) throws {
      let c = try decoder.container(keyedBy: Key.self)
      date = try c.decode(String.self, forKey: .date)
      day = try c.decode(Int.self, forKey: .day)
      weekday = try c.decode(Int.self, forKey: .weekday)
      today = try c.decode(Bool.self, forKey: .today)
      let items =
        try c.decode([Item].self, forKey: .spans) + c.decode([Item].self, forKey: .untimed)
        + c.decode([Block].self, forKey: .blocks).map(\.item)
      let open = items.filter { !$0.done && $0.kind != "event" }
      planned = open.count
      listed = open.contains { $0.kind != "ghost" }
    }
  }
  /// The first day, by the settings' first weekday.
  public let from: String
  public let days: [Day]
}
