import Foundation

public struct DateFact: Hashable, Sendable, Codable {
  public enum Word: String, Sendable, Codable {
    case today, tomorrow, yesterday, weekday, date, dateWithYear
  }
  /// `2026-12-22`
  public let date: String
  /// `18:00`
  public let time: String?
  /// Days from today.
  public let days: Int
  public let word: Word

  public init(date: String, time: String? = nil, days: Int = 0, word: Word) {
    self.date = date
    self.time = time
    self.days = days
    self.word = word
  }
}
