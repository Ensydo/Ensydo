import Foundation
import Observation

/// The core's Get started: the first steps, how far they are and which comes next.
public struct StartScreen: Hashable, Sendable, Decodable {
  public struct Step: Hashable, Sendable, Decodable, Identifiable {
    /// `task`, `showcase`, `reminders`, `date`, `devices`, `backup`, `import`
    public let id: String
    /// `done`, `skipped`, `open`
    public let state: String
    public var isOpen: Bool { state == "open" }
  }
  public let steps: [Step]
  /// Done or skipped.
  public let done: Int
  public let open: Int
  /// The user put it away; the account's sheet still has it.
  public let hidden: Bool
  /// The first task was made: the steps begin with it.
  public let begun: Bool
  /// It's to be seen atop the Inbox and Today.
  public let shown: Bool
  /// The next step.
  public let card: String?
  /// The card asks for a backup now, once, whatever else is open.
  public let netDue: Bool
  public let tasks: Int64
  /// Done and not written down yet.
  public let fresh: [String]
  /// The newest open task without a date.
  public let dateTask: String?
}

/// Get started: the core's screen for what this phone is and has, followed as that changes. One for
/// the session, so the Inbox and Today show the same.
// @feature:onboarding.get-started
@MainActor
@Observable
public final class FirstSteps {
  public private(set) var screen: StartScreen?
  /// Something of it is atop the Inbox and Today.
  public var shows: Bool { screen?.shown == true && !waits() }
  /// The guide goes first.
  @ObservationIgnored var waits: @MainActor () -> Bool = { false }
  /// Folded into its row until the app starts again.
  public var folded = false
  /// The row opened, showing every step.
  public var expanded = false

  /// What the phone keeps for it, beside the profile's store. Nothing secret.
  struct Kept: Codable, Equatable {
    /// The account's data was here once: until then nothing shows, for it may all be done elsewhere.
    var synced: Bool?
    /// So many tasks there were when the backup was put off.
    var laterAt: Int64?
    /// The backup's turn out of order was taken.
    var netShown: Bool?
    /// When a profile without an account began.
    var since: Int64?
    /// A backup was made on this phone.
    var backedUp: Bool?
  }

  @ObservationIgnored private let hub: ScreenHub
  @ObservationIgnored private let send: (String, [String: JSON]) -> Void
  @ObservationIgnored private let toast: (Undoable) -> Void
  /// Asks iOS whether notifications may be shown; nil: they can't be turned on here.
  @ObservationIgnored private let allowed: ((_ asking: Bool) async -> Bool)?
  @ObservationIgnored private var file: URL?
  @ObservationIgnored private var kept = Kept()
  @ObservationIgnored private var local = false
  /// The profile began since the app started.
  @ObservationIgnored private var first = false
  @ObservationIgnored private var notifying = false
  @ObservationIgnored private var key: ScreenKey?
  @ObservationIgnored private var following: Task<Void, Never>?
  @ObservationIgnored private var recorded: [String] = []

  init(
    _ hub: ScreenHub, allowed: ((_ asking: Bool) async -> Bool)?,
    toast: @escaping (Undoable) -> Void, send: @escaping (String, [String: JSON]) -> Void
  ) {
    self.hub = hub
    self.allowed = allowed
    self.toast = toast
    self.send = send
  }

  // MARK: The session's

  /// A profile opened. `began`: it's a new one without an account.
  func begin(_ file: URL, local: Bool, began: Int64?) {
    self.file = file
    self.local = local
    kept =
      (try? Data(contentsOf: file)).flatMap { try? JSONDecoder().decode(Kept.self, from: $0) }
      ?? Kept()
    first = began != nil
    if let began { keep { $0.since = began } }
    follow()
    check()
  }

  func end() {
    following?.cancel()
    following = nil
    (file, key, screen) = (nil, nil, nil)
    (folded, expanded, first, notifying) = (false, false, false, false)
    kept = Kept()
    recorded = []
  }

  /// The account's data is here.
  func synced() {
    guard file != nil, !local, kept.synced != true else { return }
    keep { $0.synced = true }
    follow()
  }

  /// Whether notifications may be shown is asked again: they may have been allowed in Settings.
  func check() {
    guard let allowed, file != nil else { return }
    Task {
      let on = await allowed(false)
      if on != notifying, file != nil {
        notifying = on
        follow()
      }
    }
  }

  private func keep(_ change: (inout Kept) -> Void) {
    change(&kept)
    // Lost, a step comes back; no task hangs on it.
    if let file, let data = try? JSONEncoder().encode(kept) { try? data.write(to: file, options: .atomic) }
  }

  /// What the profile has is all here.
  var ready: Bool { local || kept.synced == true }

  private var device: ScreenKey {
    var offers = ["showcase", "date", "import"]
    if allowed != nil { offers.append("reminders") }
    if local { offers += ["backup", "devices"] }
    // Every field, as the core writes the key back: it names the screens that changed by it.
    return .start([
      "native": true, "local": .bool(local), "notifications": .bool(allowed != nil),
      "offers": .array(offers.map(JSON.string)), "ready": .bool(ready),
      "notificationsOn": .bool(notifying), "backups": .bool(kept.backedUp == true),
      "netShown": .bool(kept.netShown == true), "firstSession": .bool(first),
      "laterAt": kept.laterAt.map(JSON.int) ?? .null, "since": kept.since.map(JSON.int) ?? .null,
      "desktop": false, "extension": false, "mobile": .null, "sync": .bool(local), "blocked": false,
      "homeScreen": false,
    ])
  }

  private func follow() {
    let next = device
    guard next != key else { return }
    key = next
    following?.cancel()
    let model = ScreenModel<StartScreen>(next, hub)
    model.onModel = { [weak self] in self?.show($0) }
    following = Task { await model.run() }
  }

  private func show(_ next: StartScreen) {
    let before = screen
    screen = next
    if !next.fresh.isEmpty, next.fresh != recorded {
      recorded = next.fresh
      send("startDone", ["ids": .array(next.fresh.map(JSON.string))])
    }
    if let before, before.open > 0, next.open == 0, !next.hidden, !next.steps.isEmpty {
      toast(Undoable(kind: "startDone"))
    }
  }

  // MARK: What the user does

  public func skip(_ step: String) { send("startSkip", ["id": .string(step)]) }

  /// Just this device: the step about other devices is answered.
  public func onlyHere() { send("startDone", ["ids": .array([.string("devices")])]) }

  /// The backup asks again after a few more tasks.
  public func later() {
    guard let screen else { return }
    keep {
      $0.laterAt = screen.tasks
      $0.netShown = true
    }
    follow()
    toast(Undoable(kind: "startLater"))
  }

  /// The backup's turn out of order was seen: from the next start on it isn't due any more, while
  /// this one goes on showing it.
  public func sawNet() {
    if kept.netShown != true { keep { $0.netShown = true } }
  }

  /// A backup is where the user wants it.
  public func backedUp() {
    keep { $0.backedUp = true }
    follow()
  }

  /// `quietly`: without a word, for the demo.
  public func hide(quietly: Bool = false) {
    expanded = false
    send("startHide", ["hidden": true])
    if !quietly { toast(Undoable(kind: "startHidden")) }
  }

  /// The Undo of `hide`.
  func show() { send("startHide", ["hidden": false]) }

  /// The account sheet's: shown again if it was hidden, and opened.
  public func open() {
    if screen?.hidden == true { show() }
    folded = true
    expanded = true
  }

  /// iOS asks the user, if it never did. False: they aren't allowed.
  public func allowNotifications() async -> Bool {
    guard let allowed, await allowed(true) else { return false }
    notifying = true
    follow()
    return true
  }
}
