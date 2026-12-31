import Foundation
import Testing

@testable import EnsydoKit

/// The user's side of sharing, against a stand-in for the core that answers as told.
@MainActor
struct PeopleTests {
  /// What was sent, and what each event ends with, in order.
  @MainActor final class Stand {
    var sent: [JSON] = []
    var ends: [JSON] = []
    var open = true
    var sharing: Sharing!
    /// The fields each `Call` has (crates/ensydo-core/src/features/sharing/mod.rs).
    static let told = [
      "invite": ["list", "email"], "inviteByEmail": ["list", "email"], "withdrawInvite": ["list"],
      "setInviteRole": ["list"],
      "setRole": ["list", "user"], "remove": ["list", "user"], "makeOwner": ["list"],
      "leave": ["list"], "accept": ["shareId"], "decline": ["shareId"], "contacts": [],
      "acceptRequest": ["requestId"], "declineRequest": ["requestId"],
    ]

    /// Every end of a group's names it, but its first, and the list it was about
    /// (crates/ensydo-core/src/features/groups.rs).
    static func told(_ feature: String, _ event: String) -> [String] {
      feature == "groups" ? ["group", "list"] : told[event] ?? []
    }

    init() {
      sharing = Sharing { [unowned self] feature, fields in
        guard open else { return false }
        var fields = fields
        fields["feature"] = .string(feature)
        sent.append(.object(fields))
        guard !ends.isEmpty else { return true }
        let end = ends.removeFirst()
        // The core's `Call`: the event's name, and what it says of which one it was.
        let event = fields["event"]?.string ?? ""
        var call: [String: JSON] = ["call": .string(event)]
        for key in Self.told(feature, event) { call[key] = fields[key] }
        if feature == "groups" { call["invite"] = fields["invite"] ?? fields["request"] }
        Task { self.sharing.ended(feature, .object(call), end) }
        return true
      }
    }
  }

  func invitation(canAccept: Bool = true) throws -> Invitations.Invitation {
    let text = """
      {"shareId":"s1","spaceId":"L1","list":"Trip","kind":"list","name":"Mara","email":"mara@example.com",
      "shownEmail":null,"avatar":{"picture":null,"color":"teal","letters":"M"},"fingerprint":"1234 5678",
      "keyChanged":true,"canAccept":\(canAccept),"opensRoutines":false}
      """
    return try JSONDecoder().decode(Invitations.Invitation.self, from: Data(text.utf8))
  }

  // @feature:share.members
  @Test(.timeLimit(.minutes(1))) func whatIsDoneToAMemberEnds() async {
    let s = Stand()
    s.ends = [["outcome": "ownerMade"], ["outcome": "removed"], ["outcome": "roleSet"], ["outcome": "left"]]
    #expect(await s.sharing.makeOwner("L1", "u2"))
    #expect(s.sent.last?["user"] == "u2")
    #expect(await s.sharing.remove("L1", "u2") == [])
    #expect(await s.sharing.setRole("L1", "u2", viewer: true) == nil)
    #expect(await s.sharing.leave("L1"))
  }

  // @feature:share.look-only
  @Test(.timeLimit(.minutes(1))) func whatSomeoneMayDoIsChosen() async {
    let s = Stand()
    s.ends = [
      ["outcome": "roleSet"], ["outcome": "failed", "code": "http", "status": 409],
      ["outcome": "failed", "code": "network"], ["outcome": "roleSet"],
      ["outcome": "failed", "code": "look_only_unsupported"],
    ]
    #expect(await s.sharing.setRole("L1", "u2", viewer: false) == nil)
    #expect(s.sent.last?["role"] == "editor")
    #expect(await s.sharing.setRole("L1", "agent", viewer: false) == .agentFollows)
    #expect(await s.sharing.setRole("L1", "u2", viewer: true) == .offline)
    #expect(await s.sharing.setInviteRole("L1", "p1", viewer: true) == nil)
    #expect(s.sent.last?["event"] == "setInviteRole")
    #expect(s.sent.last?["pending"] == "p1")
    #expect(s.sent.last?["role"] == "viewer")
    #expect(await s.sharing.setInviteRole("L1", "p1", viewer: true) == .noLooking)
  }

  // @feature:share.look-only
  @Test(.timeLimit(.minutes(1))) func anAddressIsInvitedOnlyToLook() async {
    let s = Stand()
    let i = Inviting("L1", s.sharing, language: "de")
    let nobody: JSON = ["outcome": "noAccount", "email": "x@example.com", "discovery": true, "invites": "email"]
    s.ends = [nobody, ["outcome": "failed", "code": "look_only_unsupported"]]
    await i.invite("x@example.com", viewer: true)
    // An old server would let them change it: nobody is invited, and it's said.
    #expect(await i.answer(true) == false)
    #expect(s.sent.last?["event"] == "inviteByEmail")
    #expect(s.sent.last?["role"] == "viewer")
    #expect(i.problem == .noLooking)
    #expect(i.sent.isEmpty)
  }

  // @feature:share.look-only
  // @feature:share.groups
  @Test(.timeLimit(.minutes(1))) func aGroupThatHasTheListAlreadyIsGivenTheRole() async {
    let s = Stand()
    let refused: JSON = ["outcome": "failed", "code": "look_only_unsupported"]
    s.ends = [refused, ["outcome": "done"]]
    #expect(await s.sharing.share("L1", withGroup: "G1", viewer: true) == nil)
    #expect(s.sent.map { $0["event"] } == ["share", "setRole"])
    #expect(s.sent.allSatisfy { $0["role"] == "viewer" && $0["list"] == "L1" })
    s.ends = [refused, refused]
    #expect(await s.sharing.share("L1", withGroup: "G1", viewer: true) == .noLooking)
    s.ends = [["outcome": "done"]]
    #expect(await s.sharing.share("L1", withGroup: "G1") == nil)
    #expect(s.sent.last?["role"] == "editor")
  }

  // @feature:share.look-only
  @Test func whatBecameOfWaitingChangesIsRead() throws {
    let text = """
      {"drafts":[],"looked":[{"list":{"inbox":false,"name":"Trip"},"kept":2,"lost":["sections","list"],
      "back":true,"told":["a",1]},{"kept":1,"told":"b"}]}
      """
    let all = try JSONDecoder().decode(Drafts.self, from: Data(text.utf8)).lookOnly
    #expect(all.map(\.kept) == [2, 1])
    #expect(all[0].list?.name == "Trip" && all[0].gone == [.sections, .list] && all[0].returned)
    #expect(all[1].list == nil && all[1].gone.isEmpty && !all[1].returned)
    #expect(all[0].told == ["a", 1])
    let none = try JSONDecoder().decode(Drafts.self, from: Data(#"{"drafts":[]}"#.utf8))
    #expect(none.lookOnly.isEmpty)
  }

  // @feature:share.members
  @Test func theListsSomeoneTakenOutIsStillInAreSaid() async {
    let s = Stand()
    s.ends = [
      [
        "outcome": "removed", "wasMember": true,
        "stillIn": [["id": "L2", "name": "Trip", "ownerId": "u3", "owner": "Mara"]],
      ],
      ["outcome": "failed", "code": "unreachable"],
    ]
    #expect(await s.sharing.remove("L1", "u2") == [.init(name: "Trip", owner: "Mara")])
    #expect(await s.sharing.remove("L1", "u2") == nil)
  }

  // @feature:share.invite
  @Test func aChangedKeyIsTrustedOnlyOnceTheUserAgrees() async {
    let s = Stand()
    let i = Inviting("L1", s.sharing, language: "en")
    s.ends = [["outcome": "keyChanged", "userId": "u", "fingerprint": "1234 5678"]]
    #expect(await i.invite(" mara@example.com ", viewer: true) == false)
    #expect(i.question == .keyChanged(email: "mara@example.com", fingerprint: "1234 5678"))
    #expect(i.busy)
    #expect(s.sent.count == 1)
    #expect(s.sent[0]["trustedFingerprint"] == nil)
    #expect(s.sent[0]["role"] == "viewer")

    // No: nothing goes out.
    await i.answer(false)
    #expect(s.sent.count == 1)
    #expect(!i.busy)

    s.ends = [
      ["outcome": "keyChanged", "userId": "u", "fingerprint": "1234 5678"],
      ["outcome": "invited", "userId": "u"],
    ]
    await i.invite("mara@example.com", viewer: true)
    #expect(await i.answer(true))
    #expect(s.sent.last?["trustedFingerprint"] == "1234 5678")
    #expect(s.sent.last?["role"] == "viewer")
    #expect(i.sent == [.init(email: "mara@example.com", way: .account)])
  }

  @Test func aChangedKeyWithoutAFingerprintIsNotAskedAbout() async {
    let s = Stand()
    let i = Inviting("L1", s.sharing, language: "en")
    s.ends = [["outcome": "keyChanged", "userId": "u"]]
    await i.invite("mara@example.com", viewer: false)
    #expect(i.question == nil)
    #expect(i.problem == .offline)
  }

  @Test func someoneWithoutAnAccountIsAskedAboutFirst() async {
    let s = Stand()
    let i = Inviting("L1", s.sharing, language: "de")
    s.ends = [
      ["outcome": "noAccount", "email": "x@example.com", "discovery": true, "invites": "admin"],
      ["outcome": "invitedByEmail", "via": "admin"],
    ]
    await i.invite("x@example.com", viewer: false)
    #expect(i.question == .noAccount(email: "x@example.com", mode: .admin, discovery: true))
    #expect(await i.answer(true))
    #expect(s.sent.last?["event"] == "inviteByEmail")
    #expect(s.sent.last?["locale"] == "de")
    #expect(i.sent.map(\.way) == [.admin])

    s.ends = [["outcome": "noAccount", "email": "y@example.com", "discovery": true, "invites": "noMail"]]
    await i.invite("y@example.com", viewer: false)
    #expect(i.question == nil)
    #expect(i.passOn == "y@example.com")
    #expect(!i.busy)
  }

  @Test func whyAnInvitationDidNotGoOut() async {
    let s = Stand()
    let i = Inviting("L1", s.sharing, language: "en")
    let ends: [(JSON, Inviting.Problem)] = [
      (["outcome": "failed", "code": "already_member"], .alreadyMember),
      (["outcome": "failed", "code": "email_unconfirmed"], .unconfirmed),
      (["outcome": "failed", "code": "http", "status": 429], .tooMany),
      (["outcome": "failed", "code": "network"], .offline),
    ]
    for (end, problem) in ends {
      s.ends = [end]
      await i.invite("x@example.com", viewer: false)
      #expect(i.problem == problem)
    }
    s.open = false
    await i.invite("x@example.com", viewer: false)
    #expect(i.problem == .offline)
    #expect(!i.busy)
  }

  @Test func knownPeopleAreOfferedWhereTheServerFindsNobody() async {
    let s = Stand()
    let i = Inviting("L1", s.sharing, language: "en")
    let known: JSON = [
      ["userId": "u1", "email": "mara@example.com", "keyEpoch": 1, "name": "Mara"],
      ["userId": "u2", "email": "marc@example.com", "keyEpoch": 1, "name": "Marc"],
    ]
    s.ends = [["outcome": "contacts", "contacts": known, "discovery": true, "invites": "email"]]
    await i.load()
    #expect(i.suggestions("mar", in: nil).isEmpty)
    s.ends = [
      ["outcome": "contacts", "contacts": known, "discovery": false, "invites": "email"],
      ["outcome": "invited", "userId": "u1"],
    ]
    await i.load()
    #expect(i.suggestions("MAR", in: nil).map(\.id) == ["u1", "u2"])
    #expect(i.suggestions("mara@example.com", in: nil).isEmpty)
    await i.invite("Mara@example.com", viewer: false)
    #expect(i.suggestions("mar", in: nil).map(\.id) == ["u2"])
  }

  // @feature:share.invitations
  @Test func acceptingJoinsWithTheKeysAndTheListShown() async throws {
    let s = Stand()
    let a = Answering(s.sharing)
    s.ends = [["outcome": "failed", "code": "network"], ["outcome": "joined", "spaceId": "L1"]]
    // The name didn't get through: the invitation is accepted all the same.
    let one = try invitation()
    let joined = await a.accept(one, name: " Kai ")
    #expect(joined == .init(list: "L1", routines: false))
    #expect(s.sent.map { $0["event"] } == ["updateProfile", "accept"])
    #expect(s.sent[0]["changes"]?["name"] == "Kai")
    #expect(s.sent[1]["expectedFingerprint"] == "1234 5678")
    #expect(s.sent[1]["spaceId"] == "L1")
    #expect(a.under == nil)

    s.ends = [["outcome": "failed", "code": "key_changed"]]
    #expect(await a.accept(one) == nil)
    #expect(a.failed == one.id)
    let before = s.sent.count
    let shut = try invitation(canAccept: false)
    #expect(await a.accept(shut) == nil)
    #expect(s.sent.count == before)
  }

  // @feature:share.admin-invite
  @Test func aRequestIsAcceptedWithWhatWasShown() async throws {
    let s = Stand()
    let a = Answering(s.sharing)
    func request(_ fingerprint: String) throws -> Invitations.Request {
      let text = """
        {"invitations":[],"askName":false,"nameGuess":"","requests":[{"requestId":"r1","spaceId":"L1",
        "fromId":"u1","name":"Mara","email":"mara@example.com",
        "avatar":{"picture":null,"color":"teal","letters":"M"},"fingerprint":"\(fingerprint)",
        "keyChanged":true,"accepted":false}]}
        """
      return try #require(
        try JSONDecoder().decode(Invitations.self, from: Data(text.utf8)).requests.first)
    }
    // Nobody saw the code yet: nothing is trusted.
    await a.accept(try request(""))
    #expect(s.sent.isEmpty)

    let one = try request("1234 5678")
    s.ends = [["outcome": "failed", "code": "key_changed"], ["outcome": "failed", "code": "network"]]
    await a.accept(one)
    let sent = try #require(s.sent.first)
    #expect(sent["event"] == "acceptRequest")
    #expect(sent["requestId"] == "r1")
    #expect(sent["expectedFingerprint"] == "1234 5678")
    #expect(sent["from"] == "u1")
    #expect(sent["spaceId"] == "L1")
    #expect(sent["email"] == "mara@example.com")
    #expect(sent["keyChanged"] == true)
    #expect(a.changed == "r1")
    #expect(a.failed == nil)

    await a.decline(one)
    #expect(s.sent.last?["event"] == "declineRequest")
    #expect(a.changed == nil)
    #expect(a.failed == "r1")

    s.ends = [["outcome": "gone"]]
    await a.decline(one)
    #expect(a.failed == nil)
    #expect(a.under == nil)
  }

  // @feature:share.groups
  @Test(.timeLimit(.minutes(1))) func aGroupIsJoinedWithWhatWasShown() async throws {
    let s = Stand()
    let a = Answering(s.sharing)
    let face = #"{"picture":null,"color":"teal","letters":"M"}"#
    func page(canAccept: Bool = true, code: String = "1234 5678") throws -> Invitations {
      let text = """
        {"invitations":[],"requests":[],"askName":true,"nameGuess":"Kai","groups":[{"inviteId":"i1",
        "groupId":"G1","group":"Family","lists":2,"name":"Mara","email":"mara@example.com",
        "shownEmail":"mara@example.com","avatar":\(face),"fingerprint":"1234 5678","keyChanged":true,
        "canAccept":\(canAccept)}],"groupRequests":[{"requestId":"r1","spaceId":"G1","fromId":"u1",
        "name":"Mara","email":"mara@example.com","avatar":\(face),"fingerprint":"\(code)",
        "keyChanged":false,"accepted":false}]}
        """
      return try JSONDecoder().decode(Invitations.self, from: Data(text.utf8))
    }
    let one = try #require(try page().toGroups.first)
    s.ends = [
      ["outcome": "profileUpdated"], ["outcome": "failed", "code": "key_changed"],
      ["outcome": "failed", "code": "network"], ["outcome": "done"],
    ]
    await a.accept(one, name: " Kai ")
    #expect(s.sent.map { $0["event"] } == ["updateProfile", "acceptInvitation"])
    let sent = s.sent[1]
    #expect(sent["feature"] == "groups")
    #expect(sent["invite"] == "i1")
    #expect(sent["group"] == "G1")
    #expect(sent["expectedFingerprint"] == "1234 5678")
    #expect(sent["keyChanged"] == true)
    #expect(a.changed == "i1" && a.failed == nil && a.under == nil)
    await a.accept(one)
    #expect(a.changed == nil && a.failed == "i1")
    await a.decline(one)
    #expect(s.sent.last?["event"] == "declineInvitation")
    #expect(a.failed == nil && a.under == nil)
    let before = s.sent.count
    let shut = try #require(try page(canAccept: false).toGroups.first)
    await a.accept(shut)
    // Nobody saw the code yet.
    let unseen = try #require(try page(code: "").requestsToGroups.first)
    await a.accept(toGroup: unseen)
    #expect(s.sent.count == before)

    let request = try #require(try page().requestsToGroups.first)
    s.ends = [["outcome": "done"], ["outcome": "gone"]]
    await a.accept(toGroup: request)
    let yes = try #require(s.sent.last)
    #expect(yes["feature"] == "groups")
    #expect(yes["event"] == "acceptRequest")
    #expect(yes["request"] == "r1")
    #expect(yes["group"] == "G1")
    #expect(yes["from"] == "u1")
    #expect(yes["email"] == "mara@example.com")
    #expect(yes["expectedFingerprint"] == "1234 5678")
    #expect(yes["keyChanged"] == false)
    await a.decline(toGroup: request)
    #expect(s.sent.last?["event"] == "declineRequest")
    #expect(s.sent.last?["request"] == "r1")
    #expect(a.failed == nil && a.under == nil)
  }

  // @feature:groups.manage
  @Test func aGroupsInvitationSaysTheGroupAndNoRole() async {
    let s = Stand()
    let i = Inviting(.group("G1"), s.sharing, language: "de")
    s.ends = [
      ["outcome": "keyChanged", "userId": "u", "fingerprint": "1234 5678"],
      ["outcome": "invited", "userId": "u"],
      ["outcome": "noAccount", "email": "x@example.com", "discovery": true, "invites": "email"],
      ["outcome": "invitedByEmail", "via": "email"],
      ["outcome": "failed", "code": "group_full"],
    ]
    await i.invite("mara@example.com", viewer: false)
    #expect(i.question == .keyChanged(email: "mara@example.com", fingerprint: "1234 5678"))
    #expect(s.sent[0]["feature"] == "groups")
    #expect(s.sent[0]["group"] == "G1")
    #expect(s.sent[0]["email"] == "mara@example.com")
    #expect(s.sent[0]["role"] == nil)
    #expect(s.sent[0]["trustedFingerprint"] == nil)
    #expect(await i.answer(true))
    #expect(s.sent[1]["trustedFingerprint"] == "1234 5678")
    await i.invite("x@example.com", viewer: false)
    #expect(await i.answer(true))
    #expect(s.sent.last?["event"] == "inviteByEmail")
    #expect(s.sent.last?["email"] == "x@example.com")
    #expect(s.sent.last?["locale"] == "de")
    await i.invite("y@example.com", viewer: false)
    #expect(i.problem == .full)
  }

  @Test func whyAGroupDidNotChange() async {
    let s = Stand()
    s.ends = [
      ["outcome": "failed", "code": "http", "status": 413],
      ["outcome": "left", "kept": []],
      ["outcome": "owned", "lists": [["id": "L1", "name": "Trip"]]],
      ["outcome": "failed", "code": "unreachable"],
      ["outcome": "failed", "code": "network"],
    ]
    #expect(await s.sharing.leaveGroup("G1", handing: ["L1"]) == .noRoom)
    #expect(s.sent[0]["handOver"] == ["L1"])
    #expect(await s.sharing.leaveGroup("G1", handing: []) == nil)
    #expect(await s.sharing.owned(inGroup: "G1") == [.init(id: "L1", name: "Trip")])
    // Not "none": then nothing would be offered to be handed over.
    #expect(await s.sharing.owned(inGroup: "G1") == nil)
    #expect(await s.sharing.createGroup("Family") == .offline)
    #expect(s.sent.last?["group"] == nil)
  }

  @Test func anEndIsOnlyForWhoAsked() async {
    let s = Stand()
    let one = Task { await s.sharing.remove("L1", "u1") }
    let link = Task { await s.sharing.turnOffLink("L1") }
    while s.sent.count < 2 { await Task.yield() }
    // Another list's, another person's, the core's own, and the same name in another feature.
    s.sharing.ended("sharing", ["call": "remove", "list": "L2", "user": "u1"], ["outcome": "failed"])
    s.sharing.ended("sharing", ["call": "remove", "list": "L1", "user": "u2"], ["outcome": "failed"])
    s.sharing.ended("sharing", ["call": "members", "list": "L1"], ["outcome": "members"])
    s.sharing.ended("sharing", ["call": "turnOff", "list": "L1"], ["outcome": "failed"])
    s.sharing.ended("viewLinks", ["call": "turnOff", "list": "L1"], ["outcome": "link", "link": [:]])
    s.sharing.ended(
      "sharing", ["call": "remove", "list": "L1", "user": "u1"],
      ["outcome": "removed", "wasMember": true])
    #expect(await one.value == [])
    #expect(await link.value)

    // Signed out meanwhile.
    let left = Task { await s.sharing.leave("L1") }
    while s.sent.count < 3 { await Task.yield() }
    s.sharing.forget()
    #expect(await left.value == false)
  }

  @Test func theLinksAddressIsNotInItsDescription() throws {
    let text = """
      {"list":"L1","fetch":"ready","offline":false,"owner":true,"link":{"on":true,
      "url":"https://example.com/s/x#secret","expiresAt":null,"opens":3,"lastOpenedAt":null,"layout":"list"}}
      """
    let link = try JSONDecoder().decode(ShareLink.self, from: Data(text.utf8))
    #expect(link.link.url?.hasSuffix("#secret") == true)
    #expect(!"\(link)".contains("secret"))
    #expect(!String(describing: link.link).contains("secret"))
    #expect(!String(reflecting: link).contains("secret"))
  }

  // @feature:tasks.assign
  @Test func aRowShowsItsPersonUnlessTheyLeftItsList() throws {
    struct Page: Decodable, Sendable { let rows: [TaskRow] }
    func row(_ list: String) -> String {
      """
      {"id":"t","listId":"\(list)","listName":"","kind":"task","title":"","done":false,"cancelled":false,
      "hasNotes":false,"priority":0,"pinned":false,"overdue":false,"evening":false,"tags":[],"comments":0,
      "unread":0,"attachments":0,"assignee":"u"}
      """
    }
    let rows = "\"rows\":[\(row("L1")),\(row("L2"))]}"
    let known = #"{"rowPeople":{"u":{"id":"u","name":"Mara","you":false,"avatar":{"picture":null,"color":"teal","letters":"M"}}},"rowGone":{"u":["L2"]},"#
    let page = try #require(ScreenModel<Page>.parse(known + rows)?.model)
    #expect(page.rows.map { $0.who?.name } == ["Mara", nil])
    // The core doesn't know them yet.
    #expect(ScreenModel<Page>.parse("{" + rows)?.model?.rows.map(\.who) == [nil, nil])
  }
}
