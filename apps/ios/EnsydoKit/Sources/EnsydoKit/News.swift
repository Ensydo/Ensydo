import Foundation
import Observation

/// What a sync just brought in that the user hears about (the core's screens/notices.rs): what
/// others did in shared lists, and the user's own changes from another device. Facts only; the app
/// words them.
public struct News: Hashable, Sendable, Decodable {
  /// Where a piece of news is in its space's sync: what opening its notification marks seen.
  public struct Told: Hashable, Sendable, Codable {
    public let space: String
    public let seq: Int64
  }
  public struct Item: Hashable, Sendable, Decodable, Identifiable {
    /// Told once on a device.
    public let key: String
    /// `assigned`, `completed`, `added` or `comment`.
    public let kind: String
    /// Completed as Won't do.
    public let cancelled: Bool
    public let listId: String
    public let list: Updates.List?
    public let taskId: String
    /// Nil: "Someone".
    public let by: Updates.Person?
    /// The task's title; empty: untitled.
    public let subject: String
    /// A comment's first line.
    public let line: String?
    /// It just happened: told by itself, else with the rest of what was missed.
    public let live: Bool
    public let told: Told?
    public var id: String { key }
  }
  /// Several at once.
  public struct Summary: Hashable, Sendable, Decodable {
    /// One person doing one thing: "Ana completed 3 tasks".
    public let same: Bool
    public let count: Int
    public let by: Updates.Person?
    /// The list, when they're all in one.
    public let listId: String?
    public let list: Updates.List?
  }
  public struct Change: Hashable, Sendable, Decodable {
    public let said: Updates.Said
    public let detail: Updates.Detail?
    /// A date says what it is by itself: only the detail.
    public let dateOnly: Bool

    private enum Keys: String, CodingKey { case detail, dateOnly }
    public init(from decoder: any Decoder) throws {
      let c = try decoder.container(keyedBy: Keys.self)
      said = try Updates.Said(from: decoder)
      detail = try c.decodeIfPresent(Updates.Detail.self, forKey: .detail)
      dateOnly = try c.decode(Bool.self, forKey: .dateOnly)
    }
  }
  public struct Line: Hashable, Sendable, Decodable, Identifiable {
    public let taskId: String
    public let subject: String
    public let changes: [Change]
    public var id: String { taskId }
  }
  /// The user's own changes from another device.
  public struct Own: Hashable, Sendable, Decodable {
    /// Counts up when more folds in: its time starts over.
    public let round: Int
    public let device: Devices.Name
    /// `phone`, `computer` or `terminal`.
    public let icon: String
    /// How many tasks.
    public let count: Int
    /// The first few of them.
    public let lines: [Line]
    public let listId: String
    public let taskId: String
    /// The other tasks, when all are in one list.
    public let others: [String]
  }

  public let events: [Item]
  public let summary: Summary?
  public let own: Own?
  /// Tasks whose news was seen since, here or on another device: their notifications go.
  public let retract: [String]?
}

/// What a tap on news opens.
public enum NewsGoal: Hashable, Sendable {
  case task(String)
  case list(String)
}

/// News as a notification, for `NoticeCenter`: a piece that just happened, or all that was missed
/// as one.
public struct NewsRequest: Hashable, Sendable, Identifiable {
  public let id: String
  public let items: [News.Item]
  /// How many were missed; nil: it just happened, `items` is the one.
  public let missed: Int?
  /// Goes with the notification, and comes back with a tap or a swipe on it.
  public var target: Target {
    Target(task: missed == nil ? items.first?.taskId : nil, told: items.compactMap(\.told))
  }

  public struct Target: Hashable, Sendable, Codable {
    public let task: String?
    public let told: [News.Told]
  }

  static let missedId = "news:missed"
  static func id(_ task: String) -> String { "news:\(task)" }
}

/// Tells the news: on a card while the app is in view, as notifications while it isn't.
@MainActor
@Observable
public final class NewsDesk {
  /// Others' news on the card.
  public struct Others: Hashable, Sendable {
    /// Another one each time, for its time to start over.
    public let id: Int
    public let items: [News.Item]
    public let summary: News.Summary?

    /// The task, or the list of several.
    public var goal: NewsGoal? {
      if summary == nil, let one = items.first { return .task(one.taskId) }
      return summary?.listId.map(NewsGoal.list)
    }
  }

  public private(set) var others: Others?
  public private(set) var own: News.Own?
  /// What was tapped, for the app's pages to open.
  public var goal: NewsGoal?

  @ObservationIgnored let screen: ScreenModel<News>
  @ObservationIgnored private let center: (any NoticeCenter)?
  @ObservationIgnored private let inView: () -> Bool
  @ObservationIgnored private let send: (_ event: String, _ fields: [String: JSON]) -> Void
  /// Said to the core as told, which it may not have taken in yet.
  @ObservationIgnored private var told: Set<String> = []
  /// The own card that went, likewise.
  @ObservationIgnored private var gone: Int?
  @ObservationIgnored private var cards = 0
  @ObservationIgnored private var missed = 0
  /// One notification after the other, and none after signing out.
  @ObservationIgnored private var posting: Task<Void, Never>?
  /// Counts the sign-outs: what was on its way at one is dropped.
  @ObservationIgnored private var closed = 0

  init(
    _ hub: ScreenHub, center: (any NoticeCenter)?, inView: @escaping () -> Bool,
    send: @escaping (_ event: String, _ fields: [String: JSON]) -> Void
  ) {
    screen = ScreenModel(.news, hub)
    self.center = center
    self.inView = inView
    self.send = send
    screen.onModel = { [weak self] in self?.take($0) }
  }

  func take(_ news: News) {
    if let seen = news.retract, !seen.isEmpty { center?.removeDelivered(seen.map(NewsRequest.id)) }
    if news.events.isEmpty { told = [] }
    let new = news.events.filter { !told.contains($0.key) }
    if !new.isEmpty {
      if inView() {
        cards += 1
        others = Others(id: cards, items: news.events, summary: news.summary)
      } else {
        post(new)
      }
      told.formUnion(new.map(\.key))
      send("noticesTold", ["keys": .array(new.map { .string($0.key) })])
    }
    guard let now = news.own else {
      (own, gone) = (nil, nil)
      return
    }
    if now.round == gone { return }
    if inView() { own = now } else { ownGone(now.round) }
  }

  /// The title of `sampleOwn`'s task.
  public static let sample = "Buy stamps"
  /// The demo's: a change that came from another device, to `task`. The core knows nothing of it.
  public func sampleOwn(_ task: String) {
    screen.onModel = nil
    let own = """
      {"events": [], "own": {"round": 1, "icon": "computer", "count": 1, "listId": "l",
        "taskId": "\(task)",
        "device": {"kind": "browser", "browser": "Chrome", "os": "Windows"}, "others": [],
        "lines": [{"taskId": "\(task)", "subject": "\(Self.sample)",
          "changes": [{"said": "completed", "dateOnly": false}]}]}}
      """
    self.own = (try? JSONDecoder().decode(News.self, from: Data(own.utf8)))?.own
  }

  /// The card of others' news went: its time was up, or it was closed.
  public func othersGone() { others = nil }

  public func ownGone() {
    if let own { ownGone(own.round) }
  }

  private func ownGone(_ round: Int) {
    own = nil
    gone = round
    send("ownGone", [:])
  }

  /// Signed out: nothing of it stays on screen.
  func close() {
    closed += 1
    posting = nil
    (others, own, goal, gone) = (nil, nil, nil, nil)
    told = []
    missed = 0
  }

  private func post(_ items: [News.Item]) {
    guard let center else { return }
    let before = posting
    let round = closed
    posting = Task { [weak self] in
      await before?.value
      // Never asked for here: nobody's looking.
      guard await center.allowed(asking: false), let self else { return }
      for item in items where item.live {
        await tell(NewsRequest(id: NewsRequest.id(item.taskId), items: [item], missed: nil), round)
      }
      let late = items.filter { !$0.live }
      guard !late.isEmpty else { return }
      // The one on screen is replaced by one that counts its news too.
      let shown = await center.delivered()[NewsRequest.missedId] != nil
      guard closed == round else { return }
      missed = (shown ? missed : 0) + late.count
      await tell(NewsRequest(id: NewsRequest.missedId, items: late, missed: missed), round)
    }
  }

  private func tell(_ news: NewsRequest, _ round: Int) async {
    guard closed == round else { return }
    await center?.tell(news)
    // Signed out while iOS took it.
    if closed != round { center?.removeDelivered([news.id]) }
  }

  /// All that was to be shown is with iOS.
  func posted() async { await posting?.value }
}
