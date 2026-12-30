import Foundation
import Observation

/// New filter and Edit filter: the core's editor (crates/ensydo-core/src/screens/filter_editor.rs),
/// which holds nothing itself: each tap goes in with the draft and comes back as the next page.
@MainActor
@Observable
public final class FilterEditor {
  public struct Page: Hashable, Sendable, Decodable {
    public struct Draft: Hashable, Sendable, Decodable {
      /// All of the tags have to be there, not any of them.
      public let tagsAll: Bool
      /// 0 (none) to 3 (high).
      public let priorities: [Int]
      /// `open`, `done`, `wontdo` or `all`.
      public let status: String
    }
    public struct Tag: Hashable, Sendable, Decodable, Identifiable {
      public let tag: String
      public let on: Bool
      public var id: String { tag }
    }
    public struct List: Hashable, Sendable, Decodable, Identifiable {
      public let id: String
      public let name: String
      public let inbox: Bool
      public let icon: ListIcon
      public let color: String?
      public let on: Bool
    }
    public struct Day: Hashable, Sendable, Decodable, Identifiable {
      /// `overdue`, `today`, `tomorrow`, `next7`, `later`, `any` or `none`.
      public let date: String
      public let on: Bool
      public var id: String { date }
    }
    /// Me, tapped again all but me; nobody, tapped again somebody.
    public struct Assignee: Hashable, Sendable, Decodable, Identifiable {
      public enum Pick: String, Sendable, Decodable { case only = "in", without = "out" }
      /// `me` or `none`.
      public let who: String
      /// Nil: off.
      public let pick: Pick?
      public var id: String { who }
    }
    public let draft: Draft
    public let nameMax: Int
    public let icon: ListIcon
    public let tags: [Tag]
    /// Any or all of the tags is asked: there are two or more.
    public let asksAll: Bool
    public let lists: [List]
    public let start: [Day]
    public let deadline: [Day]
    public let assignees: [Assignee]
  }

  /// What the user did (the core's `filter_editor::Change`).
  public enum Change: Hashable, Sendable {
    public enum Rule: String, Sendable { case start, deadline }
    case tag(String), list(String), assignee(String), status(String)
    case tagsAll(Bool)
    case priority(Int)
    case date(Rule, String)
    /// Nil: the usual one.
    case icon(ListIcon?)

    var json: JSON {
      switch self {
      case .tag(let tag): ["change": "tag", "tag": .string(tag)]
      case .list(let id): ["change": "list", "id": .string(id)]
      case .assignee(let who): ["change": "assignee", "who": .string(who)]
      case .status(let status): ["change": "status", "status": .string(status)]
      case .tagsAll(let all): ["change": "tagsAll", "all": .bool(all)]
      case .priority(let level): ["change": "priority", "priority": .int(Int64(level))]
      case .date(let rule, let date):
        ["change": "date", "rule": .string(rule.rawValue), "date": .string(date)]
      case .icon(let icon): ["change": "icon", "icon": JSON(icon?.stored)]
      }
    }
  }

  public private(set) var page: Page?
  /// As typed: the draft gets it when it's read or saved.
  public var name = ""
  /// Markdown. It isn't one of the core's draft: it's written beside it.
  public var details = ""
  /// The filter edited is gone.
  public private(set) var missing = false

  @ObservationIgnored private var id: String?
  @ObservationIgnored private var draft: JSON = .null
  /// The draft and the description it started with.
  @ObservationIgnored private var first: JSON = .null
  @ObservationIgnored private var had = ""
  @ObservationIgnored private let session: Session

  public init(_ session: Session) { self.session = session }

  /// A new filter, or `id`'s, which has that description.
  public func start(_ id: String? = nil, details: String = "") {
    guard page == nil else { return }
    self.id = id
    (self.details, had) = (details, details)
    show(["op": "start", "id": JSON(id)])
    name = draft["name"]?.string ?? ""
    first = typed
    missing = page == nil
  }

  public func change(_ change: Change) {
    guard page != nil else { return }
    show(["op": "change", "draft": typed, "change": change.json])
  }

  /// Something's different from when it opened.
  public var changed: Bool { page != nil && (typed != first || details != had) }
  public var canSave: Bool { page != nil && !name.allSatisfy(\.isWhitespace) }

  /// Its id once it's written, an edited one's at once; nil when that failed (the session's
  /// `problem`).
  @discardableResult
  public func save() async -> String? {
    guard canSave else { return nil }
    let saved: String?
    if let id {
      if typed != first { session.editFilter(typed) }
      saved = id
    } else {
      saved = await session.createFilter(typed)
    }
    if let saved, details != had { session.describeFilter(saved, details, over: had) }
    return saved
  }

  private var typed: JSON {
    guard case .object(var fields) = draft else { return draft }
    fields["name"] = .string(name)
    return .object(fields)
  }

  private func show(_ input: JSON) {
    guard let text = session.filterEditor(input), let read = try? JSON(text: text),
      let next = try? JSONDecoder().decode(Page.self, from: Data(text.utf8)),
      let draft = read["draft"]
    else { return }
    page = next
    self.draft = draft
  }
}
