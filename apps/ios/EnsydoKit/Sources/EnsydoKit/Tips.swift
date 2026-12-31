import Foundation
import Observation

/// Now and then a tip on a faster way, once the slow one was used a few times, and what a checklist
/// and a subtask are where one is first started. The core counts, keeps what's seen on every device
/// and says what may show; the app draws it once the screen is calm.
// @feature:onboarding.tips
@MainActor
@Observable
public final class Tips {
  /// The core's that this app has something to say on: its + isn't dragged into a list, its tab bar
  /// has no menus to slide through, and it has no jump menu.
  public enum Tip: String, Sendable { case swipe }
  /// Said under the first one's field.
  public enum Explained: String, Sendable {
    case checklist = "explain-checklist"
    case subtask = "explain-subtask"
  }

  /// May show now, once its place is on a calm screen.
  public var next: Tip? { allowed ? due : nil }
  public private(set) var explaining: Explained?

  /// The plus's own, which no bubble says.
  @ObservationIgnored public private(set) lazy var plus = PlusDemo()

  private var due: Tip?
  private var allowed = false
  /// Asked about, while its card is open.
  @ObservationIgnored private var asked: Explained?
  /// Learned since the start: told once, not on each swipe.
  private var told: Set<String> = []
  @ObservationIgnored private var open = false
  @ObservationIgnored private let send: (String, [String: JSON]) -> Void

  init(send: @escaping (String, [String: JSON]) -> Void) { self.send = send }

  // MARK: The session's

  /// A profile opened: counts the start.
  func begin() {
    open = true
    send("start", [:])
  }

  func end() {
    open = false
    (due, allowed, explaining, asked) = (nil, false, nil, nil)
    told = []
  }

  func answer(_ call: JSON) {
    guard open else { return }
    due = call["due"]?.array?.lazy.compactMap { $0.string.flatMap(Tip.init) }
      .first { !told.contains($0.rawValue) }
    allowed = call["allowed"]?.bool ?? false
    if let asked, call["explain"]?.string == asked.rawValue {
      explaining = asked
      self.asked = nil
    }
  }

  // MARK: The app's

  /// The settings changed, here or on another device, or a day may have passed: asked anew.
  public func again() { tell("settings") }

  /// The slow way was used once more.
  public func slow(_ tip: Tip) {
    if due != tip, !told.contains(tip.rawValue) { tell("slow", tip.rawValue) }
  }

  /// The fast way was used, or Got it: never again, on any device.
  public func learned(_ tip: Tip) {
    if due == tip { due = nil }
    learned(tip.rawValue)
  }

  /// The plus was dragged into a list: the other devices needn't say so either.
  public func draggedPlus() {
    plus.finish()
    if !told.contains("add-drag") { learned("add-drag") }
  }

  public func isLearned(_ tip: Tip) -> Bool { told.contains(tip.rawValue) }

  /// Its bubble is up.
  public func shown(_ tip: Tip) {
    due = nil
    tell("shown", tip.rawValue)
  }

  /// Put away without Got it: it comes again on a later start.
  public func hidden(_ tip: Tip) {
    if !told.contains(tip.rawValue) { tell("hidden", tip.rawValue) }
  }

  /// A checklist or a subtask was started on this task; the core says whether it's the first.
  public func explain(_ what: Explained, on task: String) {
    guard explaining == nil, !told.contains(what.rawValue) else { return }
    asked = what
    tell("explain", what.rawValue, ["task": .string(task)])
  }

  /// Got it, or not (its card closed).
  public func explained(_ understood: Bool) {
    asked = nil
    guard let what = explaining else { return }
    explaining = nil
    if understood { learned(what.rawValue) } else { tell("hidden", what.rawValue) }
  }

  /// Settings › Help's Show all tips again.
  public func reset() {
    told = []
    explaining = nil
    tell("reset")
  }

  private func learned(_ id: String) {
    if open, told.insert(id).inserted { tell("learned", id) }
  }

  private func tell(_ event: String, _ id: String? = nil, _ more: [String: JSON] = [:]) {
    guard open else { return }
    send(event, id.map { more.merging(["id": .string($0)]) { $1 } } ?? more)
  }
}
