import Foundation

/// What this phone kept of tasks deleted for good or moved away elsewhere meanwhile, newest first
/// (the core's `Drafts`).
public struct Drafts: Hashable, Sendable, Decodable {
  public struct Place: Hashable, Sendable, Decodable {
    public let inbox: Bool?
    public let name: String
  }
  /// What happened to the task.
  public struct Fate: Hashable, Sendable, Decodable {
    /// Moved elsewhere; else deleted for good.
    public let moved: Bool?
    /// Who did it, empty without a name; nil: the user's other device, or not known.
    public let by: String?
    /// The list it went to, if the user can see it.
    public let to: Place?
    /// It's still there: the user may only look at its list now.
    public let viewed: Bool?
  }
  public struct Change: Hashable, Sendable, Decodable {
    /// `title`, `body`, `checklist`, `files`, `completed`, `reopened`, `dates`, `tags`,
    /// `priority`, `comments`, `subtasks`, `comment`; else `other`
    public let what: String
    public let count: Int?
    /// A description's first new line.
    public let line: String?
    /// A comment's.
    public let body: String?
  }
  public struct Row: Hashable, Sendable, Decodable, Identifiable {
    public let id: String
    /// Only a comment was kept.
    public let comment: Bool?
    public let title: String
    /// Nil: a list that isn't there any more.
    public let list: Place?
    public let fate: Fate
    /// When it was changed here last: `2026-12-22`, the days since (0, −1, …) and `18:00`.
    public let day: String
    public let days: Int
    public let thisYear: Bool?
    public let time: String
    public let changes: [Change]
  }
  /// Where one goes whose list is gone.
  public let inbox: String?
  public let drafts: [Row]
  /// Lists the user may only look at now, with changes made here that couldn't go out.
  private let looked: [Looked]?
  // @feature:share.look-only
  public var lookOnly: [Looked] { looked ?? [] }

  /// Said until it's closed.
  public struct Looked: Hashable, Sendable, Decodable {
    /// Changes of a kind no draft shows, which aren't kept.
    public enum Lost: String, Sendable, Decodable { case routines, checkins, sections, list, other }
    /// Nil: it has no name.
    public let list: Place?
    /// How many are in Drafts.
    public let kept: Int
    private let lost: [Lost]?
    private let back: Bool?
    /// What was told, for the event that says it was.
    let told: JSON

    public var gone: [Lost] { lost ?? [] }
    /// What was moved or deleted there is back where it was.
    public var returned: Bool { back == true }
  }
}

// @feature:history.drafts
extension Session {
  /// A task again, in its list or the Inbox.
  public func restore(draft id: String, inbox: String) {
    send("history", "restoreDraft", ["id": .string(id), "inbox": .string(inbox)])
  }

  /// What became of them was read: it's said no more.
  public func told(_ looked: Drafts.Looked) {
    send("history", "lookOnlyTold", ["told": looked.told])
  }

  /// Gone from this phone for good.
  public func letGo(draft id: String) { send("history", "letGoDraft", ["id": .string(id)]) }
}

/// Which drafts are new since the last look.
// @feature:tasks.unsaved-drafts
@MainActor
final class DraftWatch {
  /// The core keeps a moved task's changes first and takes them along to where it went a moment
  /// later in the same sync, which is no draft.
  static let wait: Duration = .milliseconds(1500)

  private var known: Set<String>?
  private var now: [Drafts.Row] = []
  private var round = 0
  private let tell: (Drafts.Row) -> Void

  init(tell: @escaping (Drafts.Row) -> Void) { self.tell = tell }

  /// Those there at the first look aren't told: they were there before.
  func look(_ next: Drafts) {
    // Those of a list that may only be looked at now are told all at once, by its own notice.
    now = next.drafts.filter { $0.fate.viewed != true }
    let ids = Set(now.map(\.id))
    let fresh = known.map { ids.subtracting($0) } ?? []
    known = ids
    guard !fresh.isEmpty else { return }
    let asked = round
    Task {
      try? await Task.sleep(for: Self.wait)
      guard asked == round, let one = now.first(where: { fresh.contains($0.id) }) else { return }
      tell(one)
    }
  }

  func end() {
    (known, now) = (nil, [])
    round += 1
  }
}
