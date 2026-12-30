import Foundation
import Observation

/// What Plan mode has to schedule, as the core has it (screens/calendar_plan.rs): the overdue
/// first, then those without a day.
public struct CalendarPlan: Hashable, Sendable, Decodable {
  public struct Item: Hashable, Sendable, Decodable, Identifiable {
    public let id: String
    public let title: String
    /// The day it was for.
    public let overdue: String?
    /// Minutes.
    public let duration: Int?
  }
  /// So many of them at most; `count` is all.
  public let tasks: [Item]
  public let count: Int
  public let today: String
}

/// A day's hours in Plan mode, all in minutes: only today and later days have them.
public struct DayPlan: Hashable, Sendable, Decodable {
  public struct Gap: Hashable, Sendable, Decodable {
    /// From midnight.
    public let start: Int
    public let end: Int
    public init(start: Int, end: Int) {
      self.start = start
      self.end = end
    }

    /// The half hours a task can be placed at in it, its start first.
    public var places: [Int] {
      [start] + stride(from: (start / 30 + 1) * 30, to: end, by: 30)
    }
  }
  public let booked: Int
  public let gaps: [Gap]

  /// The hours a day is filled against.
  public static let full = 8 * 60
  public var over: Bool { booked > Self.full }
  /// How much of a day is taken, up to 1.
  public var filled: Double { min(Double(booked) / Double(Self.full), 1) }
}

/// Plan mode: on, and the task that waits for a tap on an hour or a day.
// @feature:calendar.plan-mode
@MainActor
@Observable
public final class Planning {
  public private(set) var on: Bool
  public private(set) var waiting: CalendarPlan.Item?
  /// The tasks to schedule are open.
  public var choosing = false

  public init(on: Bool = false) { self.on = on }

  public func turn(_ on: Bool) {
    self.on = on
    if !on { stop() }
  }

  /// Chosen: it waits for its hour or day.
  public func pick(_ task: CalendarPlan.Item) {
    choosing = false
    waiting = task
  }

  /// It waits no longer.
  public func cancel() { waiting = nil }

  private func stop() {
    waiting = nil
    choosing = false
  }

  /// A tap on a day, at minutes from midnight (nil: the day itself): the one waiting goes there, at
  /// the half hour the tap is in. False when none waits.
  public func tap(_ date: String, minute: Int?, _ session: Session) -> Bool {
    guard let waiting else { return false }
    place(waiting, date, minute.map(Self.halfHour), session)
    return true
  }

  /// Just there, for a stretch that starts between two half hours.
  public func place(on date: String, at minute: Int, _ session: Session) {
    if let waiting { place(waiting, date, minute, session) }
  }

  private func place(_ task: CalendarPlan.Item, _ date: String, _ minute: Int?, _ session: Session) {
    waiting = nil
    session.place(task.id, on: date, minute: minute)
  }

  public static func halfHour(_ minute: Int) -> Int { min(max(minute, 0), 24 * 60 - 1) / 30 * 30 }

  /// What's to schedule changed: one done, deleted or planned elsewhere waits no longer. One of more
  /// than the core tells may just be further down.
  public func told(_ plan: CalendarPlan) {
    guard let waiting, plan.count == plan.tasks.count else { return }
    if !plan.tasks.contains(where: { $0.id == waiting.id }) { cancel() }
  }
}

extension Session {
  /// Placed in Plan mode: at that very minute, nil: all day.
  public func place(_ id: String, on date: String, minute: Int?) {
    send(
      "calendar", "move",
      [
        "id": .string(id), "date": .string(date), "minute": minute.map { .int(Int64($0)) } ?? .null,
        "exact": true,
      ])
  }
}
