import Foundation

// Family and friends to share with all at once, as the core has them (screens/groups.rs), and what
// the user does about them (features/groups.rs).

// @feature:groups.manage
public struct Groups: Hashable, Sendable, Decodable {
  public struct Person: Hashable, Sendable, Decodable, Identifiable {
    public let id: String
    /// Empty: the app words it.
    public let name: String
    public let email: String?
    public let me: Bool
    public let owner: Bool
    /// Not in it yet.
    public let invited: Bool
    public let canManage: Bool
    public let canWithdraw: Bool
    public let avatar: Avatar
  }
  /// A list or an area it has, as far as the user sees them.
  public struct Shared: Hashable, Sendable, Decodable, Identifiable {
    public let id: String
    public let name: String
    public let area: Bool
  }
  public struct Group: Hashable, Sendable, Decodable, Identifiable {
    public let id: String
    /// Nil when it can't be read here.
    public let name: String?
    /// The user owns it.
    public let mine: Bool
    public let count: Int
    public let ownerName: String
    public let faces: [Avatar]
    public let people: [Person]
    public let pending: [Members.Pending]
    public let shared: [Shared]
  }
  public let fetch: Fetch
  /// The server wasn't reached the last time: what's shown may be old.
  public let offline: Bool
  public let groups: [Group]
}

/// The groups in a list's or an area's share sheet.
// @feature:share.groups
public struct ShareGroups: Hashable, Sendable, Decodable {
  /// One it's shared with.
  public struct Linked: Hashable, Sendable, Decodable, Identifiable {
    public let id: String
    /// Nil when it can't be read here.
    public let name: String?
    /// Its members' names; empty for the user's own.
    public let people: [String]
    /// Two of the others.
    public let faces: [Avatar]
    /// Everyone in it only looks.
    public let looks: Bool?
  }
  /// One of the user's that it isn't shared with.
  public struct Addable: Hashable, Sendable, Decodable, Identifiable {
    public let id: String
    public let name: String?
  }
  /// The user owns the list: only its owner may take a group out.
  public let owner: Bool
  public let linked: [Linked]
  public let addable: [Addable]
}

/// Every change ends with what went wrong, nil once it's done: the groups screen shows it by itself.
extension Sharing {
  /// A list of the user's that the group has.
  public struct Owned: Hashable, Sendable, Identifiable {
    public let id: String
    public let name: String
  }

  public func createGroup(_ name: String) async -> Inviting.Problem? {
    await group("create", nil, ["name": .string(name)])
  }

  public func renameGroup(_ id: String, _ name: String) async -> Inviting.Problem? {
    await group("rename", id, ["name": .string(name)])
  }

  /// Also takes back an invitation.
  public func remove(_ user: String, fromGroup id: String) async -> Inviting.Problem? {
    await group("remove", id, ["user": .string(user)])
  }

  /// Takes back an invitation by email.
  public func withdraw(_ pending: String, fromGroup id: String) async -> Inviting.Problem? {
    await group("withdrawPending", id, ["pending": .string(pending)])
  }

  public func makeOwner(_ user: String, ofGroup id: String) async -> Inviting.Problem? {
    await group("makeOwner", id, ["user": .string(user)])
  }

  public func endGroup(_ id: String) async -> Inviting.Problem? { await group("end", id, [:]) }

  /// What could go to the group's owner when the user leaves; nil when that can't be asked.
  public func owned(inGroup id: String) async -> [Owned]? {
    let end = await ask("owned", ["group": .string(id)], of: "groups")
    guard end["outcome"] != "failed" else { return nil }
    return (end["lists"]?.array ?? []).compactMap { one in
      one["id"]?.string.map { Owned(id: $0, name: one["name"]?.string ?? "") }
    }
  }

  public func leaveGroup(_ id: String, handing lists: [String]) async -> Inviting.Problem? {
    await group("leave", id, ["handOver": .array(lists.map(JSON.string))])
  }

  /// Everyone in the group gets the list or the area; `viewer`: to look at it only.
  public func share(_ list: String, withGroup id: String, viewer: Bool = false) async
    -> Inviting.Problem?
  {
    let end = await ask(
      "share", ["group": .string(id), "list": .string(list)], ["role": Self.role(viewer)],
      of: "groups")
    guard end["outcome"] == "failed" else { return nil }
    let problem = Inviting.problem(end)
    // The server says so too when they have it already, to change it: then its role is what was
    // meant. One that's too old, or where they don't have it, refuses that as well.
    if problem == .noLooking, await setRole(list, ofGroup: id, viewer: true) == nil { return nil }
    return problem
  }

  /// What everyone in the group may do in it.
  // @feature:share.look-only
  public func setRole(_ list: String, ofGroup id: String, viewer: Bool) async -> Inviting.Problem? {
    let end = await ask(
      "setRole", ["group": .string(id), "list": .string(list)], ["role": Self.role(viewer)],
      of: "groups")
    return end["outcome"] == "failed" ? Inviting.problem(end) : nil
  }

  /// Who has it only through the group loses it.
  public func unshare(_ list: String, withGroup id: String) async -> Bool {
    await ask("unshare", ["group": .string(id), "list": .string(list)], of: "groups")["outcome"]
      != "failed"
  }

  private func group(_ event: String, _ id: String?, _ rest: [String: JSON]) async
    -> Inviting.Problem?
  {
    let end = await ask(event, id.map { ["group": .string($0)] } ?? [:], rest, of: "groups")
    return end["outcome"] == "failed" ? Inviting.problem(end) : nil
  }
}
