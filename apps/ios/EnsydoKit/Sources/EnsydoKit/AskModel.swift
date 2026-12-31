import Foundation

/// Where Ask's model can run (the core's `Provider` has the same ids). Never on an Ensydo server.
public enum AskProvider: String, Sendable, CaseIterable, Identifiable {
  case anthropic, openai, mistral, ollama, lmstudio, other

  public var id: String { rawValue }

  /// Shown as it is: a product's name isn't translated (Other's is, on its row).
  public var label: String {
    switch self {
    case .anthropic: "Anthropic"
    case .openai: "OpenAI"
    case .mistral: "Mistral"
    case .ollama: "Ollama"
    case .lmstudio: "LM Studio"
    case .other: "Other"
    }
  }

  /// Its API; a home computer's and Other's can be changed (`editable`).
  public var base: String {
    switch self {
    case .anthropic: "https://api.anthropic.com"
    case .openai: "https://api.openai.com/v1"
    case .mistral: "https://api.mistral.ai/v1"
    case .ollama: "http://localhost:11434/v1"
    case .lmstudio: "http://localhost:1234/v1"
    case .other: ""
    }
  }

  /// Suggested while its list isn't loaded.
  public var model: String {
    switch self {
    case .anthropic: "claude-opus-5-5"
    case .mistral: "mistral-large-latest"
    default: ""
    }
  }

  public var needsKey: Bool { keysURL != nil }
  public var editable: Bool { !needsKey }

  /// Where to get a key.
  public var keysURL: URL? {
    switch self {
    case .anthropic: URL(string: "https://console.anthropic.com/settings/keys")
    case .openai: URL(string: "https://platform.openai.com/api-keys")
    case .mistral: URL(string: "https://console.mistral.ai/api-keys")
    default: nil
    }
  }
}

/// The model picked (the core's `Choice`).
public struct AskChoice: Hashable, Sendable {
  public let provider: AskProvider
  public let base: String
  public let model: String
  public var host: String { askHost(base) }
}

/// What's set up on this device: the choice (nil: nothing), and whether a key is kept for its place.
public struct AskSetup: Hashable, Sendable {
  public let choice: AskChoice?
  public let key: Bool
}

/// Why a model wasn't saved, or its list not asked for (the core's `Problem`).
public enum AskProblem: String, Sendable {
  case address, model, key
}

/// Why a request failed (the core's `FailureKind`), with the server's own words when it had any.
public struct AskFailure: Hashable, Sendable {
  public let kind: String
  public let message: String?

  /// For a list of models, which asks for none: "not found" is about the address then.
  public var ofList: AskFailure { kind == "model" ? .init(kind: "server", message: message) : self }
}

/// A list shared with others whose tasks go along.
public struct AskShared: Hashable, Sendable, Identifiable {
  public let id: String
  public let name: String
}

/// The place a person is asked about before the first request to it.
public struct AskConsent: Hashable, Sendable {
  public let provider: AskProvider
  public let base: String
  public let host: String
  /// Their own server, on `this` device, in the `network` or `elsewhere`; nil: someone else's.
  public let home: String?
  public let shared: [AskShared]
}

/// A list a suggested task goes into (the core's `InList`).
public struct AskInList: Hashable, Sendable {
  public let id: String
  public let name: String
  /// Others see what's in it.
  public var shared: Bool

  var json: JSON { ["id": .string(id), "name": .string(name), "shared": .bool(shared)] }
}

/// A task the answer is about (the core's `AboutTask`).
public struct AskAbout: Hashable, Sendable, Identifiable {
  public let id: String
  public let title: String
  public let list: String
}

/// A task the model suggests making (the core's `MadeTask`).
public struct AskMade: Hashable, Sendable {
  public let title: String
  /// Nil: the Inbox.
  public var list: AskInList?
  /// `YYYY-MM-DD`
  public let date: String?
  public let note: String?

  var json: JSON {
    ["title": .string(title), "list": list?.json ?? .null, "date": JSON(date), "note": JSON(note)]
  }
}

/// A date, maybe with a time (the core's `Due`): `YYYY-MM-DD`, `HH:MM`.
public struct AskDue: Hashable, Sendable {
  public let date: String
  public let time: String?
}

/// A field of a task with what it holds (the core's `Held`).
public enum AskHeld: Hashable, Sendable {
  case title(String)
  case done(Bool)
  case start(AskDue?)
  case deadline(AskDue?)
  case priority(Int)
  case tags([String])
  case list(AskInList)

  /// As the core names the field.
  public var id: String {
    switch self {
    case .title: "title"
    case .done: "done"
    case .start: "start"
    case .deadline: "deadline"
    case .priority: "priority"
    case .tags: "tags"
    case .list: "list"
    }
  }
}

/// One field, before → after (the core's `FieldChange`), ticked or not.
public struct AskFieldChange: Hashable, Sendable {
  public let before: AskHeld
  public let after: AskHeld
  public var on: Bool
  /// What's special about it.
  public let why: String?
  /// So many subtasks go along in a move.
  public let along: Int
  /// As the core wrote it: it goes back exactly so.
  let said: [String: JSON]

  var json: JSON { .object(said.merging(["on": .bool(on)]) { $1 }) }
}

/// A field the model asked for that isn't offered, and why (the core's `Left`).
public struct AskLeft: Hashable, Sendable {
  public let field: String
  public let why: String
}

/// A task with what would change (the core's `TaskChange`).
public struct AskTaskChange: Hashable, Sendable {
  public let id: String
  public let title: String
  /// The one it's in; nil: the task is gone.
  public let list: AskInList?
  /// The others who see it.
  public let people: [String]
  public var fields: [AskFieldChange]
  public var left: [AskLeft]

  /// With only what's ticked, as the core writes it.
  var json: JSON {
    [
      "id": .string(id), "title": .string(title), "list": list?.json ?? .null,
      "people": .array(people.map(JSON.string)),
      "fields": .array(fields.filter(\.on).map(\.json)),
    ]
  }
}

/// How a request ended (the core's `Outcome`).
public enum AskOutcome: Hashable, Sendable {
  /// In plain text, the tasks it's about, those to make and the ones to change, once picked, and
  /// how many more it wanted to change.
  public struct Answer: Hashable, Sendable {
    public let text: String
    public let tasks: [AskAbout]
    public internal(set) var make: [AskMade]
    public let change: [AskTaskChange]
    public let more: Int
  }

  case models([String])
  case steps([String])
  case answer(Answer)
  /// The ticked changes are written, but for so many moves.
  case changed(left: Int)
  /// Nothing was written: these tasks aren't as they were shown any more.
  case stale([AskTaskChange])
  /// The last change, as undoing it would put it back; no tasks: nothing to undo.
  case last(at: Int64, [AskTaskChange])
  case undone(left: Int)
  /// The first so many of the picked tasks were made: fewer when writing one failed.
  case made(Int)
  /// Nothing was made: others see what's in these lists by now, which wasn't said with their tasks.
  case nowShared([String])
  case needsConsent(AskConsent)
  case setup(AskProblem)
  case failed(AskFailure)
  case noModel
  case stopped
  case gone
}

/// One request of "What was sent" (the core's `Entry`).
public struct AskEntry: Hashable, Sendable, Identifiable {
  public let slot: Int64
  public let at: Int64
  public let provider: AskProvider?
  public let base: String
  public let model: String
  public var host: String { askHost(base) }
  public var id: String { "\(slot) \(at)" }
}

/// The core's word on Ask.
enum AskNote: Hashable, Sendable {
  /// `problem`: why nothing was saved; `failed`: this device's store didn't answer.
  case setup(AskSetup, problem: AskProblem?, failed: Bool)
  /// Without an outcome this device's store failed, and nothing was sent.
  case ended(Int64, AskOutcome?)
  case sent([AskEntry], failed: Bool)
  /// What went out in that slot at that time; nil: it's gone.
  case request(slot: Int64, at: Int64, text: String?)

  /// The `done` of an Ask call; nil for any other call.
  init?(_ call: JSON, failed: Bool) {
    switch call["call"]?.string {
    case "askSetup":
      self = .setup(
        AskSetup(choice: call["choice"].flatMap(AskChoice.init), key: call["key"]?.bool == true),
        problem: call["problem"]?.string.flatMap(AskProblem.init), failed: failed)
    case "ask":
      guard let number = call["asked"]?.int else { return nil }
      self = .ended(number, call["outcome"].flatMap(AskOutcome.init))
    case "askSent":
      self = .sent(call.all("entries", AskEntry.init), failed: failed)
    case "askRequest":
      guard let slot = call["slot"]?.int, let at = call["at"]?.int else { return nil }
      self = .request(slot: slot, at: at, text: call["prompt"]?.present.map(Self.sentText))
    default: return nil
    }
  }

  /// How an event ends that the core isn't given (it's closing): as when its store failed.
  init?(refused event: JSON) {
    switch event["event"]?.string {
    case "models", "steps", "question", "make", "change", "lastChange", "undoChange":
      guard let call = event["call"]?.int else { return nil }
      self = .ended(call, nil)
    case "sent", "clearSent": self = .sent([], failed: true)
    case "sentRequest":
      guard let slot = event["slot"]?.int, let at = event["at"]?.int else { return nil }
      self = .request(slot: slot, at: at, text: nil)
    case "open", "choose", "remove", "agree":
      self = .setup(AskSetup(choice: nil, key: false), problem: nil, failed: true)
    default: return nil
    }
  }

  /// A request as it went out: what the model is told, the conversation so far, the question.
  private static func sentText(_ o: JSON) -> String {
    let earlier = (o["earlier"]?.array ?? []).flatMap { [$0.words("question"), $0.words("answer")] }
    return ([o.words("system")] + earlier + [o.words("user")]).joined(separator: "\n\n")
  }
}

extension JSON {
  fileprivate func words(_ key: String) -> String { self[key]?.string ?? "" }
  fileprivate func number(_ key: String) -> Int { self[key]?.int.map(Int.init) ?? 0 }
  fileprivate func all<T>(_ key: String, _ read: (JSON) -> T?) -> [T] {
    (self[key]?.array ?? []).compactMap(read)
  }
}

extension AskChoice {
  init?(_ o: JSON) {
    guard let provider = o["provider"]?.string.flatMap(AskProvider.init) else { return nil }
    self.init(provider: provider, base: o.words("base"), model: o.words("model"))
  }
}

extension AskEntry {
  init?(_ o: JSON) {
    guard let slot = o["slot"]?.int, let at = o["at"]?.int else { return nil }
    self.init(
      slot: slot, at: at, provider: o["provider"]?.string.flatMap(AskProvider.init),
      base: o.words("base"), model: o.words("model"))
  }
}

extension AskInList {
  init?(_ o: JSON) {
    guard let id = o["id"]?.string else { return nil }
    self.init(id: id, name: o.words("name"), shared: o["shared"]?.bool == true)
  }
}

extension AskDue {
  init?(_ o: JSON) {
    guard let date = o["date"]?.string else { return nil }
    self.init(date: date, time: o["time"]?.string)
  }
}

extension AskHeld {
  init?(_ o: JSON) {
    let value = o["value"] ?? .null
    switch o["field"]?.string {
    case "title": self = .title(value.string ?? "")
    case "done": self = .done(value.bool == true)
    case "start": self = .start(AskDue(value))
    case "deadline": self = .deadline(AskDue(value))
    case "priority": self = .priority(value.int.map(Int.init) ?? 0)
    case "tags": self = .tags((value.array ?? []).compactMap(\.string))
    case "list":
      guard let list = AskInList(value) else { return nil }
      self = .list(list)
    default: return nil
    }
  }
}

extension AskFieldChange {
  init?(_ o: JSON) {
    guard case .object(let said) = o, let before = o["before"].flatMap(AskHeld.init),
      let after = o["after"].flatMap(AskHeld.init)
    else { return nil }
    self.init(
      before: before, after: after, on: o["on"]?.bool == true, why: o["why"]?.string,
      along: o.number("along"), said: said)
  }
}

extension AskTaskChange {
  init?(_ o: JSON) {
    guard let id = o["id"]?.string else { return nil }
    self.init(
      id: id, title: o.words("title"), list: o["list"].flatMap(AskInList.init),
      people: o.all("people", \.string), fields: o.all("fields", AskFieldChange.init),
      left: o.all("left") { AskLeft(field: $0.words("field"), why: $0.words("why")) })
  }
}

extension AskOutcome {
  init?(_ o: JSON) {
    switch o["outcome"]?.string {
    case "models": self = .models(o.all("models", \.string))
    case "steps": self = .steps(o.all("steps", \.string))
    case "answer":
      self = .answer(
        Answer(
          text: o.words("text"),
          tasks: o.all("tasks") {
            AskAbout(id: $0.words("id"), title: $0.words("title"), list: $0.words("list"))
          },
          make: o.all("make") {
            AskMade(
              title: $0.words("title"), list: $0["list"].flatMap(AskInList.init),
              date: $0["date"]?.string, note: $0["note"]?.string)
          },
          change: o.all("change", AskTaskChange.init), more: o.number("more")))
    case "changed": self = .changed(left: o.number("left"))
    case "stale": self = .stale(o.all("tasks", AskTaskChange.init))
    case "last": self = .last(at: o["at"]?.int ?? 0, o.all("tasks", AskTaskChange.init))
    case "undone": self = .undone(left: o.number("left"))
    case "made": self = .made(o["ids"]?.array?.count ?? 0)
    case "nowShared": self = .nowShared(o.all("lists", \.string))
    case "noModel": self = .noModel
    case "needsConsent":
      guard let provider = o["provider"]?.string.flatMap(AskProvider.init) else { return nil }
      self = .needsConsent(
        AskConsent(
          provider: provider, base: o.words("base"), host: o.words("host"), home: o["home"]?.string,
          shared: o.all("shared") { AskShared(id: $0.words("id"), name: $0.words("name")) }))
    case "setup":
      guard let problem = o["problem"]?.string.flatMap(AskProblem.init) else { return nil }
      self = .setup(problem)
    case "failed": self = .failed(AskFailure(kind: o.words("kind"), message: o["message"]?.string))
    case "stopped": self = .stopped
    case "gone": self = .gone
    default: return nil
    }
  }
}

/// An address's host and port, as the person is told it; the address itself where it isn't one.
public func askHost(_ base: String) -> String {
  let base = base.trimmingCharacters(in: .whitespacesAndNewlines)
  guard let at = URLComponents(string: base), let host = at.host, !host.isEmpty else { return base }
  return at.port.map { "\(host):\($0)" } ?? host
}
