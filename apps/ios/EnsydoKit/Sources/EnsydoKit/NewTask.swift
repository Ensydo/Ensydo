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

/// A new task's notes and checklist as its button leaves them (screens/draft_card.rs).
struct DraftChecklist: Sendable, Decodable {
  struct Line: Sendable, Decodable {
    let text: String
    let done: Bool
  }
  let body: String
  let checklist: [Line]
}

/// A new task's card before it's added: its title as typed, and what's picked on it by hand (a
/// date, tags, a priority). The core reads the one and keeps the other; this holds its answers and
/// asks one thing at a time, so a tap starts from the one before it.
@MainActor
@Observable
public final class NewTask {
  /// What goes with the title when it's added (features/add.rs `Draft`).
  public struct Draft: Hashable, Sendable {
    public struct Line: Hashable, Sendable, Identifiable {
      public let id: UUID
      public var text: String
      public var done = false
      public init(_ text: String) {
        id = UUID()
        self.text = text
      }
      init(_ line: DraftChecklist.Line) {
        self.init(line.text)
        done = line.done
      }
    }
    public var notes = ""
    public var checklist = false
    public var lines: [Line] = []
    /// Its title when only something else is written.
    public var unnamed = ""
    /// As `take` gave them.
    public var picks: JSON = .object([:])
    /// The words of its title that stay words (`NewTask.asText`).
    public var asText: [String] = []
    /// Attached once it's added, taken for `Files.Purpose.newTask`.
    public var files: [Picked] = []

    public init() {}

    /// Something is written besides a title (features/add.rs `filled`).
    public var filled: Bool {
      !notes.allSatisfy(\.isWhitespace) || !files.isEmpty
        || checklist && lines.contains { !$0.text.allSatisfy(\.isWhitespace) }
    }

    var linesJSON: JSON {
      .array(lines.map { ["text": .string($0.text), "done": .bool($0.done)] })
    }

    var json: JSON {
      [
        "body": .string(notes), "checklistMode": .bool(checklist),
        "checklist": linesJSON,
        "picks": picks, "unnamed": .string(unnamed), "files": .int(Int64(files.count)),
      ]
    }
  }

  public enum Edit: Sendable {
    case when(WhenEdit)
    case tag(String, add: Bool)
    case priority(Int)
    /// Nil: to nobody.
    case assignee(String?)

    var json: JSON {
      switch self {
      case .when(let edit): .object(edit.fields.merging(["pick": "when"]) { $1 })
      case .tag(let tag, let add): ["pick": "tag", "tag": .string(tag), "add": .bool(add)]
      case .priority(let level): ["pick": "priority", "priority": .int(Int64(level))]
      case .assignee(let user): ["pick": "assignee", "assignee": JSON(user)]
      }
    }
  }

  /// Its dates, tags and priority, from the title and by hand.
  public private(set) var card: TaskCard?
  public private(set) var goes: String?
  /// What was read out of the title, and the title it was read from.
  public private(set) var read: (text: String, what: QuickAdd)?
  /// Those that go with it once it's added, in the order picked; the card shows them.
  public private(set) var files: [Picked] = []

  /// Words read as a date or a deadline that are to stay words, in lower case as the core reads
  /// them.
  @ObservationIgnored private var asText: [String] = []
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

  // @feature:tasks.add-card-picks
  public func add(_ picked: [Picked]) {
    files += picked
    next { await $0.ask(nil) }
  }

  /// Taken off again: the one it was, for whoever lets it go.
  public func remove(_ file: String) -> Picked? {
    guard let at = files.firstIndex(where: { $0.id == file }) else { return nil }
    defer { next { await $0.ask(nil) } }
    return files.remove(at: at)
  }

  /// A picture's edited one takes its place; until that's no longer said, Undo brings it back.
  // @feature:attachments.edit-picture
  public func swap(_ file: String, for edited: Picked) {
    // Taken off, or added with the task, while it was saved: it's a file of its own.
    guard let at = files.firstIndex(where: { $0.id == file }) else { return add([edited]) }
    let old = files[at]
    files[at] = edited
    session.newTask = self
    session.say(Undoable(lost: .staged(old, edited: edited)))
    next { await $0.ask(nil) }
  }

  func putBack(_ old: Picked, for edited: Picked) {
    guard let at = files.firstIndex(of: edited) else { return }
    files[at] = old
    session.files.letGo([edited])
    next { await $0.ask(nil) }
  }

  /// It's going, added or kept: the edited pictures go with it.
  private func settle() {
    if let done = session.undoable, case .staged = done.lost { session.forget(done) }
  }

  /// All of them, for the task being added: the next one starts without. `take` shows it.
  public func takeFiles() -> [Picked] {
    defer { files = [] }
    settle()
    return files
  }

  /// A tap on a mark: its words stay in the title and mean nothing.
  public func keep(asText words: String) {
    let words = words.lowercased()
    next {
      guard !$0.asText.contains(words) else { return }
      $0.asText.append(words)
      await $0.ask(nil)
    }
  }

  /// The checklist button: on, the notes' checkbox lines become the checklist's; off, its lines go
  /// to the notes, so nothing written is lost. Nil when the core can't say.
  public func switched(_ draft: Draft) async -> Draft? {
    let input: JSON = [
      "on": .bool(!draft.checklist), "body": .string(draft.notes), "checklist": draft.linesJSON,
    ]
    guard let answer = await session.draftChecklist(input) else { return nil }
    var next = draft
    next.checklist.toggle()
    next.notes = answer.body
    // The lines that were there stay the same ones.
    let had = next.checklist ? draft.lines : []
    next.lines = had + answer.checklist.dropFirst(had.count).map(Draft.Line.init)
    return next
  }

  /// The picks go too, and what stays words: the next task starts with none. Puts those of this
  /// one into `draft`, every tap before this answered.
  public func take(_ draft: Draft) async -> Draft {
    settle()
    var taken = draft
    await next {
      taken.picks = $0.picks
      taken.asText = $0.asText
      $0.picks = .object([:])
      $0.asText = []
      await $0.ask(nil)
    }.value
    return taken
  }

  /// After a failed add: what was taken, but for what was picked anew since.
  public func restore(_ taken: Draft) {
    files = taken.files + files.filter { !taken.files.contains($0) }
    next {
      $0.asText = taken.asText + $0.asText.filter { !taken.asText.contains($0) }
      if case .object(let old) = taken.picks, case .object(let new) = $0.picks {
        var both = old.merging(new) { $1 }
        // Several can be on: the new ones join the old.
        if let was = old["tags"]?.array, let tags = new["tags"]?.array {
          let there = Set(was.map { $0.string?.lowercased() })
          both["tags"] = .array(was + tags.filter { !there.contains($0.string?.lowercased()) })
        }
        $0.picks = .object(both)
      }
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
    guard let answer = await session.draftCard(
      text, asText: asText, from: from, picks: picks, files: files, edit: edit?.json)
    else { return }
    picks = answer.picks
    let blank = text.allSatisfy(\.isWhitespace)
    let what = blank ? nil : await session.preview(text, asText: asText, picked: answer.picked)
    card = answer.card
    goes = answer.goes
    read = what.map { (text, $0) }
  }
}
