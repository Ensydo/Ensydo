import Foundation

/// What the Today widget shows, as the core works it out (`ensydo-core` `screens/glance.rs`): today
/// and each of the days after as it will look when nothing changes, for a widget is drawn with the
/// app closed. Nothing is worked out here but which day it is.
// @feature:capture.today-widget
public struct Glance: Hashable, Sendable, Codable {
  struct Task: Hashable, Sendable, Codable {
    let id: String
    let title: String
    let priority: Int
    let occ: String
    /// It's in a list that's only looked at; nil: it isn't.
    var viewOnly: Bool?
  }
  struct Due: Hashable, Sendable, Codable {
    let due: DateFact?
    let late: Bool
  }
  struct Day: Hashable, Sendable, Codable {
    let date: String
    /// Of the first of `tasks`, as many as there are here, in that order.
    var rows: [Due]
  }
  var tasks: [Task]
  var days: [Day]
  /// `auto`, `24` or `12`: the synced setting.
  public let timeFormat: String

  public struct Row: Hashable, Sendable, Identifiable {
    public let done: Tick
    /// Empty: untitled.
    public let title: String
    /// 0 none to 3 high.
    public let priority: Int
    /// Its date seen from that day; nil when it's that day without a time.
    public let due: DateFact?
    /// It's from an earlier day.
    public let late: Bool
    /// `due`'s time alone is said: where the row stands says the day already.
    public let timeOnly: Bool
    /// It can't be ticked off: no box.
    public let viewOnly: Bool
    public var id: Tick { done }

    /// `timeOnly` nil: as on Today, where only one that's late says its day.
    public init(
      done: Tick, title: String, priority: Int = 0, due: DateFact? = nil, late: Bool = false,
      timeOnly: Bool? = nil, viewOnly: Bool = false
    ) {
      self.done = done
      self.title = title
      self.priority = priority
      self.due = due
      self.late = late
      self.timeOnly = timeOnly ?? !late
      self.viewOnly = viewOnly
    }
  }

  /// Which task a box ticks off, and which of its dates: a tick seen late mustn't tick off the next.
  public struct Tick: Hashable, Sendable, Codable {
    public let id: String
    public let occ: String
    public init(id: String, occ: String) {
      self.id = id
      self.occ = occ
    }
  }

  /// The days it has, `2026-12-22`, the first one the day it was made on.
  public var dates: [String] { days.map(\.date) }

  /// All of `day`'s rows. Past the last day there is, that one's without their dates, which would be
  /// told from the wrong day.
  public func rows(on day: String) -> [Row] {
    // ISO days sort as text.
    guard let shown = days.last(where: { $0.date <= day }) ?? days.first else { return [] }
    let over = days.last.map { $0.date < day } ?? false
    return zip(tasks, shown.rows).map { task, due in
      Row(
        done: .init(id: task.id, occ: task.occ), title: task.title, priority: task.priority,
        due: over ? nil : due.due, late: due.late, viewOnly: task.viewOnly ?? false)
    }
  }

  /// When it's to be drawn anew by itself: now, as each of its coming days begins, and once its
  /// last is over.
  public func starts(from now: Date, in calendar: Calendar) -> [Date] {
    Self.starts(of: dates, from: now, in: calendar)
  }

  static func starts(of dates: [String], from now: Date, in calendar: Calendar) -> [Date] {
    var days = Calendar(identifier: .gregorian)
    days.timeZone = calendar.timeZone
    let today = day(of: now, in: calendar)
    let coming = dates.filter { $0 > today }.compactMap { iso -> Date? in
      let p = iso.split(separator: "-").compactMap { Int($0) }
      guard p.count == 3 else { return nil }
      return days.date(from: DateComponents(year: p[0], month: p[1], day: p[2]))
    }
    let last = coming.last ?? days.startOfDay(for: now)
    let over = days.date(byAdding: .day, value: 1, to: last).map(days.startOfDay)
    return [now] + coming.map(days.startOfDay) + [over].compactMap { $0 }
  }

  /// `now`'s day where `calendar` is, `2026-12-22`.
  public static func day(of now: Date, in calendar: Calendar) -> String {
    var days = Calendar(identifier: .gregorian)
    days.timeZone = calendar.timeZone
    let c = days.dateComponents([.year, .month, .day], from: now)
    return String(format: "%04d-%02d-%02d", c.year ?? 0, c.month ?? 0, c.day ?? 0)
  }

  /// Without the rows of `ticks`.
  func without(_ ticks: [Tick]) -> Glance {
    var left = self
    for tick in ticks {
      guard let at = left.tasks.firstIndex(where: { $0.id == tick.id && $0.occ == tick.occ })
      else { continue }
      left.tasks.remove(at: at)
      for day in left.days.indices where left.days[day].rows.indices.contains(at) {
        left.days[day].rows.remove(at: at)
      }
    }
    return left
  }
}

/// What the app leaves for its widgets: one entry in the Keychain, for it holds titles, in an access
/// group of the two (never the app's own, which has the keys). The app writes it, the widget only
/// reads: a tick runs in the app.
public struct GlanceBook: Sendable {
  struct Kept: Codable, Equatable, Sendable {
    /// Whose they are.
    let store: String
    var glance: Glance?
    /// Ticked off in a widget and not written by the core yet.
    var ticks: [Glance.Tick] = []
    /// What the list widgets on the home screen show, by their places' ids.
    var lists: [String: GlanceList]?
    /// Those whose list is gone: deleted, archived or not shared any more.
    var gone: Set<String>?
    /// The lists such a widget can be put on.
    var places: GlancePlaces?
  }

  static let name = "today"
  private let keys: any KeyStore
  public init(_ keys: any KeyStore) { self.keys = keys }

  func read() throws -> Kept? {
    try keys.read(Self.name).flatMap(Self.kept)
  }
  /// One that this version can't read is as good as none: the app writes it anew.
  private static func kept(_ data: Data) -> Kept? {
    try? JSONDecoder().decode(Kept.self, from: data)
  }
  func write(_ kept: Kept?) throws {
    guard let kept else { return try keys.delete(Self.name) }
    try keys.write(Self.name, JSONEncoder().encode(kept))
  }

  /// For the widget.
  public enum Shown: Hashable, Sendable {
    /// Nobody uses the app here, or they have to log in again.
    case nobody
    /// Nothing is known: not worked out yet, or the phone wasn't unlocked since it started.
    case unknown
    /// Of the store `of`, which a tick names again.
    case tasks(Glance, of: String)
  }
  public func shown() -> Shown {
    let data: Data?
    do { data = try keys.read(Self.name) } catch { return .unknown }
    guard let data else { return .nobody }
    guard let kept = Self.kept(data), let glance = kept.glance else { return .unknown }
    return .tasks(glance.without(kept.ticks), of: kept.store)
  }

  // MARK: The app's side

  /// `store` is open; another's rows go. Nothing else makes the entry.
  public func open(_ store: String) throws {
    if try read()?.store != store { try write(Kept(store: store)) }
  }

  /// The core's newest. False when it changes nothing, or `store` isn't open any more: one that
  /// comes late mustn't bring back what was forgotten.
  public func keep(_ glance: Glance, of store: String) throws -> Bool {
    guard let old = try read(), old.store == store else { return false }
    var new = old
    new.glance = glance
    guard new != old else { return false }
    try write(new)
    return true
  }

  /// Ticked off in a widget. False when `store`, whose row it was, isn't the open one any more: a
  /// widget drawn before may still be on screen.
  public func tick(_ tick: Glance.Tick, of store: String) throws -> Bool {
    guard var kept = try read(), kept.store == store else { return false }
    if !kept.ticks.contains(tick) {
      kept.ticks.append(tick)
      try write(kept)
    }
    return true
  }

  /// The ticks that wait for `store`'s core, oldest first.
  public func ticks(of store: String) throws -> [Glance.Tick] {
    guard let kept = try read(), kept.store == store else { return [] }
    return kept.ticks
  }

  /// The core has `tick`, or knows that there's nothing to do (done elsewhere, moved on, deleted):
  /// its row is gone for good.
  public func settle(_ tick: Glance.Tick, of store: String) throws {
    guard var kept = try read(), kept.store == store else { return }
    kept.ticks.removeAll { $0 == tick }
    kept.glance = kept.glance?.without([tick])
    kept.lists = kept.lists?.mapValues { $0.without([tick]) }
    try write(kept)
  }

  /// Nil: whoever's it is.
  public func forget(_ store: String? = nil) throws {
    // One that can't be read goes too.
    if let store, let kept = try read(), kept.store != store { return }
    try write(nil)
  }
}
