import Foundation

/// A notification to come, or one that has fired and still waits: what it's of. The app has the
/// words (`NoticeWords`).
public struct Notice: Hashable, Sendable, Identifiable {
  public enum Subject: Hashable, Sendable {
    case one(Alarms.Alarm)
    /// Routines due in the same minute, more than one.
    case routines([Alarms.Alarm])
    case nudge(Alarms.Nudge)
    case event(Alarms.Event)
  }

  public enum Fires: Hashable, Sendable, Codable {
    /// By the clock on the wall, wherever the phone is then.
    case wall(year: Int, month: Int, day: Int, hour: Int, minute: Int)
    /// At an instant (ms).
    case instant(Double)

    func at(in zone: TimeZone) -> Double? {
      switch self {
      case .instant(let at): return at
      case .wall(let year, let month, let day, let hour, let minute):
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = zone
        return calendar.date(
          from: DateComponents(year: year, month: month, day: day, hour: hour, minute: minute))
          .map { $0.timeIntervalSince1970 * 1000 }
      }
    }
  }

  public let subject: Subject
  /// When, as the core worked it out (ms).
  let at: Double
  public let fires: Fires
  /// Each reminder in it, one but for routines: which one, and when.
  let members: [String]
  /// The same on every start for the same reminder: iOS replaces a notification by its id.
  public let id: String

  init(_ subject: Subject, key: String, members: [String]? = nil, at: Double, local: String?) {
    self.subject = subject
    self.at = at
    fires = local.flatMap(Self.wall) ?? .instant(at)
    // A snooze is another notification than the reminder it put off.
    let time = "@\(local ?? String(Int64(at)))"
    id = key + time
    self.members = (members ?? [key]).map { $0 + time }
  }

  /// When it's due with the phone in `zone`, which may not be the one the core reckoned in.
  func at(in zone: TimeZone) -> Double { fires.at(in: zone) ?? at }

  /// It has asked before, and asks once more.
  var again: Bool { asked.map { $0.times > 1 } ?? false }
  /// It asks once more after this, and that time has come: only the newer one has something to say.
  func over(at: Double, now: Double) -> Bool { asked?.nextIn.map { at + $0 <= now } ?? false }
  private var asked: Alarms.Asked? { if case .one(let a) = subject { a.asked } else { nil } }

  /// When a member was due.
  static func at(member: String, in zone: TimeZone) -> Double {
    let time = member.split(separator: "@").last.map(String.init) ?? ""
    return wall(time)?.at(in: zone) ?? Double(time) ?? 0
  }

  /// `2026-12-22T18:00`
  private static func wall(_ local: String) -> Fires? {
    let n = local.split(whereSeparator: { "-T:".contains($0) }).compactMap { Int($0) }
    guard n.count == 5 else { return nil }
    return .wall(year: n[0], month: n[1], day: n[2], hour: n[3], minute: n[4])
  }
}

extension Alarms.Alarm {
  fileprivate var key: String { "\(source.rawValue):\(id)" }
}

extension Alarms {
  /// Every notification of these, earliest first.
  var notices: [Notice] {
    let routines = Dictionary(grouping: reminders.filter { $0.subject?.habit == true }) {
      Int64($0.at / 60_000)
    }.filter { $1.count > 1 }
    let joined = Set(routines.values.joined())
    var all = reminders.filter { !joined.contains($0) }.map {
      Notice(.one($0), key: $0.key, at: $0.at, local: $0.local)
    }
    all += routines.values.map {
      Notice(
        .routines($0), key: "routines", members: $0.map(\.key), at: $0[0].at, local: $0[0].local)
    }
    all += nudges.map { Notice(.nudge($0), key: "nudge", at: $0.at, local: $0.local) }
    all += events.map { Notice(.event($0), key: $0.id, at: $0.at, local: $0.local) }
    return all.sorted { ($0.at, $0.id) < ($1.at, $1.id) }
  }
}

public struct NoticeWords: Hashable, Sendable, Codable {
  public let title: String
  public let body: String
  public init(title: String, body: String) {
    self.title = title
    self.body = body
  }
}

/// A button of a notification, or its being swiped away. It travels with the notification, so it
/// works with the app closed.
public struct NoticeTarget: Hashable, Sendable, Codable {
  /// The tasks or routines it's of.
  public let ids: [String]
  public let occ: String
  public let at: Double

  public init(ids: [String], occ: String, at: Double) {
    self.ids = ids
    self.occ = occ
    self.at = at
  }
}

public enum NoticeAction: String, Sendable, CaseIterable {
  case done
  /// 15 minutes, as the core has it.
  case snooze
  /// For one that keeps asking.
  case hour
  case morning
  /// Swiped away: other devices drop theirs.
  case seen
}

/// A notification as it's handed to iOS.
public struct NoticeRequest: Hashable, Sendable, Codable, Identifiable {
  /// Which buttons it has.
  public enum Kind: String, Sendable, Codable, CaseIterable {
    /// `asking`: a task's that comes back until it's done or put off.
    case task, asking, routine, routines, nudge, event

    public var actions: [NoticeAction] {
      switch self {
      case .task: [.done, .snooze, .morning]
      case .asking: [.done, .hour]
      case .routine: [.done]
      // Which one would Done be of?
      case .routines, .nudge, .event: []
      }
    }
    /// A calendar's event and the nudge aren't marked seen: the core has no mark for them.
    public var tellsSeen: Bool { self != .nudge && self != .event }
  }

  public let id: String
  public let kind: Kind
  public let words: NoticeWords
  public let fires: Notice.Fires
  public let target: NoticeTarget?
  /// The reminders in it, for `NoticeCenter.delivered`.
  public let members: [String]

  /// `now`: at once, its time has gone by.
  init(_ notice: Notice, _ words: NoticeWords, now: Bool = false) {
    id = notice.id
    members = notice.members
    self.words = words
    fires = now ? .instant(0) : notice.fires
    switch notice.subject {
    case .one(let a):
      kind = a.subject?.habit == true ? .routine : a.asked == nil ? .task : .asking
      target = NoticeTarget(ids: [a.id], occ: a.occ, at: a.at)
    case .routines(let all):
      kind = .routines
      target = NoticeTarget(ids: all.map(\.id), occ: all[0].occ, at: all[0].at)
    case .nudge:
      kind = .nudge
      target = nil
    case .event:
      kind = .event
      target = nil
    }
  }

  /// All of it as text, to tell whether iOS has it as it is now.
  public var mark: String {
    let encoder = JSONEncoder()
    encoder.outputFormatting = .sortedKeys
    return (try? encoder.encode(self)).map { String(decoding: $0, as: UTF8.self) } ?? id
  }
}

/// The phone's notifications: iOS's in the app, a list in the tests.
@MainActor
public protocol NoticeCenter: AnyObject {
  /// Whether they may be shown. `asking` puts the question to the user if it never was.
  func allowed(asking: Bool) async -> Bool
  /// Those to come: their marks by id.
  func pending() async -> [String: String]
  func add(_ request: NoticeRequest) async
  func removePending(_ ids: [String])
  /// Those on screen: their `members` by id.
  func delivered() async -> [String: [String]]
  func removeDelivered(_ ids: [String])
  func words(_ notice: Notice) -> NoticeWords
  /// Shows it now; one with the same id is replaced.
  func tell(_ news: NewsRequest) async
  /// The reminders iOS has or has fired, kept across starts: none is shown twice, and one that's
  /// not among them when its time has gone by was missed.
  var told: Set<String> { get set }
}

/// Keeps the phone's notifications as the core's alarms say: iOS fires them with the app closed
/// and offline. One pass at a time; what changes meanwhile is taken up in the next.
@MainActor
final class Reminders {
  /// iOS keeps the 64 soonest of an app and drops the rest without a word. The later ones get
  /// their turn at the next start or change.
  static let most = 60
  /// So many of them may be the repeats of reminders that keep asking, while the reminders
  /// themselves need the places.
  static let repeats = 24
  /// How far back the core's alarms go (`LOOK_BACK_MS`).
  private static let back: Double = 12 * 3_600_000
  /// iOS may take a moment to fire one that's due.
  private static let grace: Double = 60_000

  private let center: any NoticeCenter
  private let clock: @Sendable () -> Date
  private let zone: @Sendable () -> TimeZone
  private var alarms: Alarms?
  /// Signed out, so even what grew old goes.
  private var cleared = false
  private let signal: AsyncStream<Void>.Continuation
  private var working: Task<Void, Never>?
  /// Something was told that no pass has taken up yet.
  private var due = false
  private var busy = false
  /// iOS has everything it was told last.
  var idle: Bool { !due && !busy }

  init(
    center: any NoticeCenter, clock: @escaping @Sendable () -> Date,
    zone: @escaping @Sendable () -> TimeZone
  ) {
    self.center = center
    self.clock = clock
    self.zone = zone
    let (signals, signal) = AsyncStream.makeStream(of: Void.self, bufferingPolicy: .bufferingNewest(1))
    self.signal = signal
    working = Task { [weak self] in
      for await _ in signals { await self?.apply() }
    }
  }

  deinit { signal.finish() }

  func show(_ alarms: Alarms) {
    self.alarms = alarms
    cleared = false
    ask()
  }

  /// The app came back: a permission given in the settings, places freed by what has fired.
  func again() { if alarms != nil { ask() } }

  /// `asking`: puts the question to the user, if iOS never did.
  func allowed(asking: Bool) async -> Bool {
    let yes = await center.allowed(asking: asking)
    // Those that waited for it.
    if yes, asking { again() }
    return yes
  }

  /// Nobody is signed in: nothing is left on the lock screen, nor to come, once this returns.
  func clear() async {
    alarms = Alarms(reminders: [], nudges: [], events: [])
    cleared = true
    ask()
    while !idle { try? await Task.sleep(for: .milliseconds(5)) }
  }

  private func ask() {
    due = true
    signal.yield()
  }

  private func apply() async {
    guard let alarms else { return }
    due = false
    busy = true
    defer { busy = false }
    let now = clock().timeIntervalSince1970 * 1000
    let zone = zone()
    let all = alarms.notices.map { (notice: $0, at: $0.at(in: zone)) }
      .filter { !$0.notice.over(at: $0.at, now: now) }
    let live = Set(all.flatMap(\.notice.members))

    // Dealt with here or on another device. One that only grew too old for the core's list stays:
    // nobody has seen to it. Routines told together stay while one of them waits.
    let gone = await center.delivered().filter { _, members in
      !members.contains(where: live.contains)
        && (cleared || members.contains { Notice.at(member: $0, in: zone) > now - Self.back })
    }
    if !gone.isEmpty { center.removeDelivered(Array(gone.keys)) }

    let pending = await center.pending()
    let places = Self.places(all.filter { $0.at > now })
    var coming: [NoticeRequest] = []
    var missed: [NoticeRequest] = []
    var keep: Set<String> = []
    var told = center.told.intersection(live)
    for (notice, at) in all {
      let waits = pending[notice.id] != nil
      if at > now {
        guard places.contains(notice.id) else { continue }
        coming.append(NoticeRequest(notice, center.words(notice)))
        keep.insert(notice.id)
      } else if waits, at > now - Self.grace {
        // Due this moment: iOS is about to.
        keep.insert(notice.id)
      } else if waits || !told.isSuperset(of: notice.members) {
        // Its time went by without iOS firing it: synced too late, or passed over on a flight.
        missed.append(NoticeRequest(notice, center.words(notice), now: true))
        keep.insert(notice.id)
      }
    }
    let dropped = pending.filter { !keep.contains($0.key) }
    if !dropped.isEmpty { center.removePending(Array(dropped.keys)) }
    // What iOS had and won't fire now isn't told.
    let planned = Set(all.filter { $0.at > now }.flatMap(\.notice.members))
    told.subtract(planned)
    told.formUnion(coming.flatMap(\.members))

    let new = missed + coming.filter { pending[$0.id] != $0.mark }
    // The nudge alone is no reason to ask: it comes with any task that has a date.
    guard await center.allowed(asking: !new.isEmpty && (missed + coming).contains { $0.kind != .nudge })
    else {
      center.told = []
      return
    }
    // Not told before iOS surely has them: the app may be stopped on the way.
    center.told = told.subtracting(new.flatMap(\.members))
    for request in new { await center.add(request) }
    await catchUp(all.filter { $0.at > now }, handed: Set(new.map(\.id)))
    center.told = told.union(missed.flatMap(\.members))
  }

  /// Which of those to come iOS gets: the soonest, and of the repeats no more than leave the
  /// reminders themselves their places.
  // @feature:reminders.ask-until-done
  private static func places(_ ahead: [(notice: Notice, at: Double)]) -> Set<String> {
    let soonest = ahead.sorted { ($0.at, $0.notice.id) < ($1.at, $1.notice.id) }
    // In turn: one that comes after the last reminder with a place takes none from it.
    var placed: [Notice] = []
    var waiting: [Notice] = []
    var again = 0
    for (notice, _) in soonest where placed.count < most {
      if notice.again, again == Self.repeats {
        waiting.append(notice)
      } else {
        placed.append(notice)
        if notice.again { again += 1 }
      }
    }
    return Set((placed + waiting.prefix(most - placed.count)).map(\.id))
  }

  /// Those whose time came while they were being handed over: iOS fires none that reaches it after
  /// its time, and says nothing. Told already, no later pass would take them for missed.
  private func catchUp(_ ahead: [(notice: Notice, at: Double)], handed: Set<String>) async {
    let now = clock().timeIntervalSince1970 * 1000
    let late = ahead.filter { $0.at <= now && handed.contains($0.notice.id) }.map(\.notice)
    if late.isEmpty { return }
    // In this order: one that fires in between is on screen by the second look.
    let pending = await center.pending()
    let delivered = await center.delivered()
    for notice in late where pending[notice.id] == nil && delivered[notice.id] == nil {
      await center.add(NoticeRequest(notice, center.words(notice), now: true))
    }
  }
}
