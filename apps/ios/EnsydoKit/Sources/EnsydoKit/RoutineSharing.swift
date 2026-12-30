import Foundation
import Observation

/// A routine's Share, "With people" (crates/ensydo-core/src/screens/routine_share.rs): who's
/// offered and ticked, what Share does then, and what the button says.
public struct RoutineShare: Hashable, Sendable, Decodable {
  /// Someone ticked: one offered, by id, or an address.
  public struct Pick: Hashable, Sendable, Decodable {
    public let id: String?
    public let email: String?
    /// Sees it without doing it.
    public var watches: Bool

    init(id: String? = nil, email: String? = nil, watches: Bool = false) {
      self.id = id
      self.email = email
      self.watches = watches
    }

    private enum Keys: String, CodingKey { case id, email, watches }
    public init(from decoder: any Decoder) throws {
      let c = try decoder.container(keyedBy: Keys.self)
      id = try c.decodeIfPresent(String.self, forKey: .id)
      email = try c.decodeIfPresent(String.self, forKey: .email)
      watches = try c.decodeIfPresent(Bool.self, forKey: .watches) ?? false
    }

    /// Whoever it is, doing it or watching.
    func same(_ other: Self) -> Bool { id == other.id && email == other.email }

    /// As the core writes it, which is how a screen's changes are matched: nothing for none.
    var json: JSON {
      var fields: [String: JSON] = [:]
      if let id { fields["id"] = .string(id) }
      if let email { fields["email"] = .string(email) }
      if watches { fields["watches"] = true }
      return .object(fields)
    }
  }
  public struct Person: Hashable, Sendable, Decodable, Identifiable {
    public let id: String
    /// Empty when they share no profile.
    public let name: String
    public let email: String?
    public let avatar: Avatar
    public let ticked: Bool
    public let watches: Bool
    /// In the routine's list now.
    public let inList: Bool
    /// An address, invited by email.
    public let byEmail: Bool
    public let pick: Pick
  }
  public enum Way: String, Sendable, Decodable { case people, list }
  public enum Action: Hashable, Sendable, Decodable {
    case save
    /// The name of the one, if it's only one.
    case shareWith(Int, String?)
    /// The list's name; nil: Only me.
    case moveTo(String?)
    /// There's nothing to do yet.
    case share

    private enum Keys: String, CodingKey { case action, count, name, list, listName }
    public init(from decoder: any Decoder) throws {
      let c = try decoder.container(keyedBy: Keys.self)
      self =
        switch try c.decode(String.self, forKey: .action) {
        case "save": .save
        case "shareWith":
          .shareWith(
            try c.decode(Int.self, forKey: .count), try c.decodeIfPresent(String.self, forKey: .name))
        case "moveTo":
          .moveTo(
            try c.decodeIfPresent(String.self, forKey: .list) == nil
              ? nil : try c.decodeIfPresent(String.self, forKey: .listName) ?? "")
        default: .share
        }
    }
  }
  /// Everyone added to all of the list it's in, instead of a list of its own.
  public struct Widen: Hashable, Sendable, Decodable {
    public let listName: String
    public let names: [String]
  }
  /// A sentence of what Share does; the app has the words.
  public struct Note: Hashable, Sendable, Decodable {
    public enum Part: String, Sendable, Decodable {
      case loses, leaves, roleMoves, notInOne, notInMany, ownList, sees, seesNobody, doesNow
      case yours, stays, prefs, out, watch
    }
    public let part: Part
    public let names: [String]?
    /// The routine's, or in `notInOne` the person's.
    public let name: String?
    public let list: String?
    public let category: String?

    /// Said first, and stronger.
    public var leads: Bool {
      switch part {
      case .loses, .notInOne, .notInMany, .sees, .seesNobody, .doesNow: true
      default: false
      }
    }
  }

  public let id: String
  public let name: String
  /// The list its people are marked with: one of the user's, not one made for the routine.
  public let via: String?
  public let people: [Person]
  public let picks: [Pick]
  /// Who gets an email.
  public let byEmail: [String]
  public let opens: Way
  /// Who's in its list is known, asked of the server: ticking starts from them.
  public let ready: Bool
  public let mode: RoutineEditor.Page.Mode
  /// It ends up in a list: whose check-ins count is asked.
  public let inList: Bool
  public let widen: Widen?
  public let note: [Note]?
  /// What those who only watch can see.
  public let watchNote: [Note]?
  public let action: Action
  public let canShare: Bool
}

/// What Share asks before one of its invitations goes out.
public struct RoutineShareAsk: Hashable, Sendable, Identifiable {
  public let id = UUID()
  public let question: Inviting.Question
  /// Goes back to the core as it came.
  let json: JSON

  init?(_ json: JSON) {
    guard let email = json["email"]?.string else { return nil }
    switch json["ask"]?.string {
    case "keyChanged":
      guard let fingerprint = json["fingerprint"]?.string, !fingerprint.isEmpty else { return nil }
      question = .keyChanged(email: email, fingerprint: fingerprint)
    case "noAccount":
      question = .noAccount(
        email: email,
        mode: json["invites"]?.string.flatMap(Inviting.Mode.init) ?? .unknown,
        discovery: json["discovery"]?.bool ?? true)
    default: return nil
    }
    self.json = json
  }
}

/// How a routine's Share, or an answer to what it asked, ended.
struct RoutineShareEnd {
  let says: Undoable?
  let asks: [RoutineShareAsk]

  init?(call: JSON) {
    guard ["routineShared", "routineAnswered"].contains(call["call"]?.string) else { return nil }
    let asked = call["asks"]?.array ?? []
    asks = asked.compactMap(RoutineShareAsk.init)
    let toast = call["toast"]
    switch toast?["toast"]?.string {
    // One that can't be asked wasn't invited either.
    case _ where asks.count < asked.count, "failed": says = Undoable(kind: "routineInviteFailed")
    case "invited":
      says = Undoable(
        kind: "routineInvited", list: toast?["listName"]?.string ?? "",
        names: toast?["names"]?.array?.compactMap(\.string) ?? [])
    case "moved":
      says = Undoable(
        kind: "routineMoved", name: toast?["name"]?.string, list: toast?["listName"]?.string)
    default: says = nil
    }
  }
}

/// The Share sheet: each change goes to the core with who's ticked and comes back as the next
/// sheet. What was shown last stays meanwhile, and Share waits for the sheet of what's picked.
@MainActor
@Observable
public final class RoutineSharing {
  private var model: ScreenModel<RoutineShare>
  /// What was read last.
  private var last: RoutineShare?
  /// Nil: as it opened.
  private var picks: [RoutineShare.Pick]?
  private var mode: RoutineEditor.Page.Mode?

  @ObservationIgnored private let id: String
  @ObservationIgnored private let session: Session
  @ObservationIgnored private var running: Task<Void, Never>?
  /// The sheet as it opened, kept on show beside the one of what's picked: the core forgets who's
  /// in the lists once no screen needs them, and would ask the server again at every tick.
  @ObservationIgnored private var kept: (key: String, watcher: UUID)?

  public init(_ id: String, _ session: Session) {
    self.id = id
    self.session = session
    model = ScreenModel(.routineShare(id), session.hub)
  }

  public var sheet: RoutineShare? { model.shown.model ?? last }
  /// The sheet is the one of what's picked now.
  public var current: Bool { model.shown.model != nil }
  /// Someone else's, or gone.
  public var missing: Bool { if case .missing = model.shown { true } else { false } }
  /// Before, whoever is ticked would be instead of those it's shared with, not beside them.
  public var ready: Bool { sheet?.ready == true }
  public var canShare: Bool { model.shown.model?.canShare == true }

  public func start() {
    guard running == nil else { return }
    let key = ScreenKey.routineShare(id).json.text
    kept = (key, session.hub.watch(key) {})
    run()
  }

  public func stop() {
    running?.cancel()
    running = nil
    if let kept { session.hub.unwatch(kept.key, kept.watcher) }
    kept = nil
  }

  /// As picked, also while the core works out the sheet for it.
  private var now: [RoutineShare.Pick] { model.shown.model?.picks ?? picks ?? last?.picks ?? [] }

  public func ticked(_ who: RoutineShare.Person) -> Bool { now.contains { $0.same(who.pick) } }
  public func watches(_ who: RoutineShare.Person) -> Bool {
    now.first { $0.same(who.pick) }?.watches ?? false
  }

  public func tick(_ who: RoutineShare.Person) {
    guard ready else { return }
    let rest = now.filter { !$0.same(who.pick) }
    pick(ticked(who) ? rest : rest + [who.pick])
  }

  public func set(_ who: RoutineShare.Person, watches: Bool) {
    guard ready, ticked(who), self.watches(who) != watches else { return }
    pick(
      now.map {
        guard $0.same(who.pick) else { return $0 }
        var one = $0
        one.watches = watches
        return one
      })
  }

  /// Someone new, by their address.
  public func add(_ typed: String) {
    let email = typed.trimmingCharacters(in: .whitespacesAndNewlines)
    guard ready, !email.isEmpty else { return }
    pick(now + [.init(email: email)])
  }

  public func count(_ mode: RoutineEditor.Page.Mode) {
    guard ready, mode != self.mode ?? sheet?.mode else { return }
    picks = now
    self.mode = mode
    run()
  }

  private func pick(_ picks: [RoutineShare.Pick]) {
    self.picks = picks
    run()
  }

  private func run() {
    if let now = model.shown.model { last = now }
    running?.cancel()
    let model = ScreenModel<RoutineShare>(.routineShare(id, picks, mode), session.hub)
    self.model = model
    running = Task { await model.run() }
  }

  /// Shares it as the sheet says; `widen`: with them in all of its list instead. False while
  /// there's nothing to do.
  @discardableResult
  public func share(widen: Bool = false) -> Bool {
    guard let sheet = model.shown.model, sheet.canShare, !widen || sheet.widen != nil else {
      return false
    }
    session.shareRoutine(id, sheet.picks, sheet.mode, widen: widen)
    return true
  }
}
