import EnsydoKit
import SwiftUI

// What a sync brought in, in words (Android's NoticeWords.kt).

extension Words {
  private static func who(_ by: Updates.Person?) -> String {
    by.map(\.name).flatMap { $0.isEmpty ? nil : $0 } ?? String(localized: "Someone")
  }

  static func quoted(_ subject: String) -> String {
    String(localized: "“\(subject.isEmpty ? String(localized: "Untitled") : subject)”")
  }

  /// "Ana completed a task".
  static func title(_ item: News.Item) -> String {
    let who = who(item.by)
    switch item.kind {
    case "assigned": return String(localized: "\(who) assigned you a task")
    case "completed":
      return item.cancelled
        ? String(localized: "\(who) won’t do a task") : String(localized: "\(who) completed a task")
    case "added": return String(localized: "\(who) added a task")
    default: return String(localized: "\(who) commented")
    }
  }

  /// "“Buy stamps”: see you there".
  static func body(_ item: News.Item) -> String {
    item.line.map { "\(quoted(item.subject)): \($0)" } ?? quoted(item.subject)
  }

  static func title(_ news: NewsDesk.Others) -> String {
    guard let sum = news.summary else { return news.items.first.map(title) ?? "" }
    guard sum.same else { return String(localized: "\(sum.count) updates in shared lists") }
    let who = who(sum.by)
    switch news.items.first?.kind {
    case "assigned": return String(localized: "\(who) assigned you \(sum.count) tasks")
    case "added": return String(localized: "\(who) added \(sum.count) tasks")
    default: return String(localized: "\(who) completed \(sum.count) tasks")
    }
  }

  static func body(_ news: NewsDesk.Others) -> String {
    guard let sum = news.summary else { return news.items.first.map(body) ?? "" }
    return sum.same
      ? news.items.map { quoted($0.subject) }.joined(separator: ", ")
      : news.items.map(title).joined(separator: " · ")
  }

  static func news(_ request: NewsRequest) -> NoticeWords {
    guard let missed = request.missed else {
      let item = request.items.first
      return NoticeWords(title: item.map(title) ?? "", body: item.map(body) ?? "")
    }
    return NoticeWords(
      title: missed == 1
        ? String(localized: "One update while you were away")
        : String(localized: "\(missed) updates while you were away"),
      body: request.items.suffix(3).reversed().map(title).joined(separator: " · "))
  }

  /// "Your phone", "Chrome on Windows · 3 tasks".
  static func title(_ own: News.Own) -> String {
    let name =
      switch (own.device.kind, own.device.browser, own.device.os) {
      case ("app", _, _), ("browser", nil, "iOS"): String(localized: "Your phone")
      case ("unknown", _, _): String(localized: "Your other device")
      default: device(own.device)
      }
    return own.count == 1 ? name : String(localized: "\(name) · \(own.count) tasks")
  }

  /// "Completed · Today → Tomorrow".
  static func changes(_ line: News.Line) -> String {
    line.changes.map { change in
      guard let detail = detail(change.detail) else { return said([change.said]) }
      return change.dateOnly ? detail : "\(said([change.said])): \(detail)"
    }
    .joined(separator: " · ")
  }
}
