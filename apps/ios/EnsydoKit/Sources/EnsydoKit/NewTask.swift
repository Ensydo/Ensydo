import Foundation
import Observation

/// What the core makes of a new task's title and picks (screens/draft_card.rs).
public struct DraftCard: Sendable, Decodable {
  let picks: JSON
  public let card: TaskCard
  /// The list the title sends it to, where that isn't the page's.
  public let goes: String?
  let picked: Bool
}

/// A new task's card before it's added: its title as typed, and what's picked on it by hand (a
/// date, tags, a priority). The core reads the one and keeps the other; this holds its answers and
/// asks one thing at a time, so a tap starts from the one before it.
@MainActor
@Observable
public final class NewTask {
  /// What goes with the title when it's added (features/add.rs `Draft`).
  public struct Draft: Sendable {
    public struct Line: Hashable, Sendable, Identifiable {
      public let id: UUID
      public var text: String
      public var done = false
      public init(_ text: String) {
        id = UUID()
        self.text = text
      }
    }
    public var notes = ""
    public var checklist = false
    public var lines: [Line] = []
    /// Its title when only something else is written.
    public var unnamed = ""
    /// As `take` gave them.
    public var picks: JSON = .object([:])

    public init() {}

    /// Something is written besides a title (features/add.rs `filled`).
    public var filled: Bool {
      !notes.allSatisfy(\.isWhitespace)
        || checklist && lines.contains { !$0.text.allSatisfy(\.isWhitespace) }
    }

    var json: JSON {
      [
        "body": .string(notes), "checklistMode": .bool(checklist),
        "checklist": .array(lines.map { ["text": .string($0.text), "done": .bool($0.done)] }),
        "picks": picks, "unnamed": .string(unnamed),
      ]
    }
  }

  public enum Edit: Sendable {
    case when(WhenEdit)
    case tag(String, add: Bool)
    case priority(Int)

    var json: JSON {
      switch self {
      case .when(let edit): .object(edit.fields.merging(["pick": "when"]) { $1 })
      case .tag(let tag, let add): ["pick": "tag", "tag": .string(tag), "add": .bool(add)]
      case .priority(let level): ["pick": "priority", "priority": .int(Int64(level))]
      }
    }
  }

  /// Its dates, tags and priority, from the title and by hand.
  public private(set) var card: TaskCard?
  public private(set) var goes: String?
  /// What was read out of the title, and the title it was read from.
  public private(set) var read: (text: String, what: QuickAdd)?

  @ObservationIgnored private let session: Session
  @ObservationIgnored private let from: AddedFrom
  @ObservationIgnored private var title = ""
  @ObservationIgnored private var picks: JSON = .object([:])
  @ObservationIgnored private var last: Task<Void, Never>?

  public init(from: AddedFrom, _ session: Session) {
    self.from = from
    self.session = session
  }

  public func retitle(_ text: String) {
    title = text
    // Typed on before its turn came: only the newest is read.
    next { if $0.title == text { await $0.ask(nil) } }
  }

  public func pick(_ edit: Edit) { next { await $0.ask(edit) } }

  /// The picks go too: the next task starts with none. Returns those of this one, every tap before
  /// this answered.
  public func take() async -> JSON {
    var taken: JSON = .object([:])
    await next {
      taken = $0.picks
      $0.picks = .object([:])
      await $0.ask(nil)
    }.value
    return taken
  }

  /// After a failed add: what was taken, unless something new was picked.
  public func restore(_ taken: JSON) {
    next {
      if $0.picks == .object([:]) { $0.picks = taken }
      await $0.ask(nil)
    }
  }

  @discardableResult
  private func next(_ step: @escaping @MainActor (NewTask) async -> Void) -> Task<Void, Never> {
    let before = last
    let task = Task {
      await before?.value
      await step(self)
    }
    last = task
    return task
  }

  private func ask(_ edit: Edit?) async {
    let text = title
    guard let answer = await session.draftCard(text, from: from, picks: picks, edit: edit?.json)
    else { return }
    picks = answer.picks
    let blank = text.allSatisfy(\.isWhitespace)
    let what = blank ? nil : await session.preview(text, picked: answer.picked)
    card = answer.card
    goes = answer.goes
    read = what.map { (text, $0) }
  }
}
