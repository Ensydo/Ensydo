import Foundation
import Observation

/// Suggest steps under one task.
public enum StepDraft: Hashable, Sendable {
  case busy
  case asks(AskConsent)
  case steps([String])
  /// Nil: this device's store failed, nothing was sent.
  case failed(AskFailure?)
}

/// What the model's settings say under their buttons.
public enum AskStatus: Hashable, Sendable {
  case busy
  case saved(String)
  /// The list came back empty.
  case noModels
  case wrong(AskProblem)
  /// Nil: this device's store failed.
  case failed(AskFailure?)
}

/// Ask's model, Suggest steps and the conversation (`talk`): the core's `ask` feature decides
/// whether anything may go out, sends it to the model the person picked and keeps "What was sent";
/// this holds what the screens show and passes taps on.
///
/// Steps are drafts: a task gets none until the person keeps them. Everything here is gone with the
/// account (`detach`). What's typed or sent, keys above all, is never logged.
// @feature:ask.model-settings
@MainActor @Observable
public final class Ask {
  /// The model picked; nil until the core has said.
  public private(set) var setup: AskSetup?

  // What's picked and typed in the settings, saved or not.
  public private(set) var provider: AskProvider?
  public private(set) var base = ""
  public var model = ""
  /// Typed, not saved yet: never kept, logged or put into an error.
  public var key = ""

  /// The models the picked place offered, for the settings' list.
  public private(set) var models: [String] = []
  public private(set) var status: AskStatus?

  /// "What was sent", newest first; nil until asked for.
  public private(set) var sent: [AskEntry]?
  /// It couldn't be read: nothing goes out until it can be, or is cleared.
  public private(set) var sentFailed = false
  /// The entry opened, and its text (nil: on its way, empty: it's gone).
  public private(set) var opened: (entry: AskEntry, text: String?)?

  /// Steps were asked for with no model picked: the sheet that says so shows.
  public var needsSetup = false
  /// Suggest steps, by task.
  public private(set) var drafts: [String: StepDraft] = [:]

  /// The questions asked in Ask's sheet.
  @ObservationIgnored public private(set) lazy var talk = AskTalk(
    next: { [unowned self] in number() },
    event: { [unowned self] in event($0, $1) })

  /// The core's send while one is open.
  @ObservationIgnored private var sink: (([String: JSON]) -> Bool)?
  /// The requests under way: number → the task it suggests for, nil for the settings' list.
  @ObservationIgnored private var calls: [Int64: String?] = [:]
  @ObservationIgnored private var counted: Int64 = 0
  /// The place just saved, by name; blank while Remove is under way.
  @ObservationIgnored private var saving: String?

  init() {}

  func attach(_ send: @escaping ([String: JSON]) -> Bool) {
    sink = send
    _ = event("open")
  }

  /// The core closed (a log-out, another profile): nothing of the account stays.
  func detach() {
    sink = nil
    setup = nil
    (sent, sentFailed, opened) = (nil, false, nil)
    needsSetup = false
    drafts = [:]
    calls = [:]
    talk.clear()
    saving = nil
    clearForm()
    fill(nil, nil)
  }

  // MARK: Suggest steps

  // @feature:tasks.suggest-steps
  /// Suggests steps for a task: at most one request a task at a time.
  public func suggest(_ task: String) {
    guard !calls.values.contains(task) else { return }
    let call = begin(task)
    if event("steps", ["call": .int(call), "task": .string(task)]) {
      drafts[task] = .busy
    } else {
      calls[call] = nil
    }
  }

  /// The yes before the first request to a place: it's kept, then it's asked again.
  public func agree(_ task: String) {
    guard case .asks(let consent) = drafts[task] else { return }
    _ = event("agree", consent.yes)
    suggest(task)
  }

  /// One step of a task, or all of them, leave the draft; those are handed back, to be added.
  public func keep(_ task: String, _ at: Int? = nil) -> [String] {
    guard case .steps(let steps) = drafts[task] else { return [] }
    let kept = at.map { steps.indices.contains($0) ? [steps[$0]] : [] } ?? steps
    drop(task, at)
    return kept
  }

  /// Leaves out one step of a task; all (and what's under way) without one.
  public func drop(_ task: String, _ at: Int? = nil) {
    if let at, case .steps(var steps) = drafts[task] {
      if steps.indices.contains(at) { steps.remove(at: at) }
      if !steps.isEmpty {
        drafts[task] = .steps(steps)
        return
      }
    }
    drafts[task] = nil
    for (call, of) in calls where of == task { stop(call) }
  }

  // MARK: The settings

  /// Another place: its own address and suggested model, or what's saved for it. Nil: none.
  public func pick(_ provider: AskProvider?) {
    clearForm()
    fill(provider, setup?.choice.flatMap { $0.provider == provider ? $0 : nil })
  }

  /// Another address is another place: the list and the words were the last one's.
  public func address(_ typed: String) {
    if typed.trimmed != base.trimmed { clearForm() }
    base = typed
  }

  /// A key is kept for exactly the place in the form.
  public var keyKept: Bool {
    guard let setup, setup.key, let choice = setup.choice else { return false }
    return choice.provider == provider && choice.base == base.trimmed
  }

  /// Asks the place in the form for its models: no task goes along.
  public func loadModels() {
    guard let provider else { return }
    clearForm()
    let call = begin(nil)
    if event(
      "models",
      [
        "call": .int(call), "provider": .string(provider.rawValue), "base": .string(base.trimmed),
        "key": keyInput,
      ])
    {
      status = .busy
    } else {
      calls[call] = nil
    }
  }

  public func save() {
    guard let provider else { return }
    saving = provider.label
    _ = event(
      "choose",
      [
        "choice": [
          "provider": .string(provider.rawValue), "base": .string(base.trimmed),
          "model": .string(model.trimmed),
        ], "key": keyInput,
      ])
  }

  /// The settings were left: what was typed there and not saved, a key above all, is forgotten.
  public func leaveSettings() {
    clearForm()
    fill(setup?.choice?.provider, setup?.choice)
  }

  /// No model any more, and every key and every yes kept here forgotten.
  public func remove() {
    clearForm()
    saving = ""
    _ = event("remove")
  }

  private func fill(_ provider: AskProvider?, _ saved: AskChoice?) {
    self.provider = provider
    base = saved?.base ?? provider?.base ?? ""
    model = saved?.model ?? provider?.model ?? ""
    key = ""
  }

  private func clearForm() {
    for (call, task) in calls where task == nil { stop(call) }
    models = []
    status = nil
  }

  private var keyInput: JSON {
    key.trimmed.isEmpty ? ["kind": "kept"] : ["kind": "typed", "value": .string(key.trimmed)]
  }

  // MARK: What was sent

  // @feature:ask.sent-log
  public func loadSent() { _ = event("sent") }

  public func clearSent() {
    opened = nil
    _ = event("clearSent")
  }

  public func open(_ entry: AskEntry) {
    opened = (entry, nil)
    _ = event("sentRequest", ["slot": .int(entry.slot), "at": .int(entry.at)])
  }

  public func closeSent() { opened = nil }

  // MARK: The core

  func note(_ note: AskNote) {
    switch note {
    case .setup(let now, let problem, let failed): settled(now, problem, failed)
    case .ended(let call, let outcome):
      guard !talk.ended(call, outcome), let task = calls.removeValue(forKey: call) else { return }
      if let task { suggested(task, outcome) } else { listed(outcome) }
    case .sent(let entries, let failed):
      sentFailed = failed
      if !failed { sent = entries }
    case .request(let slot, let at, let text):
      if let entry = opened?.entry, entry.slot == slot, entry.at == at {
        opened = (entry, text ?? "")
      }
    }
  }

  private func settled(_ now: AskSetup, _ problem: AskProblem?, _ failed: Bool) {
    // (One that failed says nothing about what's set up.)
    let first = setup == nil
    let said = !failed && problem == nil
    if said { setup = now }
    let name = saving
    saving = nil
    // (Not after a yes to a request: what's being typed stays.)
    if said, first || name != nil { fill(now.choice?.provider, now.choice) }
    if let problem {
      status = .wrong(problem)
    } else if let name {
      if failed { status = .failed(nil) } else if !name.isEmpty { status = .saved(name) }
    }
  }

  private func suggested(_ task: String, _ outcome: AskOutcome?) {
    switch outcome {
    case .steps(let steps): drafts[task] = .steps(steps)
    case .needsConsent(let consent): drafts[task] = .asks(consent)
    case .failed(let failure): drafts[task] = .failed(failure)
    case .noModel:
      drafts[task] = nil
      needsSetup = true
    case .stopped, .gone: drafts[task] = nil
    default: drafts[task] = .failed(nil)
    }
  }

  private func listed(_ outcome: AskOutcome?) {
    switch outcome {
    case .models(let all):
      models = all
      if let first = all.first, !all.contains(model) { model = first }
      status = all.isEmpty ? .noModels : nil
    case .setup(let problem): status = .wrong(problem)
    case .failed(let failure): status = .failed(failure)
    case .stopped: status = nil
    default: status = .failed(nil)
    }
  }

  private func number() -> Int64 {
    counted += 1
    return counted
  }

  private func begin(_ task: String?) -> Int64 {
    let call = number()
    calls.updateValue(task, forKey: call)
    return call
  }

  private func stop(_ call: Int64) {
    calls.removeValue(forKey: call)
    _ = event("stop", ["call": .int(call)])
  }

  private func event(_ name: String, _ more: [String: JSON] = [:]) -> Bool {
    sink?(more.merging(["feature": "ask", "event": .string(name)]) { $1 }) ?? false
  }
}

extension String {
  fileprivate var trimmed: String { trimmingCharacters(in: .whitespacesAndNewlines) }
}
