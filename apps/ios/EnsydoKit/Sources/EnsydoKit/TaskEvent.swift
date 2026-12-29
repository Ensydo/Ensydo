import Foundation

/// A task as another calendar takes it (crates/ensydo-core/src/screens/task_calendar.rs).
public struct TaskEvent: Hashable, Sendable, Identifiable {
  public let id: String
  public let title: String
  public let notes: String?
  public let allDay: Bool
  public let start: Date
  /// All day it's the last day, not the one after it.
  public let end: Date

  private struct Core: Decodable {
    let title: String
    let description: String?
    let allDay: Bool
    let begin: Int64
    let end: Int64
  }

  /// `calendar`: whose midnight a whole day begins at.
  init?(_ id: String, _ text: String, _ calendar: Calendar = .current) {
    guard let core = try? JSONDecoder().decode(Core.self, from: Data(text.utf8)) else { return nil }
    self.id = id
    title = core.title
    notes = core.description
    allDay = core.allDay
    let day = 86_400_000 as Int64
    if core.allDay {
      // The core's are dates, at midnight UTC.
      var utc = Calendar(identifier: .gregorian)
      utc.timeZone = .gmt
      var own = Calendar(identifier: .gregorian)
      own.timeZone = calendar.timeZone
      let here = { (ms: Int64) -> Date in
        let at = Date(timeIntervalSince1970: Double(ms) / 1000)
        let date = utc.dateComponents([.year, .month, .day], from: at)
        return own.date(from: date) ?? at
      }
      start = here(core.begin)
      end = here(max(core.begin, core.end - day))
    } else {
      start = Date(timeIntervalSince1970: Double(core.begin) / 1000)
      end = Date(timeIntervalSince1970: Double(core.end) / 1000)
    }
  }
}

extension Session {
  /// Nil without a date.
  public func event(of task: String) async -> TaskEvent? {
    await calendarText(of: task).flatMap { TaskEvent(task, $0) }
  }
}
