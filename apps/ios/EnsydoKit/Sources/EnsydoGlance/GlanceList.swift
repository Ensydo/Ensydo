import Foundation

/// What a list widget is of (`GlancePlace` in crates/ensydo-core/src/screens/glance_list.rs).
// @feature:capture.list-widget
public enum GlancePlace: Hashable, Sendable {
  case list(String)
  case inbox, today, upcoming

  /// As it's kept and handed on, the same as on Android: `today`, `list:<id>`.
  public var id: String {
    switch self {
    case .list(let id): "list:\(id)"
    case .inbox: "inbox"
    case .today: "today"
    case .upcoming: "upcoming"
    }
  }

  /// Nil: no place.
  public init?(id: String) {
    switch id {
    case "inbox": self = .inbox
    case "today": self = .today
    case "upcoming": self = .upcoming
    default:
      guard id.hasPrefix("list:") else { return nil }
      let list = String(id.dropFirst(5))
      // As the core gives them: a UUID in small letters.
      guard UUID(uuidString: list)?.uuidString.lowercased() == list else { return nil }
      self = .list(list)
    }
  }
}

extension GlancePlace {
  /// Only iOS hands it over, from the widget: the app claims no such address, so no page and no
  /// other app can open it.
  private static let scheme = "ensydo-widget"

  /// What a widget opens that has no buttons, on the lock screen.
  public func link(of store: String) -> URL? {
    var parts = URLComponents()
    (parts.scheme, parts.host) = (Self.scheme, "place")
    parts.queryItems = [.init(name: "id", value: id), .init(name: "of", value: store)]
    return parts.url
  }

  /// The place of such an address, and whose it is.
  public static func linked(_ url: URL) -> (place: GlancePlace, store: String)? {
    guard let parts = URLComponents(url: url, resolvingAgainstBaseURL: false),
      parts.scheme == scheme, parts.host == "place"
    else { return nil }
    func said(_ name: String) -> String? { parts.queryItems?.first { $0.name == name }?.value }
    guard let place = said("id").flatMap(GlancePlace.init(id:)), let store = said("of") else {
      return nil
    }
    return (place, store)
  }
}

/// What a widget of one place shows, today and on the days after, as the core works it out.
// @feature:capture.list-widget
public struct GlanceList: Hashable, Sendable, Codable {
  /// A heading between tasks.
  struct Head: Hashable, Sendable, Codable {
    /// `section`, `day` or `later`.
    let kind: String
    var name: String?
    var day: DateFact?
  }
  /// A line: a heading, or a task.
  struct Item: Hashable, Sendable, Codable {
    var head: Head?
    /// Which of `tasks`.
    var at: Int?
    var due: DateFact?
    var timeOnly: Bool?
    var late: Bool?
  }
  struct Day: Hashable, Sendable, Codable {
    let date: String
    var items: [Item]
    /// How many tasks there are after those.
    var more: Int
  }

  /// Nil for the Inbox, Today and Upcoming, which the app words; empty: untitled.
  public let name: String?
  /// Nil for Today and Upcoming.
  public let icon: ListIcon?
  public let color: String?
  /// It's only looked at: no plus, and none of its tasks has a box.
  public let viewOnly: Bool
  var tasks: [Glance.Task]
  var days: [Day]
  public let timeFormat: String

  public enum Line: Hashable, Sendable {
    /// A section's name; empty: untitled.
    case section(String)
    case day(DateFact)
    /// Upcoming's tasks further away than a week.
    case later
    case task(Glance.Row)
  }

  /// `day`'s lines from the top, and how many tasks it has, also those not among them. Past the
  /// last day there is, that one's with plain dates: "tomorrow" would be wrong by then.
  public func lines(on day: String) -> (lines: [Line], count: Int) {
    guard let shown = days.last(where: { $0.date <= day }) ?? days.first else { return ([], 0) }
    let over = days.last.map { $0.date < day } ?? false
    func plain(_ date: DateFact?) -> DateFact? {
      guard over, let date else { return date }
      return DateFact(date: date.date, time: date.time, days: date.days, word: .dateWithYear)
    }
    // Upcoming's stand under their day.
    let byDay = shown.items.contains { $0.head.map { $0.kind != "section" } ?? false }
    let lines = shown.items.compactMap { item -> Line? in
      if let head = item.head {
        switch head.kind {
        case "section": return .section(head.name ?? "")
        case "day": return head.day.flatMap(plain).map(Line.day)
        default: return .later
        }
      }
      guard let at = item.at, tasks.indices.contains(at) else { return nil }
      let task = tasks[at]
      return .task(
        .init(
          done: .init(id: task.id, occ: task.occ), title: task.title, priority: task.priority,
          due: plain(item.due), late: item.late ?? false,
          timeOnly: item.timeOnly == true && (!over || byDay),
          viewOnly: task.viewOnly ?? viewOnly))
    }
    return (lines, shown.items.count { $0.at != nil } + shown.more)
  }

  /// The lines that fit into `space`, headings and tasks as high as they are there: a heading is
  /// never the last. At least one task, if there is one.
  public static func fitting(
    _ lines: [Line], in space: Double, task: Double, heading: Double
  ) -> [Line] {
    var left = space
    var fits: [Line] = []
    var tasks = false
    for line in lines {
      if case .task = line {
        guard left >= task || !tasks else { break }
        left -= task
        tasks = true
      } else {
        // Without room for a task below it, it isn't there either; the first task does without its.
        guard left >= heading + task else {
          if tasks { break }
          continue
        }
        left -= heading
      }
      fits.append(line)
    }
    while let last = fits.last, !last.isTask { fits.removeLast() }
    return fits
  }

  public func starts(from now: Date, in calendar: Calendar) -> [Date] {
    Glance.starts(of: days.map(\.date), from: now, in: calendar)
  }

  /// Without the rows of `ticks`, nor the headings left with none.
  func without(_ ticks: [Glance.Tick]) -> GlanceList {
    let gone = Set(ticks)
    return keeping { !gone.contains(.init(id: $0.id, occ: $0.occ)) }
  }

  /// With `most` tasks a day, more than the largest widget has room for: what's kept is written
  /// anew with each change.
  func cut(to most: Int) -> GlanceList {
    var cut = self
    for day in cut.days.indices {
      let last = cut.days[day].items.indices.filter { cut.days[day].items[$0].at != nil }
      guard last.count > most else { continue }
      cut.days[day].items.removeSubrange(last[most]...)
      cut.days[day].more += last.count - most
    }
    return cut.keeping { _ in true }
  }

  /// Only the tasks that `stay` and are shown on one of the days.
  private func keeping(_ stay: (Glance.Task) -> Bool) -> GlanceList {
    var kept = self
    let shown = Set(days.flatMap { $0.items.compactMap(\.at) })
    var places: [Int: Int] = [:]
    kept.tasks = []
    for (at, task) in tasks.enumerated() where shown.contains(at) && stay(task) {
      places[at] = kept.tasks.count
      kept.tasks.append(task)
    }
    for day in kept.days.indices {
      var items: [Item] = []
      var head: Item?
      for var item in kept.days[day].items {
        guard let at = item.at else {
          head = item
          continue
        }
        guard let place = places[at] else { continue }
        if let above = head { items.append(above) }
        head = nil
        item.at = place
        items.append(item)
      }
      kept.days[day].items = items
    }
    return kept
  }
}

extension GlanceList.Line {
  var isTask: Bool { if case .task = self { true } else { false } }
}

/// The lists a widget can be put on, as Browse has them.
// @feature:capture.list-widget
public struct GlancePlaces: Hashable, Sendable, Codable {
  public struct Area: Hashable, Sendable, Codable {
    /// Nil: Personal, or with `shared` Shared with you.
    public let area: String?
    public let shared: Bool
    public let lists: [Choice]
  }
  public struct Choice: Hashable, Sendable, Codable {
    public let id: String
    public let name: String
  }
  /// Whether the areas are said: not when there's only one.
  public let headings: Bool
  public let areas: [Area]
}

extension GlanceBook {
  /// For a list widget.
  public enum ShownList: Hashable, Sendable {
    case nobody
    /// The phone wasn't unlocked since it started.
    case unknown
    /// The app has to work it out first.
    case unfilled(of: String)
    case gone
    case tasks(GlanceList, of: String)
  }
  public func shown(_ place: GlancePlace) -> ShownList {
    let kept: Kept?
    do { kept = try read() } catch { return .unknown }
    // One this version can't read: the app writes it anew.
    guard let kept else { return shown() == .nobody ? .nobody : .unknown }
    if kept.gone?.contains(place.id) == true { return .gone }
    guard let list = kept.lists?[place.id] else { return .unfilled(of: kept.store) }
    return .tasks(list.without(kept.ticks), of: kept.store)
  }

  /// The lists to choose from. Nil: none known, for nobody is signed in, the phone is locked or the
  /// app didn't say them yet.
  public func places() -> GlancePlaces? { (try? read())?.places }

  // MARK: The app's side

  /// More than the largest widget shows, so that some come up when others are ticked off.
  static let most = 24

  /// The core's newest for `place`. False when that changes nothing or `store` isn't open any more.
  public func keep(_ list: GlanceList, at place: GlancePlace, of store: String) throws -> Bool {
    try change(store) { kept in
      kept.lists = kept.lists ?? [:]
      kept.lists?[place.id] = list.cut(to: Self.most)
      kept.gone?.remove(place.id)
    }
  }
  /// The list of `place` is gone. Not `surely`: one nothing was kept of may still come.
  public func lose(_ place: GlancePlace, of store: String, surely: Bool) throws -> Bool {
    try change(store) { kept in
      guard kept.lists?.removeValue(forKey: place.id) != nil || surely else { return }
      kept.gone = (kept.gone ?? []).union([place.id])
    }
  }
  public func keep(_ places: GlancePlaces, of store: String) throws {
    _ = try change(store) { $0.places = places }
  }

  /// No list stays kept for a widget that was taken away.
  public func only(_ places: Set<GlancePlace>, of store: String) throws {
    let ids = Set(places.map(\.id))
    _ = try change(store) { kept in
      kept.lists = kept.lists?.filter { ids.contains($0.key) }
      kept.gone = kept.gone?.filter(ids.contains)
    }
  }

  /// The places something is kept for: those on the home screen, as far as the app knew.
  public func placed(of store: String) throws -> Set<GlancePlace> {
    guard let kept = try read(), kept.store == store else { return [] }
    return Set((Array((kept.lists ?? [:]).keys) + (kept.gone ?? [])).compactMap(GlancePlace.init(id:)))
  }

  private func change(_ store: String, _ does: (inout Kept) -> Void) throws -> Bool {
    guard let old = try read(), old.store == store else { return false }
    var new = old
    does(&new)
    guard new != old else { return false }
    try write(new)
    return true
  }
}
