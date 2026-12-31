import Foundation
import Observation

// Who's in a shared list, its link and the invitations to others, as the core has them
// (screens/members.rs, share_link.rs, invitations.rs), and the user's side of its sharing flows.
// What a flow does, keys above all, is the core's; here is only what's asked and answered.

/// How a screen's rows, which come from the server, stand.
public enum Fetch: String, Sendable, Decodable { case loading, ready, refreshing, failed }

public struct Members: Hashable, Sendable, Decodable {
  public enum Role: String, Sendable, Decodable { case owner, editor, viewer, invited, invitedToWatch }
  public struct Person: Hashable, Sendable, Decodable, Identifiable {
    public let id: String
    /// Empty: the app words it.
    public let name: String
    public let email: String?
    public let me: Bool
    /// An AI app's own account.
    public let agent: Bool
    public let role: Role
    public let invited: Bool
    public let canMakeOwner: Bool
    public let canRemove: Bool
    /// The user says whether they change the list or only look at it.
    public let canSetRole: Bool?
    public let avatar: Avatar
    public let fingerprint: String
    public let keyChanged: Bool

    /// They only look at it, or will once they join.
    public var looks: Bool { role == .viewer || role == .invitedToWatch }
  }
  /// Invited by email, without an account yet.
  public struct Pending: Hashable, Sendable, Decodable, Identifiable {
    public let id: String
    public let email: String
    /// `admin`: the server's admin was asked to invite them.
    public let via: String?
    public let canWithdraw: Bool
    /// They'll only look at it.
    public let looks: Bool?
    public let canSetRole: Bool?
  }
  public let list: String
  public let fetch: Fetch
  public let canInvite: Bool
  public let canLeave: Bool
  public let watching: Bool
  /// It holds routines: who may only look at it watches them.
  public let routine: Bool?
  public let ownerName: String?
  public let people: [Person]
  public let pending: [Pending]
  /// Whom its tasks can be given to: its members, not those only invited.
  public let assignees: [Person]
  /// It's shared: its tasks can be assigned.
  public let canAssign: Bool
  /// Its tasks can be followed.
  public let canFollow: Bool
}

/// Whom a list's tasks can be assigned to.
@MainActor
@Observable
public final class Assignees {
  public private(set) var list: String?
  /// Empty while the list isn't shared.
  public private(set) var people: [Members.Person] = []
  /// Its list is shared: a task in it can be followed, also by who may only comment.
  public private(set) var canFollow = false
  @ObservationIgnored private let hub: ScreenHub

  public init(_ hub: ScreenHub) { self.hub = hub }

  /// Until it's cancelled: in a `.task(id:)` of the list.
  public func run(_ list: String?) async {
    if self.list != list { (people, canFollow) = ([], false) }
    self.list = list
    guard let list else { return }
    let screen = ScreenModel<Members>(.page(.members(list)), hub)
    screen.onModel = { [weak self] in
      guard self?.list == list else { return }
      self?.people = $0.canAssign ? $0.assignees : []
      self?.canFollow = $0.canFollow
    }
    screen.onMissing = { [weak self] in
      guard let self, self.list == list else { return }
      (people, canFollow) = ([], false)
    }
    await screen.run()
  }
}

/// "Anyone with the link". Its address opens the list: never logged nor kept.
public struct ShareLink: Hashable, Sendable, Decodable {
  public enum Layout: String, Sendable, Decodable { case list, board }
  public struct Link: Hashable, Sendable, Decodable, CustomStringConvertible,
    CustomDebugStringConvertible
  {
    public let on: Bool
    public let url: String?
    public let expiresAt: String?
    public let opens: Int?
    public let lastOpenedAt: String?
    public let layout: Layout?

    /// Without the address, wherever it's printed.
    public var description: String { "Link(on: \(on))" }
    public var debugDescription: String { description }
  }
  public let list: String
  public let fetch: Fetch
  public let offline: Bool
  public let owner: Bool
  public let link: Link
}

public struct Invitations: Hashable, Sendable, Decodable {
  public enum Kind: String, Sendable, Decodable { case list, look, watch, routine }
  public struct Invitation: Hashable, Sendable, Decodable, Identifiable {
    public let shareId: String
    public let spaceId: String
    /// The list's name; nil when it can't be read.
    public let list: String?
    public let kind: Kind
    public let name: String
    public let email: String?
    /// Said beside the name.
    public let shownEmail: String?
    public let avatar: Avatar
    public let fingerprint: String
    public let keyChanged: Bool
    public let canAccept: Bool
    public let opensRoutines: Bool
    public var id: String { shareId }
  }
  /// Somebody wants to share a list, on a server that doesn't look people up: the invitation comes
  /// after a yes.
  public struct Request: Hashable, Sendable, Decodable, Identifiable {
    public let requestId: String
    public let spaceId: String
    public let fromId: String
    public let name: String
    public let email: String?
    public let avatar: Avatar
    /// Empty: it can't be accepted yet, as nobody could compare it.
    public let fingerprint: String
    public let keyChanged: Bool
    /// Said yes: their invitation is on its way.
    public let accepted: Bool
    public var id: String { requestId }
  }
  /// To a group, with what's shared with it: one yes joins them all.
  public struct GroupInvitation: Hashable, Sendable, Decodable, Identifiable {
    public let inviteId: String
    public let groupId: String
    /// The group's name; nil when it can't be read.
    public let group: String?
    /// How many areas and lists come with it.
    public let lists: Int
    public let name: String
    public let email: String?
    /// Said beside the name.
    public let shownEmail: String?
    public let avatar: Avatar
    public let fingerprint: String
    public let keyChanged: Bool
    public let canAccept: Bool
    public var id: String { inviteId }
  }
  public let invitations: [Invitation]
  public let requests: [Request]
  /// The core leaves these two out when there are none.
  private let groups: [GroupInvitation]?
  private let groupRequests: [Request]?
  public var toGroups: [GroupInvitation] { groups ?? [] }
  /// Somebody wants to add the user to a group, on a server that doesn't look people up: each one's
  /// `spaceId` is the group.
  public var requestsToGroups: [Request] { groupRequests ?? [] }
  /// The profile has no name yet: Accept asks for one first, starting from `nameGuess`.
  public let askName: Bool
  public let nameGuess: String
}

/// Sends the core's `sharing` and `viewLinks` events, each waiting for its end.
@MainActor public final class Sharing {
  private struct Waiting {
    let feature: String
    let call: [String: JSON]
    let done: CheckedContinuation<JSON, Never>
  }
  private var waiting: [UUID: Waiting] = [:]
  /// Sends an event of a feature; false when no core takes it.
  private let send: @MainActor (String, [String: JSON]) -> Bool

  init(send: @escaping @MainActor (String, [String: JSON]) -> Bool) { self.send = send }

  /// The flow's outcome. `call`: the fields that say in its end which one it was.
  func ask(
    _ event: String, _ call: [String: JSON], _ rest: [String: JSON] = [:],
    of feature: String = "sharing"
  ) async -> JSON {
    await withCheckedContinuation { done in
      let id = UUID()
      var named = call
      named["call"] = .string(event)
      waiting[id] = Waiting(feature: feature, call: named, done: done)
      var fields = call.merging(rest) { _, new in new }
      fields["event"] = .string(event)
      if !send(feature, fields) {
        waiting.removeValue(forKey: id)?.done.resume(returning: Self.failed("not_open"))
      }
    }
  }

  /// A flow ended. The core asks some by itself (a list's members): nobody waits for those.
  func ended(_ feature: String, _ call: JSON, _ result: JSON) {
    let these = waiting.filter { _, w in
      w.feature == feature
        && w.call.allSatisfy { key, value in
          key == "email" ? Self.same(call[key]?.string, value.string) : call[key] == value
        }
    }
    for (id, w) in these {
      waiting[id] = nil
      w.done.resume(returning: result)
    }
  }

  /// The core is gone (signed out): nothing under way will end.
  func forget() {
    let left = waiting.values
    waiting = [:]
    for w in left { w.done.resume(returning: Self.failed("cancelled")) }
  }

  private static func failed(_ code: String) -> JSON { ["outcome": "failed", "code": .string(code)] }

  /// An end without its address (the core leaves it out where it can't say) fits any.
  private static func same(_ said: String?, _ asked: String?) -> Bool {
    said == nil || said?.lowercased() == asked?.lowercased()
  }

  // MARK: A list's people

  /// `viewer`: they only look at it. What went wrong, nil once it's done; the members screen shows
  /// the change by itself.
  // @feature:share.look-only
  public func setRole(_ list: String, _ user: String, viewer: Bool) async -> Inviting.Problem? {
    let end = await ask(
      "setRole", ["list": .string(list), "user": .string(user)], ["role": Self.role(viewer)])
    if end["outcome"] == "roleSet" { return nil }
    // Only one conflict there is: an agent would do more than the person it works for.
    return end["status"]?.int == 409 ? .agentFollows : Inviting.problem(end)
  }

  /// The same for someone invited by email.
  public func setInviteRole(_ list: String, _ pending: String, viewer: Bool) async
    -> Inviting.Problem?
  {
    let end = await ask(
      "setInviteRole", ["list": .string(list)],
      ["pending": .string(pending), "role": Self.role(viewer)])
    return end["outcome"] == "roleSet" ? nil : Inviting.problem(end)
  }

  static func role(_ viewer: Bool) -> JSON { viewer ? "viewer" : "editor" }

  /// One of the user's agents becomes a member at once.
  // @feature:share.agents
  public func add(agent: String, to list: String) async -> Bool {
    await ask("inviteAgent", ["list": .string(list), "agent": .string(agent)])["outcome"] != "failed"
  }

  /// A list inside the one someone was taken out of, which they're still in: only its owner can
  /// take them out of it.
  public struct StillIn: Equatable, Sendable {
    public let name: String
    public let owner: String
  }

  /// The lists inside it they're still in; nil if it didn't work.
  public func remove(_ list: String, _ user: String) async -> [StillIn]? {
    let end = await ask("remove", ["list": .string(list), "user": .string(user)])
    guard end["outcome"] == "removed" else { return nil }
    return (end["stillIn"]?.array ?? []).map {
      StillIn(name: $0["name"]?.string ?? "", owner: $0["owner"]?.string ?? "")
    }
  }

  public func makeOwner(_ list: String, _ user: String) async -> Bool {
    // The core's answer names only the list.
    await ask("makeOwner", ["list": .string(list)], ["user": .string(user)])["outcome"] == "ownerMade"
  }

  public func withdraw(_ list: String, _ pending: String) async -> Bool {
    await ask("withdrawInvite", ["list": .string(list)], ["pending": .string(pending)])["outcome"]
      == "withdrawn"
  }

  public func leave(_ list: String) async -> Bool {
    await ask("leave", ["list": .string(list)])["outcome"] == "left"
  }

  // MARK: Its link

  /// `days` nil: it doesn't end.
  public func createLink(_ list: String, days: Int?, layout: ShareLink.Layout) async -> Bool {
    await link("create", list, ["expiresInDays": Self.days(days), "layout": .string(layout.rawValue)])
  }

  public func setLinkExpiry(_ list: String, days: Int?) async -> Bool {
    await link("setExpiry", list, ["expiresInDays": Self.days(days)])
  }

  public func setLinkLayout(_ list: String, _ layout: ShareLink.Layout) async -> Bool {
    await link("setLayout", list, ["layout": .string(layout.rawValue)])
  }

  public func turnOffLink(_ list: String) async -> Bool { await link("turnOff", list, [:]) }

  private func link(_ event: String, _ list: String, _ rest: [String: JSON]) async -> Bool {
    await ask(event, ["list": .string(list)], rest, of: "viewLinks")["outcome"] == "link"
  }

  private static func days(_ n: Int?) -> JSON { n.map { .int(Int64($0)) } ?? .null }
}

/// Inviting people to a list or a group: what its sheet shows while an address is on its way and after.
@MainActor @Observable public final class Inviting {
  /// What has to be answered before it goes out.
  public enum Question: Hashable, Sendable {
    /// The key the server has for them isn't the one this account knew; its fingerprint.
    case keyChanged(email: String, fingerprint: String)
    /// Nobody has an account with that address.
    case noAccount(email: String, mode: Mode, discovery: Bool)
  }
  /// How the server invites someone without an account.
  public enum Mode: String, Sendable { case email, admin, noMail, unknown }
  public enum Way: Sendable { case account, email, admin }
  /// `full`, `noRoom`: a group has no place left, or its owner's account none for a list.
  /// `noLooking`: the server is too old for people who only look, and nobody was invited.
  /// `agentFollows`: an agent can't do more than the person it works for.
  public enum Problem: Sendable {
    case alreadyMember, tooMany, unconfirmed, full, noRoom, noLooking, agentFollows, offline
  }
  public enum Place: Hashable, Sendable { case list(String), group(String) }
  public struct Sent: Hashable, Sendable, Identifiable {
    public let email: String
    public let way: Way
    public var id: String { email.lowercased() }
  }
  public struct Contact: Hashable, Sendable, Identifiable {
    public let id: String
    public let email: String
    public let name: String
  }

  public let place: Place
  /// The address on its way, or asked about.
  public private(set) var under: String?
  public private(set) var question: Question?
  /// The server can't email this one: the user passes its address on.
  public private(set) var passOn: String?
  public private(set) var sent: [Sent] = []
  public private(set) var problem: Problem?
  private var contacts: [Contact] = []
  /// The server finds people by their address; if not, those known are offered.
  private var discovery = true

  @ObservationIgnored private let sharing: Sharing
  @ObservationIgnored private let language: String
  private var viewer = false

  public convenience init(_ list: String, _ sharing: Sharing, language: String) {
    self.init(.list(list), sharing, language: language)
  }

  public init(_ place: Place, _ sharing: Sharing, language: String) {
    self.place = place
    self.sharing = sharing
    self.language = language
  }

  public var busy: Bool { under != nil }

  /// The people known from other lists.
  public func load() async {
    let known = await sharing.ask("contacts", [:])
    guard known["outcome"] == "contacts" else { return }
    discovery = known["discovery"]?.bool ?? true
    contacts = (known["contacts"]?.array ?? []).compactMap {
      guard let id = $0["userId"]?.string, let email = $0["email"]?.string else { return nil }
      return Contact(id: id, email: email, name: $0["name"]?.string ?? email)
    }
  }

  /// Those known who fit what's typed and aren't in the list yet.
  public func suggestions(_ typed: String, in members: Members?) -> [Contact] {
    suggestions(
      typed, besides: Set((members?.people ?? []).map(\.id)),
      (members?.people ?? []).compactMap(\.email) + (members?.pending ?? []).map(\.email))
  }

  public func suggestions(_ typed: String, in group: Groups.Group) -> [Contact] {
    suggestions(
      typed, besides: Set(group.people.map(\.id)),
      group.people.compactMap(\.email) + group.pending.map(\.email))
  }

  private func suggestions(_ typed: String, besides ids: Set<String>, _ emails: [String]) -> [Contact] {
    let text = typed.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    guard !discovery, !busy, !text.isEmpty else { return [] }
    let gone = Set((emails + sent.map(\.email)).map { $0.lowercased() })
    let fit = contacts.filter {
      let email = $0.email.lowercased()
      return email != text && (email.contains(text) || $0.name.lowercased().contains(text))
        && !ids.contains($0.id) && !gone.contains(email)
    }
    return Array(fit.prefix(5))
  }

  /// True once it's out; else `question`, `passOn` or `problem` says what's next.
  @discardableResult public func invite(_ typed: String, viewer: Bool) async -> Bool {
    let email = typed.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !busy, !email.isEmpty else { return false }
    under = email
    self.viewer = viewer
    (question, passOn, problem) = (nil, nil, nil)
    return await go(email, trusted: nil)
  }

  /// Yes: a changed key is trusted as shown, or someone without an account gets an email.
  @discardableResult public func answer(_ yes: Bool) async -> Bool {
    guard let asked = question else { return false }
    question = nil
    guard yes else {
      under = nil
      return false
    }
    switch asked {
    case .keyChanged(let email, let fingerprint): return await go(email, trusted: fingerprint)
    case .noAccount(let email, _, _):
      var rest: [String: JSON] = ["locale": .string(language)]
      if case .list = place { rest["role"] = Sharing.role(viewer) }
      return after(await ask("inviteByEmail", email, rest), email)
    }
  }

  /// The user confirmed their own address meanwhile.
  public func confirmed() { if problem == .unconfirmed { problem = nil } }

  private func go(_ email: String, trusted: String?) async -> Bool {
    var rest: [String: JSON] = [:]
    if case .list = place { rest["role"] = Sharing.role(viewer) }
    if let trusted { rest["trustedFingerprint"] = .string(trusted) }
    return after(await ask("invite", email, rest), email)
  }

  private func ask(_ event: String, _ email: String, _ rest: [String: JSON]) async -> JSON {
    switch place {
    case .list(let id):
      return await sharing.ask(event, ["list": .string(id), "email": .string(email)], rest)
    case .group(let id):
      // The end of a group's says which group, not which address.
      return await sharing.ask(
        event, ["group": .string(id)], rest.merging(["email": .string(email)]) { $1 }, of: "groups")
    }
  }

  private func after(_ end: JSON, _ email: String) -> Bool {
    switch end["outcome"]?.string {
    case "invited": return went(Sent(email: email, way: .account))
    case "invitedByEmail":
      return went(Sent(email: email, way: end["via"] == "admin" ? .admin : .email))
    case "noAccount":
      discovery = end["discovery"]?.bool ?? true
      let mode = Mode(rawValue: end["invites"]?.string ?? "") ?? .unknown
      if mode == .noMail { break }
      question = .noAccount(email: email, mode: mode, discovery: discovery)
      return false
    case "keyChanged":
      // Without the fingerprint there's nothing to agree to.
      guard let fingerprint = end["fingerprint"]?.string, !fingerprint.isEmpty else {
        problem = .offline
        under = nil
        return false
      }
      question = .keyChanged(email: email, fingerprint: fingerprint)
      return false
    case "noMail": break
    default:
      problem = Self.problem(end)
      under = nil
      return false
    }
    passOn = email
    under = nil
    return false
  }

  private func went(_ one: Sent) -> Bool {
    sent.removeAll { $0.id == one.id }
    sent.append(one)
    under = nil
    return true
  }

  static func problem(_ end: JSON) -> Problem {
    switch end["code"]?.string {
    case "already_member": .alreadyMember
    case "email_unconfirmed": .unconfirmed
    case "too_many_attempts": .tooMany
    case "group_full": .full
    case "look_only_unsupported": .noLooking
    default:
      switch end["status"]?.int {
      case 429: .tooMany
      case 413: .noRoom
      default: .offline
      }
    }
  }
}

/// Answering the invitations of others.
@MainActor @Observable public final class Answering {
  /// An accepted one to go to.
  public struct Joined: Hashable, Sendable {
    public let list: String
    public let routines: Bool
  }
  /// The invitation or request being answered: its buttons wait.
  public private(set) var under: String?
  /// The one whose last answer didn't get through.
  public private(set) var failed: String?
  /// The request whose sender or key wasn't the one shown any more: it has to be looked at again.
  public private(set) var changed: String?

  @ObservationIgnored private let sharing: Sharing

  public init(_ sharing: Sharing) { self.sharing = sharing }

  /// `name`: for a profile that has none yet, said in the same step. The invitation is accepted
  /// even if that fails, as the name can be given later. The keys and the list joined are the ones
  /// shown: the core refuses others.
  public func accept(_ one: Invitations.Invitation, name: String? = nil) async -> Joined? {
    guard under == nil, one.canAccept else { return nil }
    under = one.id
    (failed, changed) = (nil, nil)
    defer { under = nil }
    if let name = name?.trimmingCharacters(in: .whitespacesAndNewlines), !name.isEmpty {
      _ = await sharing.ask("updateProfile", [:], ["changes": ["name": .string(name)]])
    }
    let end = await sharing.ask(
      "accept", ["shareId": .string(one.shareId)],
      ["expectedFingerprint": .string(one.fingerprint), "spaceId": .string(one.spaceId)])
    guard end["outcome"] == "joined" else {
      if end["code"] != "cancelled" { failed = one.id }
      return nil
    }
    return Joined(list: end["spaceId"]?.string ?? one.spaceId, routines: one.opensRoutines)
  }

  public func decline(_ one: Invitations.Invitation) async {
    guard under == nil else { return }
    under = one.id
    (failed, changed) = (nil, nil)
    defer { under = nil }
    let end = await sharing.ask("decline", ["shareId": .string(one.shareId)])
    if end["outcome"] != "declined", end["code"] != "cancelled" { failed = one.id }
  }

  /// The person, the list and the key trusted are the ones shown: the core refuses others.
  public func accept(_ one: Invitations.Request) async {
    guard !one.fingerprint.isEmpty else { return }
    var shown: [String: JSON] = [
      "expectedFingerprint": .string(one.fingerprint), "from": .string(one.fromId),
      "spaceId": .string(one.spaceId), "keyChanged": .bool(one.keyChanged),
    ]
    if let email = one.email { shown["email"] = .string(email) }
    await answer("acceptRequest", one.id, ["requestId": .string(one.requestId)], shown)
  }

  public func decline(_ one: Invitations.Request) async {
    await answer("declineRequest", one.id, ["requestId": .string(one.requestId)])
  }

  /// Joins the group and what's shared with it. The person, the group and the key are the ones
  /// shown; `keyChanged` says that the warning and its code were on screen.
  public func accept(_ one: Invitations.GroupInvitation, name: String? = nil) async {
    guard under == nil, one.canAccept else { return }
    if let name = name?.trimmingCharacters(in: .whitespacesAndNewlines), !name.isEmpty {
      under = one.id
      _ = await sharing.ask("updateProfile", [:], ["changes": ["name": .string(name)]])
      under = nil
    }
    await answer(
      "acceptInvitation", one.id, ["invite": .string(one.inviteId)],
      [
        "group": .string(one.groupId), "expectedFingerprint": .string(one.fingerprint),
        "keyChanged": .bool(one.keyChanged),
      ], of: "groups")
  }

  public func decline(_ one: Invitations.GroupInvitation) async {
    await answer("declineInvitation", one.id, ["invite": .string(one.inviteId)], of: "groups")
  }

  /// A yes to joining someone's group: its invitation comes and joins by itself.
  public func accept(toGroup one: Invitations.Request) async {
    guard !one.fingerprint.isEmpty else { return }
    var shown: [String: JSON] = [
      "expectedFingerprint": .string(one.fingerprint), "from": .string(one.fromId),
      "group": .string(one.spaceId), "keyChanged": .bool(one.keyChanged),
    ]
    if let email = one.email { shown["email"] = .string(email) }
    shown["request"] = .string(one.requestId)
    await answer("acceptRequest", one.id, [:], shown, of: "groups")
  }

  public func decline(toGroup one: Invitations.Request) async {
    await answer("declineRequest", one.id, [:], ["request": .string(one.requestId)], of: "groups")
  }

  private func answer(
    _ event: String, _ id: String, _ call: [String: JSON], _ shown: [String: JSON] = [:],
    of feature: String = "sharing"
  ) async {
    guard under == nil else { return }
    under = id
    (failed, changed) = (nil, nil)
    defer { under = nil }
    let end = await sharing.ask(event, call, shown, of: feature)
    // One that's gone (answered elsewhere, withdrawn) is off the screen: that's an end too.
    guard end["outcome"] == "failed", end["code"] != "cancelled" else { return }
    if end["code"] == "key_changed" { changed = id } else { failed = id }
  }

  public func dismiss() { (failed, changed) = (nil, nil) }
}
