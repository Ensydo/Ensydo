import Foundation
import Testing

@testable import EnsydoKit

/// What a sync brought in: on a card with the app in view, as notifications without.
@MainActor
struct NewsTests {
  private final class Center: NoticeCenter {
    var may = true
    var shown: [String: NewsRequest] = [:]
    var told: Set<String> = []
    func allowed(asking: Bool) async -> Bool {
      #expect(!asking, "asked with nobody looking")
      return may
    }
    func pending() async -> [String: String] { [:] }
    func add(_ request: NoticeRequest) async {}
    func removePending(_ ids: [String]) {}
    func delivered() async -> [String: [String]] { shown.mapValues { _ in [] } }
    func removeDelivered(_ ids: [String]) { for id in ids { shown[id] = nil } }
    var onTell: (() -> Void)?
    func tell(_ news: NewsRequest) async {
      onTell?()
      shown[news.id] = news
    }
    func words(_ notice: Notice) -> NoticeWords { NoticeWords(title: "", body: "") }
  }

  private final class View { var `in` = true }

  private let center = Center()
  private let view = View()
  private let sent = Sent()
  private final class Sent { var all: [(event: String, fields: [String: JSON])] = [] }

  private func desk() -> NewsDesk {
    NewsDesk(ScreenHub(), center: center, inView: { [view] in view.in }) { [sent] in
      sent.all.append(($0, $1))
    }
  }

  private func event(_ key: String, task: String, live: Bool = true) -> String {
    """
    {"key": "\(key)", "kind": "completed", "cancelled": false, "listId": "l", "taskId": "\(task)",
     "by": {"id": "ana", "name": "Ana", "you": false,
            "avatar": {"picture": null, "letters": "A", "color": "blue"}},
     "subject": "Buy stamps", "at": 1, "live": \(live), "told": {"space": "s", "seq": 7}, "link": ""}
    """
  }

  private func news(_ events: [String] = [], more: String = "") throws -> News {
    try JSONDecoder().decode(
      News.self,
      from: Data("{\"screen\": \"notices\", \"events\": [\(events.joined(separator: ","))]\(more)}".utf8))
  }

  private func own(_ round: Int) -> String {
    """
    , "own": {"round": \(round), "device": {"kind": "browser", "browser": "Chrome", "os": "Windows"},
      "icon": "computer", "count": 1, "listId": "l", "taskId": "t", "others": [],
      "lines": [{"taskId": "t", "subject": "Buy stamps", "changes": [
        {"said": "completed", "dateOnly": false},
        {"said": "setPriority", "dateOnly": true,
         "detail": {"detail": "priorities", "old": 0, "new": 2}}]}]}
    """
  }

  // @feature:updates.shared-notices
  @Test func othersNewsComesOnACardOnce() throws {
    let desk = desk()
    let model = try news([event("a", task: "t")])
    desk.take(model)
    #expect(desk.others?.items.map(\.subject) == ["Buy stamps"])
    #expect(desk.others?.goal == .task("t"))
    #expect(sent.all.map(\.event) == ["noticesTold"])
    #expect(sent.all.first?.fields == ["keys": .array(["a"])])

    // Read again before the core took that in: not a second card.
    desk.othersGone()
    desk.take(model)
    #expect(desk.others == nil)
    #expect(sent.all.count == 1)
    #expect(center.shown.isEmpty)

    let sum = #", "summary": {"same": true, "count": 2, "listId": "l", "taskIds": ["t", "u"]}"#
    desk.take(try news([event("b", task: "t"), event("c", task: "u")], more: sum))
    #expect(desk.others?.goal == .list("l"))
  }

  // @feature:updates.own-devices
  @Test func ownChangesComeOnACardUntilItGoes() throws {
    let desk = desk()
    desk.take(try news(more: own(1)))
    let line = try #require(desk.own?.lines.first)
    #expect(line.changes.map(\.said.said) == ["completed", "setPriority"])
    #expect(line.changes.last?.detail == .priorities(old: 0, new: 2))

    desk.ownGone()
    #expect(desk.own == nil)
    #expect(sent.all.map(\.event) == ["ownGone"])
    // The core hasn't taken that in: it stays away. More on it comes again.
    desk.take(try news(more: own(1)))
    #expect(desk.own == nil)
    desk.take(try news(more: own(2)))
    #expect(desk.own?.round == 2)

    // Nobody looks: the user knows what they did.
    view.in = false
    desk.take(try news(more: own(3)))
    #expect(desk.own == nil)

    // The one a UI test looks at.
    desk.sampleOwn("t")
    #expect(desk.own?.lines.first?.subject == "Buy stamps")
    #expect(sent.all.map(\.event) == ["ownGone", "ownGone"])
  }

  // @feature:updates.shared-notices
  @Test func outOfViewItsNotifications() async throws {
    let desk = desk()
    view.in = false
    desk.take(
      try news([
        event("a", task: "t"), event("b", task: "u", live: false), event("c", task: "v", live: false),
      ]))
    await desk.posted()
    #expect(desk.others == nil)
    #expect(center.shown.keys.sorted() == ["news:missed", "news:t"])
    #expect(center.shown["news:t"]?.target == .init(task: "t", told: [.init(space: "s", seq: 7)]))
    #expect(center.shown["news:missed"]?.missed == 2)
    #expect(center.shown["news:missed"]?.target.task == nil)

    // What comes later counts with what the one on screen told.
    desk.take(try news([event("d", task: "w", live: false)]))
    await desk.posted()
    #expect(center.shown["news:missed"]?.missed == 3)

    // Seen on another device.
    desk.take(try news(more: #", "retract": ["t"]"#))
    #expect(center.shown.keys.sorted() == ["news:missed"])

    center.may = false
    desk.take(try news([event("e", task: "x")]))
    await desk.posted()
    #expect(center.shown.keys.sorted() == ["news:missed"])
  }

  // @feature:updates.shared-notices
  @Test func nothingIsToldAfterSigningOut() async throws {
    view.in = false
    let desk = desk()
    center.onTell = { desk.close() }
    desk.take(
      try news([event("a", task: "t"), event("b", task: "u"), event("c", task: "v", live: false)]))
    await desk.posted()
    #expect(center.shown.isEmpty)

    // The next account's is told again.
    center.onTell = nil
    desk.take(try news([event("a", task: "t")]))
    await desk.posted()
    #expect(center.shown.keys.sorted() == ["news:t"])
  }
}
