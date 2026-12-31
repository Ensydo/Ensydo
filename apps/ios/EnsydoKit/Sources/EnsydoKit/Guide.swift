import Foundation
import Observation

/// The core's guide for someone new: what the data says happened to its task.
struct GuideScreen: Decodable, Sendable {
  /// A fresh account: the guide starts.
  let begin: Bool?
  /// Sent back as it is.
  let next: JSON?
  /// It ended, here or on another device.
  let over: Bool?
  let task: Guide.About?
}

/// The guide for someone new: the first minutes as seven short bubbles on the real screens. The
/// core keeps where it stands and says where each step leads; this tells it what happened, and the
/// app draws the bubble at what's to be tapped.
// @feature:onboarding.guide
@MainActor
@Observable
public final class Guide {
  /// TRIAL.
  public static var trace: ((String) -> Void)?
  /// In the core's order.
  public enum Beat: String, CaseIterable, Sendable {
    case add, open, when, more, finish, routines, calendar
    public var number: Int { (Self.allCases.firstIndex(of: self) ?? 0) + 1 }
  }

  /// The task it's about.
  public struct About: Hashable, Sendable, Decodable {
    public let id: String
    public let listId: String
    /// Nil: the Inbox.
    public let listName: String?
    let dated: Bool?
    let repeats: Bool?
    public var isDated: Bool { dated == true }
    public var isRepeating: Bool { repeats == true }
  }

  /// Nil while it isn't running here.
  public private(set) var beat: Beat?
  public private(set) var taskId: String?
  public private(set) var task: About?
  /// A task was begun: the first bubble needn't welcome any more.
  public private(set) var welcomed = false
  public var running: Bool { beat != nil }
  /// Off, it never begins by itself; Help starts it all the same.
  @ObservationIgnored public var begins = true

  @ObservationIgnored private let hub: ScreenHub
  @ObservationIgnored private let send: (String, [String: JSON]) -> Void
  @ObservationIgnored private let toast: (Undoable) -> Void
  /// As the core gave it: its screen is asked for with it.
  @ObservationIgnored private var state: JSON?
  @ObservationIgnored private var ready = false
  @ObservationIgnored private var open = false
  @ObservationIgnored private var key: ScreenKey?
  @ObservationIgnored private var following: Task<Void, Never>?
  @ObservationIgnored private var stopping: Task<Void, Never>?
  /// The date button's bubble was on screen for this task: its card closed after that goes on.
  @ObservationIgnored private var sawWhen = false

  /// Before a first task from elsewhere stops it: one just added here moves it on first.
  static let patience = Duration.seconds(2)

  init(
    _ hub: ScreenHub, toast: @escaping (Undoable) -> Void,
    send: @escaping (String, [String: JSON]) -> Void
  ) {
    self.hub = hub
    self.toast = toast
    self.send = send
  }

  // MARK: The session's

  /// A profile opened. `ready`: what it has is all here, so nothing in it means it's new.
  func begin(ready: Bool) {
    open = true
    self.ready = ready
    send("load", [:])
  }

  func synced() {
    guard open, !ready else { return }
    ready = true
    follow()
  }

  func end() {
    following?.cancel()
    stopping?.cancel()
    (following, stopping, key, state) = (nil, nil, nil, nil)
    (beat, taskId, task) = (nil, nil, nil)
    (open, ready, welcomed, sawWhen) = (false, false, false, false)
  }

  /// Where the core says it stands now, and how it just ended.
  func answer(_ call: JSON) {
    guard open else { return }
    Self.trace?("answer \(call["state"]?["beat"]?.string ?? "none")")
    let next = call["state"]?.present
    let on = next?["beat"]?.string.flatMap(Beat.init)
    let about = next?["taskId"]?.string
    if about != taskId || on == nil { sawWhen = false }
    if let on, on != .add { welcomed = true }
    state = on == nil ? nil : next
    if beat != on { beat = on }
    if taskId != about { taskId = about }
    if task?.id != about { task = nil }
    follow()
    if let ended = call["ended"]?.present {
      let skipped = ended["skipped"]?.bool == true
      let kind = skipped ? "guideSkipped" : ended["away"]?.bool == true ? "guideDoneAway" : "guideDone"
      toast(Undoable(kind: kind, guide: skipped ? ended["undo"]?.present : nil))
    }
  }

  private func follow() {
    let next = ScreenKey.guide(state, ready: ready)
    guard next != key else { return }
    key = next
    following?.cancel()
    stopping?.cancel()
    let model = ScreenModel<GuideScreen>(next, hub)
    model.onModel = { [weak self] in self?.show($0) }
    following = Task { await model.run() }
  }

  private func show(_ screen: GuideScreen) {
    stopping?.cancel()
    if task != screen.task { task = screen.task }
    if screen.begin == true { return begins ? send("begin", [:]) : () }
    guard state != nil else { return }
    if screen.over == true { return send("load", [:]) }
    guard let step = screen.next else { return }
    guard step["type"] == "elsewhere" else { return send("step", ["step": step]) }
    stopping = Task { [weak self] in
      try? await Task.sleep(for: Self.patience)
      if !Task.isCancelled { self?.send("step", ["step": step]) }
    }
  }

  private func step(_ type: String, _ more: [String: JSON] = [:]) {
    Self.trace?("step \(type) running \(running)")
    guard running else { return }
    send("step", ["step": .object(more.merging(["type": .string(type)]) { $1 })])
  }

  /// A task was added here.
  func added(_ id: String) { if beat == .add { step("added", ["id": .string(id)]) } }
  /// Ticked off here. One that repeats stays open, so its data doesn't tell.
  func completed(_ ids: [String]) {
    if let taskId, ids.contains(taskId) { step("completed", ["id": .string(taskId)]) }
  }

  /// The Undo of a skip.
  func resume(_ undo: JSON) { send("resume", ["undo": undo]) }

  // MARK: What happens on screen

  /// A new task is being typed.
  public func typing() { if running { welcomed = true } }
  public func opened(_ id: String) { step("opened", ["id": .string(id)]) }
  public func closed(_ id: String) {
    if id == taskId { step("closed", ["saw": .bool(sawWhen)]) }
    guard Self.trace != nil else { return }
    Task {
      try? await Task.sleep(for: .seconds(1))
      send("resume", ["undo": ["state": ["beat": "open", "taskId": .string(id)]]])
    }
  }
  /// The bubble at the date button is up.
  public func showedWhen() { sawWhen = true }
  /// Got it, or a tap on what the bubble of `beat` points at.
  public func ok(_ beat: Beat) { step("ok", ["beat": .string(beat.rawValue)]) }
  /// Routines or the calendar is on screen.
  public func went() { if beat == .routines || beat == .calendar { step("went") } }
  public func skip() { step("skip") }
  /// Help's: from the start, on a new task.
  public func restart() {
    welcomed = false
    send("restart", [:])
  }
}

// MARK: The bubbles

extension Guide {
  /// What a bubble can point at.
  public enum Mark: Hashable, Sendable {
    case plus, row, check, when, more, routines, browse, calendar
  }

  public struct Bubble: Hashable, Sendable {
    public enum Says: Sendable {
      case welcome, add, open, when, whenUndated, more, finish, finishRepeating, routines, calendar
      case browse, lost
    }
    public enum Button: Sendable { case ok, notYet, show, none }
    public let beat: Beat
    /// Nil: low in the middle.
    public let mark: Mark?
    public let says: Says
    public var button = Button.none
    /// One that says something else at the same place is no new one.
    public var key: String { "\(beat) \(mark.map { "\($0)" } ?? "") \(says == .lost)" }
  }

  /// How long what it points at has been out of sight: `no` may be on its way.
  public enum Missing: Sendable { case no, away, lost }

  /// The bubble on the pages, with `marks` in sight; nil: none now.
  public func bubble(_ marks: Set<Mark>, missing: Missing = .no, browsing: Bool = false) -> Bubble? {
    guard let beat else { return nil }
    switch beat {
    case .add:
      return marks.contains(.plus)
        ? .init(beat: beat, mark: .plus, says: welcomed ? .add : .welcome) : nil
    // `when` and `more`: their buttons are on its card, so it's opened again.
    case .open, .when, .more: return onRow(.row, .open, .none)
    case .finish: return onRow(.check, task?.isRepeating == true ? .finishRepeating : .finish, .notYet)
    case .routines: return inBar(.routines, .routines)
    case .calendar:
      if browsing { return inBar(.calendar, .calendar) }
      return marks.contains(.browse) ? .init(beat: beat, mark: .browse, says: .browse) : inBar(.calendar, .calendar)
    }

    func onRow(_ mark: Mark, _ says: Bubble.Says, _ button: Bubble.Button) -> Bubble? {
      if marks.contains(mark) { return .init(beat: beat, mark: mark, says: says, button: button) }
      return missing == .no || task == nil
        ? nil : .init(beat: beat, mark: nil, says: .lost, button: .show)
    }
    func inBar(_ mark: Mark, _ says: Bubble.Says) -> Bubble? {
      if marks.contains(mark) { return .init(beat: beat, mark: mark, says: says, button: .ok) }
      return missing == .lost ? .init(beat: beat, mark: nil, says: says, button: .ok) : nil
    }
  }

  /// The bubble on the open card of `task`.
  public func bubble(card id: String, _ marks: Set<Mark>, missing: Missing = .no) -> Bubble? {
    guard id == taskId, let beat, beat == .when || beat == .more else { return nil }
    let mark = beat == .when ? Mark.when : .more
    let says: Bubble.Says = beat == .more ? .more : task?.isDated == true ? .when : .whenUndated
    if marks.contains(mark) { return .init(beat: beat, mark: mark, says: says, button: .ok) }
    return missing == .lost ? .init(beat: beat, mark: nil, says: says, button: .ok) : nil
  }
}
