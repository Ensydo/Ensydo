import EnsydoCore
import Foundation
#if canImport(FoundationNetworking)
  import FoundationNetworking
#endif
import Observation
import Testing

@testable import EnsydoKit

private let server = ProcessInfo.processInfo.environment["ENSYDO_TEST_SERVER"].flatMap {
  URL(string: $0)
}

/// Sign-in and sync against a real server, two devices of one account. Runs when
/// ENSYDO_TEST_SERVER names one that takes sign-ups (apps/ios/README.md).
@MainActor
@Suite(.enabled(if: server != nil), .aFew)
struct AccountTests {
  struct Device {
    let keys = MemoryKeys()
    let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    @MainActor func session() async -> Session {
      let s = Session(keys: keys, folder: folder)
      await s.start()
      return s
    }
    var files: [String] {
      (try? FileManager.default.contentsOfDirectory(atPath: folder.path)) ?? []
    }
  }

  private final class Told: @unchecked Sendable {
    var it = false
    /// All it was sent.
    var bytes: [UInt8] = []
    var text: String { String(decoding: bytes, as: UTF8.self) }
  }

  /// Whether a request is there with its whole body.
  nonisolated private static func whole(_ request: [UInt8]) -> Bool {
    let parts = String(decoding: request, as: UTF8.self).components(separatedBy: "\r\n\r\n")
    guard parts.count > 1 else { return false }
    let length = parts[0].lowercased().components(separatedBy: "\r\n")
      .first { $0.hasPrefix("content-length:") }
      .flatMap { Int($0.dropFirst(15).trimmingCharacters(in: .whitespaces)) } ?? 0
    return parts.dropFirst().joined(separator: "\r\n\r\n").utf8.count >= length
  }

  /// Answers whatever it's asked with this; only how to make a password's keys it doesn't know (404,
  /// as an older server), so that a sign-up gets to its own request.
  private func answering(_ status: Int, _ body: String) throws -> (URL, Told) {
    let (url, s) = try listening()
    let asked = Told()
    func made(_ status: Int, _ body: String) -> [UInt8] {
      Array(
        "HTTP/1.1 \(status) No\r\nContent-Length: \(body.utf8.count)\r\nConnection: close\r\n\r\n\(body)".utf8)
    }
    let (told, unknown) = (made(status, body), made(404, "{}"))
    Thread.detachNewThread {
      while true {
        let one = accept(s, nil, nil)
        guard one >= 0 else { return }
        asked.it = true
        // All of its request first, its body too: that often comes on its own.
        var bytes = [UInt8](repeating: 0, count: 65536)
        var request: [UInt8] = []
        while !Self.whole(request) {
          let n = recv(one, &bytes, bytes.count, 0)
          guard n > 0 else { break }
          request += bytes.prefix(n)
        }
        asked.bytes += request
        let keys = String(decoding: request, as: UTF8.self).hasPrefix("POST /api/auth/password/params")
        let answer = keys ? unknown : told
        _ = send(one, answer, answer.count, 0)
        #if canImport(Glibc)
          shutdown(one, Int32(SHUT_WR))
        #else
          shutdown(one, SHUT_WR)
        #endif
        while case let n = recv(one, &bytes, bytes.count, 0), n > 0 { asked.bytes += bytes.prefix(n) }
        close(one)
      }
    }
    return (url, asked)
  }

  /// A socket that takes connections and never answers.
  private func silence() throws -> URL { try listening().url }

  private func listening() throws -> (url: URL, socket: Int32) {
    #if canImport(Glibc)
      let s = socket(AF_INET, Int32(SOCK_STREAM.rawValue), 0)
    #else
      let s = socket(AF_INET, SOCK_STREAM, 0)
    #endif
    var address = sockaddr_in()
    address.sin_family = sa_family_t(AF_INET)
    address.sin_addr.s_addr = UInt32(0x7F00_0001).bigEndian
    var size = socklen_t(MemoryLayout<sockaddr_in>.size)
    let bound = withUnsafeMutablePointer(to: &address) {
      $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
        bind(s, $0, size) == 0 && listen(s, 16) == 0 && getsockname(s, $0, &size) == 0
      }
    }
    try #require(s >= 0 && bound)
    return (try #require(URL(string: "http://127.0.0.1:\(UInt16(bigEndian: address.sin_port))")), s)
  }

  /// The device's account, reached at another address from its next start on.
  private func move(_ device: Device, to server: URL) throws {
    let kept = try #require(device.keys.read("profile"))
    var profile = try #require(JSONSerialization.jsonObject(with: kept) as? [String: Any])
    profile["server"] = server.absoluteString
    try device.keys.write("profile", JSONSerialization.data(withJSONObject: profile))
  }

  let email = "\(UUID().uuidString.lowercased())@example.com"
  let password = "correct horse battery"

  /// Until `is`, for 10 s at most.
  func wait(_ what: String, _ is: () -> Bool) async throws {
    for _ in 0..<1000 {
      if `is`() { return }
      try await Task.sleep(for: .milliseconds(10))
    }
    Issue.record("never: \(what)")
  }

  // @feature:account.sign-up-invite-only
  @Test func anInvitationIsReadFromItsLink() async throws {
    let token = String(repeating: "a", count: 43)
    func link(_ server: URL) -> String { "com.ensydo.app://join?server=\(server.absoluteString)&token=\(token)" }
    let s = await Device().session()

    let (host, asked) = try answering(200, #"{"from":"Ann","email":"ben@example.com"}"#)
    let invitation = try await s.invitation("Join me: \n\(link(host)) ").get()
    #expect(invitation.server == host)
    #expect(invitation.from == "Ann")
    #expect(invitation.email == "ben@example.com")
    #expect(!"\(invitation) \(String(reflecting: invitation))".contains(token))
    #expect(asked.text.contains("/api/auth/invitation"))
    #expect(!s.signingIn && s.phase == .welcome)

    // The sign-up hands it to its server, and to no other.
    let before = asked.bytes.count
    _ = await s.signUp(server: host, email: invitation.email, password: password, invitation: invitation)
    #expect(String(decoding: asked.bytes.dropFirst(before), as: UTF8.self).contains(token))
    let (other, others) = try answering(403, #"{"error":"invite_only"}"#)
    #expect(
      await s.signUp(server: other, email: email, password: password, invitation: invitation)
        == .failed("invite_only"))
    #expect(others.it && !others.text.contains(token))

    #expect(await s.invitation("https://example.com/join") == .failure(AccountError("not_an_invitation")))
    // The real server never made this one.
    let server = try #require(server)
    #expect(await s.invitation(link(server)) == .failure(AccountError("invalid_invite")))
    #expect(
      await s.signUp(
        server: server, email: email, password: password,
        invitation: Invitation(server: server, from: nil, email: email, token: token))
        == .failed("invalid_invite"))
    #expect(s.phase == .welcome)
  }

  /// The mail reached the invited address, so the server wants no code for it.
  // @feature:account.sign-up-invite-only
  @Test func theInvitedAddressNeedsNoCode() async throws {
    let token = String(repeating: "a", count: 43)
    let s = await Device().session()
    let (host, asked) = try answering(403, #"{"error":"invalid_invite"}"#)
    let invitation = Invitation(server: host, from: "Ann", email: "ben@example.com", token: token)
    #expect(
      await s.signUp(server: host, email: "Ben@example.com", password: password, invitation: invitation)
        == .failed("invalid_invite"))
    #expect(asked.text.contains("/api/auth/password/signup"))
    #expect(!asked.text.contains("/api/auth/signup/code"))

    // Another address has to prove itself.
    let (second, others) = try answering(403, #"{"error":"invalid_invite"}"#)
    _ = await s.signUp(
      server: second, email: email, password: password,
      invitation: Invitation(server: second, from: "Ann", email: "ben@example.com", token: token))
    #expect(others.text.contains("/api/auth/signup/code"))

    // An older server may want the code all the same.
    let (third, last) = try answering(403, #"{"error":"code_required"}"#)
    _ = await s.signUp(
      server: third, email: "ben@example.com", password: password,
      invitation: Invitation(server: third, from: "Ann", email: "ben@example.com", token: token))
    #expect(last.text.contains("/api/auth/password/signup") && last.text.contains("/api/auth/signup/code"))
  }

  /// A password typed for one server isn't left in the form for another.
  // @feature:account.sign-up-invite-only
  @Test func anInvitationClearsThePassword() throws {
    let other = try #require(URL(string: "https://tasks.example.com"))
    var form = SignInForm(server: "https://app.ensydo.com", email: "ana@example.com")
    form.password = password
    form.code = "123456"
    form.leaveInvitation()
    #expect(form.password == password, "there was none")

    form.take(Invitation(server: other, from: nil, email: "", token: "t"))
    #expect(form.server == "https://tasks.example.com" && form.email == "ana@example.com")
    #expect(form.password.isEmpty && form.code.isEmpty)

    form.password = "for the other one"
    form.leaveInvitation()
    #expect(form.password.isEmpty && form.invitation == nil)

    form.take(Invitation(server: other, from: nil, email: "ben@example.com", token: "t"))
    #expect(form.email == "ben@example.com")
  }

  @Test func twoDevicesOfAnAccountSeeEachOthersChanges() async throws {
    let server = try #require(server)
    let one = await Device().session()
    #expect(await one.signUp(server: server, email: email, password: password) == .signedIn)
    #expect(one.phase == .open)
    let list = try #require(await one.createList("Home"))
    let id = try #require(await one.add("Water the plants today", from: .list(list)))
    #expect(await one.sync())

    let phone = Device()
    let two = await phone.session()
    #expect(two.phase == .welcome)
    let told = Told()
    withObservationTracking { _ = two.firstSync } onChange: { told.it = true }
    #expect(await two.signIn(server: server, email: email, password: password) == .signedIn)
    // @feature:sync.first-sync
    #expect(told.it, "nothing said that the first sync was on")
    #expect(two.firstSync == nil)
    let today = ScreenModel<Today>(.today, two.hub)
    let showing = Task { await today.run() }
    defer { showing.cancel() }
    try await wait("the task on the second device") { today.shown.model?.groups.first?.rows.first?.id == id }
    #expect(two.browse.shown.model?.areas.flatMap(\.lists).map(\.name) == ["Home"])
    // One Inbox, the first device's.
    #expect(two.browse.shown.model?.inbox?.id == one.browse.shown.model?.inbox?.id)

    // Pushed by itself, a moment after the tap. The first device, in view, says what changed.
    // @feature:updates.own-devices
    one.visible(true)
    two.complete([id])
    let back = ScreenModel<Today>(.today, one.hub)
    let watching = Task { await back.run() }
    defer { watching.cancel() }
    for _ in 0..<40 where back.shown.model?.done.first?.id != id {
      await one.sync()
      try await Task.sleep(for: .milliseconds(100))
    }
    #expect(back.shown.model?.done.first?.id == id)
    try await wait("the news of it") { one.news.own != nil }
    #expect(one.news.own?.lines.map(\.subject) == ["Water the plants"])
    #expect(one.news.own?.lines.first?.changes.map(\.said.said) == ["completed"])
    one.news.ownGone()

    // Opened again: unlocked with what the device keeps, signed out: nothing left of it.
    two.close()
    let again = await phone.session()
    #expect(again.phase == .open)
    #expect(again.server == server)
    #expect(await again.sync())
    let out = await again.signOut()
    #expect(out == .signedOut)
    #expect(again.phase == .welcome)
    #expect(again.left == .loggedOut)
    #expect(phone.files.isEmpty)
    #expect(try phone.keys.read("profile") == nil)
  }

  private func shown<M: Decodable & Sendable>(
    _ s: Session, _ key: ScreenKey, as: M.Type, _ what: String, _ fits: @escaping (M) -> Bool
  ) async throws -> M {
    let model = ScreenModel<M>(key, s.hub)
    let showing = Task { await model.run() }
    defer { showing.cancel() }
    try await wait(what) { model.shown.model.map(fits) == true }
    return try #require(model.shown.model)
  }

  // @feature:account.change-email
  @Test func anAccountMovesToAnotherAddress() async throws {
    let server = try #require(server)
    let device = Device()
    let one = await device.session()
    #expect(await one.signUp(server: server, email: email, password: password) == .signedIn)
    let two = await Device().session()
    #expect(await two.signIn(server: server, email: email, password: password) == .signedIn)

    let next = "new-\(email)"
    #expect(
      await one.changeEmail(to: next, password: "not this one")
        == .failure(AccountError("invalid_credentials")))
    #expect(
      await one.changeEmail(to: email, password: password) == .failure(AccountError("same_email")))
    #expect(one.email == email)
    // The test server can't mail, so it asks for no code.
    #expect(await one.changeEmail(to: " \(next.uppercased()) ", password: password) == .success(.moved(next)))
    #expect(one.email == next)
    // The other device hears it from the server, and stays logged in.
    #expect(two.email == email)
    #expect(await two.emailConfirmed() != nil)
    #expect(two.email == next)
    #expect(await two.sync())

    // Kept over a start, and what the account is logged in to with.
    one.close()
    let again = await device.session()
    #expect(again.email == next)
    #expect(await again.changePassword(from: password, to: "another good one") == nil)
    let three = await Device().session()
    #expect(
      await three.signIn(server: server, email: email, password: "another good one")
        == .failed("invalid_credentials"))
    #expect(await three.signIn(server: server, email: next, password: "another good one") == .signedIn)
  }

  // @feature:backup.recovery-key-check
  @Test func theRecoveryKeyIsAskedForAgain() async throws {
    let server = try #require(server)
    let device = Device()
    func start(after days: Double) async -> Session {
      let s = Session(
        keys: device.keys, folder: device.folder, clock: { Date() + days * 86_400 })
      await s.start()
      return s
    }
    var s = await start(after: 0)
    #expect(await s.signUp(server: server, email: email, password: password) == .signedIn)
    let key = try #require(s.newRecoveryKey)
    // Another account's: a real key, but not this one's.
    let stranger = await Device().session()
    #expect(
      await stranger.signUp(server: server, email: "other-\(email)", password: password) == .signedIn)
    let other = try #require(stranger.newRecoveryKey)
    s.keptRecoveryKey()
    #expect(await s.sync())
    await s.askRecoveryCheck()
    #expect(!s.recoveryCheckDue)
    s.close()

    // Two weeks later it asks by itself, once it has synced.
    s = await start(after: 15)
    try await wait("the question") { s.recoveryCheckDue }
    await s.checkRecoveryKeyLater()
    #expect(!s.recoveryCheckDue)
    await s.askRecoveryCheck()
    #expect(!s.recoveryCheckDue)
    #expect(await s.sync())
    s.close()

    s = await start(after: 23)
    try await wait("the question a week on") { s.recoveryCheckDue }
    #expect(await s.checkRecoveryKey("AAAA-BBBB") == .success(false))
    #expect(await s.checkRecoveryKey(other) == .success(false))
    #expect(s.recoveryCheckDue)
    #expect(await s.checkRecoveryKey(" \(key.lowercased()) ") == .success(true))
    #expect(!s.recoveryCheckDue)
    await s.askRecoveryCheck()
    #expect(!s.recoveryCheckDue)
    s.close()
  }

  // @feature:onboarding.usage-stats-offer
  @Test func asksOnTheSecondDayWhetherItMaySendUsageStatistics() async throws {
    let server = try #require(server)
    let device = Device()
    func start(before days: Double) async -> Session {
      let s = Session(
        keys: device.keys, folder: device.folder, clock: { Date() - days * 86_400 })
      await s.start()
      return s
    }
    var s = await start(before: 1)
    #expect(await s.signUp(server: server, email: email, password: password) == .signedIn)
    s.keptRecoveryKey()
    #expect(await s.sync())
    // Answered by now: the calls go one after another.
    #expect(await s.reports().usage == false)
    #expect(!s.usageOffered)
    s.close()

    s = await start(before: 0)
    try await wait("the question") { s.usageOffered }
    #expect(await s.shareUsage(true))
    #expect(!s.usageOffered)
    #expect(s.undoable?.kind == "usageThanks" && s.undoable?.canUndo == false)
    #expect(await s.reports().usage == true)

    // Settings takes it back without a word.
    s.undoable = nil
    #expect(await s.shareUsage(false) == false)
    #expect(s.undoable == nil)
    #expect(await s.sync())
    #expect(await s.reports().usage == false)
    #expect(!s.usageOffered)
    s.close()
  }

  // @feature:feedback.crash-report
  @Test func aCrashIsToldOnceAndItsReportGoesAfterAYes() async throws {
    let server = try #require(server)
    let s = await Device().session()
    let crash = Crash(
      name: "EXC_BREAKPOINT SIGTRAP", frames: ["at Ensydo +0x1a2b"],
      at: Int64(Date().timeIntervalSince1970 * 1000), version: "0.1.0")

    // Without an account it's said, and nothing is offered.
    await s.startLocal()
    s.crashed(crash)
    await s.tellCrash(ask: true, always: true)
    #expect(s.undoable?.kind == "crashed" && s.crashReport == nil)
    s.forget(try #require(s.undoable))
    #expect(s.crash == nil)
    s.close()

    let mine = await Device().session()
    #expect(await mine.signUp(server: server, email: email, password: password) == .signedIn)
    mine.crashed(crash)
    await mine.tellCrash(ask: false, always: false)
    #expect(mine.undoable?.kind == "crashed" && mine.crashReport == nil)
    // Something else is said meanwhile: it comes back after that.
    mine.undoable = nil
    await mine.tellCrash(ask: true, always: false)
    let asked = try #require(mine.crashReport)
    #expect(asked.message == "EXC_BREAKPOINT SIGTRAP" && asked.stack == ["at Ensydo +0x1a2b"])
    #expect(asked.version.hasPrefix("0.1.0 · ") && asked.place == "crash · app")
    #expect(asked.state == .asking)
    await mine.send(asked)
    #expect(asked.state == .sent)
    mine.forget(try #require(mine.undoable))
    #expect(mine.crash == nil)
    await mine.tellCrash(ask: true, always: false)
    #expect(mine.undoable == nil)

    // By itself: once, and the app forgets it before that, not after the toast.
    var sent = 0
    mine.crashSent = { sent += 1 }
    mine.crashed(Crash(name: "EXC_CRASH SIGABRT", frames: [], at: crash.at, version: "0.1.0"))
    await mine.tellCrash(ask: true, always: true)
    #expect(sent == 1 && mine.undoable?.kind == "crashed" && mine.crashReport == nil)
    // One task's own change says nothing, and doesn't silence it.
    mine.undoable = Undoable(kind: "pinned")
    await mine.tellCrash(ask: true, always: true)
    #expect(sent == 1 && mine.undoable?.kind == "crashed")
    mine.close()
  }

  // @feature:settings.agents
  // @feature:settings.agent-keys
  // @feature:settings.api-keys
  @Test func keysAndAgentsAreMadeAndTakenBack() async throws {
    let server = try #require(server)
    let one = await Device().session()
    #expect(await one.signUp(server: server, email: email, password: password) == .signedIn)
    #expect(await one.confirmPassword(password) == nil)
    let access = ExternalAccess(one)
    await access.load()
    #expect(access.agents == [])
    #expect(access.keys == [])

    #expect(try await access.makeKey("Backup").get().text.contains(" --key "))
    // Its row comes after it.
    try await wait("the key's row") { access.keys?.isEmpty == false }
    let key = try #require(access.keys?.first)
    #expect(key.name == "Backup")
    #expect(!key.usedEver)
    #expect(await access.revokeKey(key.id) == nil)
    #expect(access.keys == [])

    let id = try await access.addAgent("Claude").get()
    #expect(access.agents?.map(\.name) == ["Claude"])
    #expect(await access.renameAgent(id, "Claudia") == nil)
    #expect(access.agents?.map(\.name) == ["Claudia"])
    let pairing = try await access.connect(id).get()
    #expect(pairing.command.contains(" --agent "))
    #expect(pairing.expires > .now)
    await access.loadAgents()
    #expect(access.agents?.first?.pairingExpiresAt != nil)
    await access.cancel(pairing)
    #expect(access.agents?.first?.pairingExpiresAt == nil)
    #expect(access.agents?.first?.sessions == [])

    #expect(try await access.makeKey("Cloud", for: id).get().login?.hasSuffix("--key -") == true)
    try await wait("the agent's key's row") { access.agentKeys[id]?.isEmpty == false }
    let its = try #require(access.agentKeys[id]?.first)
    #expect(its.name == "Cloud")
    #expect(await access.revokeKey(its.id, of: id) == nil)
    #expect(access.agentKeys[id] == [])
    #expect(await access.removeAgent(id) == nil)
    #expect(access.agents == [])
    one.close()
  }

  // @feature:account.sign-up
  // @feature:account.change-password
  // @feature:account.logout-others
  // @feature:account.safety-code
  // @feature:account.reauth
  @Test func anAccountIsMadeLookedAfterAndDeleted() async throws {
    let server = try #require(server)
    #expect(await ServerOffer.ask(server)?.signUp == true)
    let device = Device()
    let one = await device.session()
    #expect(await one.signUp(server: server, email: email, password: "short") == .failed("password_too_short"))
    #expect(device.files.isEmpty)
    #expect(await one.signUp(server: server, email: " \(email) ", password: password) == .signedIn)
    // Shown once, and gone when the user has it.
    #expect(one.newRecoveryKey?.isEmpty == false)
    #expect(one.recoveryUnsaved)
    one.keptRecoveryKey()
    #expect(one.newRecoveryKey == nil)
    #expect(!one.recoveryUnsaved)
    #expect(await one.emailConfirmed() != nil)
    #expect(await one.safetyCode()?.split(separator: " ").count == 8)

    let two = await Device().session()
    #expect(await two.signUp(server: server, email: email, password: password) == .failed("email_taken"))
    #expect(await two.signIn(server: server, email: email, password: password) == .signedIn)
    #expect(two.newRecoveryKey == nil)
    #expect(await two.safetyCode() == one.safetyCode())
    let devices = try await one.devices().get()
    #expect(devices.rows.count == 2)
    #expect(devices.rows.filter(\.current).count == 1)
    #expect(devices.others == 1)
    // Told apart from a browser (`Words.device`).
    #expect(devices.rows.map(\.name.browser) == [nil, nil])
    #expect(devices.rows.map(\.name.os) == ["iOS", "iOS"])
    #expect(devices.rows.map(\.mobile) == [true, true])
    let other = try #require(devices.rows.first { !$0.current })
    #expect(await one.logOut(device: other.id) == nil)
    #expect(try await one.devices().get().rows.count == 1)

    #expect(await one.changePassword(from: "not this one", to: "another good one") != nil)
    #expect(await one.changePassword(from: password, to: "another good one") == nil)
    let three = await Device().session()
    #expect(
      await three.signIn(server: server, email: email, password: password)
        == .failed("invalid_credentials"))
    #expect(
      await three.signIn(server: server, email: email, password: "another good one") == .signedIn)

    #expect(try await one.twoStep().get().on == false)
    if case .failure(let error) = await one.startTwoStep() {
      #expect(error.code == "reauth_required")
      #expect(await one.confirmPassword("not this one") == "invalid_credentials")
      #expect(await one.confirmPassword("another good one") == nil)
    }
    #expect(try await one.startTwoStep().get().uri.hasPrefix("otpauth://"))
    if case .failure(let error) = await one.confirmTwoStep(code: "000 000") {
      #expect(error.code == "wrong_code")
    } else {
      Issue.record("a wrong code turned it on")
    }

    let gone = try await shown(one, .deleteAccount([]), as: DeleteAccount.self, "delete account") {
      $0.ready
    }
    #expect(gone.lists.isEmpty)
    #expect(await one.deleteAccount(password: "not this one", lists: []) != nil)
    #expect(one.phase == .open)
    #expect(await one.deleteAccount(password: "another good one", lists: gone.handovers) == nil)
    #expect(one.phase == .welcome)
    #expect(one.left == .deleted)
    #expect(device.files.isEmpty)
    #expect(device.keys.read("profile") == nil)
    #expect(
      await one.signIn(server: server, email: email, password: "another good one")
        == .failed("invalid_credentials"))
    two.close()
    three.close()
  }

  // @feature:backup.recovery-key-new
  @Test func aNewRecoveryKeyIsTypedAgainBeforeItCounts() async throws {
    let server = try #require(server)
    let one = await Device().session()
    #expect(await one.signUp(server: server, email: email, password: password) == .signedIn)
    #expect(await one.makeRecoveryKey(password: "not this one") != .success(""))
    let key = try await one.makeRecoveryKey(password: password).get()
    #expect(key != one.newRecoveryKey)
    #expect(await one.saveRecoveryKey(typed: try #require(one.newRecoveryKey)) == "not_same")
    #expect(one.recoveryUnsaved)
    #expect(await one.saveRecoveryKey(typed: key) == nil)
    #expect(!one.recoveryUnsaved)
    one.close()
  }

  /// The account's keys on the server, asked with a device's token.
  private func keys(_ device: Device, put body: Data? = nil) async throws -> [String: Any] {
    let kept = try #require(device.keys.read("profile"))
    let profile = try #require(JSONSerialization.jsonObject(with: kept) as? [String: Any])
    let token = try #require(profile["token"] as? String)
    var request = URLRequest(url: try #require(server).appendingPathComponent("api/keys"))
    request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
    if let body {
      request.httpMethod = "PUT"
      request.httpBody = body
      request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    }
    let (data, answer) = try await URLSession.shared.data(for: request)
    #expect((answer as? HTTPURLResponse)?.statusCode == 200)
    return try JSONSerialization.jsonObject(with: data) as? [String: Any] ?? [:]
  }

  /// As after an admin set a new password: the password signs in, and opens nothing. The password's
  /// slot becomes another account's.
  private func lockAway(_ device: Device) async throws {
    let other = Device()
    let s = await other.session()
    let server = try #require(server)
    #expect(await s.signUp(server: server, email: "x" + email, password: password) == .signedIn)
    let foreign = try #require(try await keys(other)["blob"] as? [String: Any])
    s.close()
    let mine = try await keys(device)
    var blob = try #require(mine["blob"] as? [String: Any])
    blob["passphrase"] = foreign["passphrase"]
    let body = try JSONSerialization.data(
      withJSONObject: ["blob": blob, "rev": try #require(mine["rev"])])
    _ = try await keys(device, put: body)
  }

  /// The link as the other device reads it: `scanDeviceLink` takes https only, and the test
  /// server has none.
  private func asked(_ url: URL) throws -> DeviceAsk {
    let parts = try #require(url.fragment).split(separator: ".").map(String.init)
    try #require(parts.count == 3)
    return DeviceAsk(
      server: try #require(server).absoluteString, id: parts[0], keyHash: parts[1],
      secret: parts[2])
  }

  // @feature:account.unlock-other-device
  @Test func anUnlockedDeviceUnlocksAnother() async throws {
    let server = try #require(server)
    let first = Device()
    let made = await first.session()
    #expect(await made.signUp(server: server, email: email, password: password) == .signedIn)
    made.close()
    try await lockAway(first)
    // Started anew: the key it hands over is the one it kept.
    let one = await first.session()
    let two = await Device().session()
    #expect(
      await two.signIn(server: server, email: email, password: password)
        == .needsRecoveryKey(reset: true))
    let link = try await two.askLink().get()
    #expect(await two.checkLink() == .waiting)
    let ask = try asked(link)
    // Not the key the link names: nothing is handed over.
    let wrong = DeviceAsk(
      server: ask.server, id: ask.id, keyHash: String(ask.keyHash.reversed()), secret: ask.secret)
    #expect(await one.unlock(wrong) == .success(false))
    let elsewhere = DeviceAsk(
      server: "https://elsewhere.example", id: ask.id, keyHash: ask.keyHash, secret: ask.secret)
    #expect(await one.unlock(elsewhere) == .failure(AccountError("other_server")))
    #expect(await two.checkLink() == .waiting)
    #expect(await one.unlock(ask) == .success(true))
    #expect(await two.checkLink() == .ended(.signedIn))
    #expect(two.phase == .open)
    // Used up.
    #expect(await one.unlock(ask) == .success(false))
    #expect(!"\(ask)".contains(try #require(ask.secret)))
    one.close()
    two.close()
  }

  // @feature:account.unlock-recovery-key
  @Test func theRecoveryKeyOpensWhatThePasswordDoesNot() async throws {
    let server = try #require(server)
    let first = Device()
    let one = await first.session()
    #expect(await one.signUp(server: server, email: email, password: password) == .signedIn)
    let key = try #require(one.newRecoveryKey)
    try await lockAway(first)
    let two = await Device().session()
    #expect(
      await two.signIn(server: server, email: email, password: password)
        == .needsRecoveryKey(reset: true))
    #expect(await two.unlock(recoveryKey: "abc") == .failed("malformed_recovery_key"))
    #expect(await two.unlock(recoveryKey: key) == .signedIn)
    // The password opens it from then on.
    let three = await Device().session()
    #expect(await three.signIn(server: server, email: email, password: password) == .signedIn)
    one.close()
    two.close()
    three.close()
  }

  // @feature:account.unlock-other-device
  @Test func aCodeIsReadForThisAccountsServerOnly() async throws {
    let one = await Device().session()
    #expect(
      await one.signUp(server: try #require(server), email: email, password: password)
        == .signedIn)
    let code = String(repeating: "a", count: 22) + "." + String(repeating: "b", count: 43)
    #expect(
      one.otherDevice(" https://app.example.com/link#\(code) ") == .otherServer("app.example.com"))
    #expect(one.otherDevice("https://app.example.com/t/abc") == .notALink)
    #expect(one.otherDevice("") == .notALink)
    one.close()
  }

  // @feature:account.profile
  @Test func theProfileChanges() async throws {
    let server = try #require(server)
    let s = await Device().session()
    #expect(await s.signUp(server: server, email: email, password: password) == .signedIn)
    // The core makes it for the app in front, once a pull listed its space: a sync or two after
    // the sign-up.
    s.visible(true)
    for _ in 0..<20 where s.settings.shown.model?.profile == nil {
      await s.sync()
      try await Task.sleep(for: .milliseconds(200))
    }
    #expect(s.settings.shown.model?.profile != nil)
    s.editProfile(.name(" Kai "), .letters("ka"), .color("green"))
    let named = try await shown(s, .settings, as: Settings.self, "the name") {
      $0.profile?.name == "Kai"
    }
    #expect(named.profile?.initials == "KA")
    #expect(named.profile?.color == "green")
    s.editProfile(.letters(" "), .color(nil))
    let plain = try await shown(s, .settings, as: Settings.self, "no letters") {
      $0.profile?.initials == ""
    }
    #expect(plain.profile?.color == "")
    #expect(plain.profile?.name == "Kai")
    s.close()
  }

  // @feature:sync.live
  @Test func anotherDevicesChangeArrivesByItself() async throws {
    let server = try #require(server)
    let one = await Device().session()
    #expect(await one.signUp(server: server, email: email, password: password) == .signedIn)
    let two = await Device().session()
    #expect(await two.signIn(server: server, email: email, password: password) == .signedIn)
    // No window yet, no stream.
    #expect(two.stream?.started == false)
    two.visible(true)
    try await wait("the stream") { two.listening }
    let list = try #require(await one.createList("Home"))
    #expect(await one.sync())
    // Long before the next poll.
    try await wait("the list on the second device") {
      two.browse.shown.model?.areas.flatMap(\.lists).map(\.id) == [list]
    }
    two.visible(false)
    #expect(two.stream?.started == false)
    #expect(!two.listening)
    // Shown again it catches up.
    let other = try #require(await one.createList("Work"))
    #expect(await one.sync())
    two.visible(true)
    try await wait("the other list") {
      Set(two.browse.shown.model?.areas.flatMap(\.lists).map(\.id) ?? []) == [list, other]
    }
    one.close()
    two.close()
  }

  // @feature:tasks.instant-edits
  @Test func withoutItsServerItOpensAndKeepsWhatIsDone() async throws {
    let server = try #require(server)
    let phone = Device()
    let one = await phone.session()
    #expect(await one.signUp(server: server, email: email, password: password) == .signedIn)
    try await wait("the Inbox") { one.browse.shown.model?.inbox != nil }
    let inbox = try #require(one.browse.shown.model?.inbox?.id)
    #expect(await one.sync())
    one.close()

    // One that refuses, then one that takes the call and never answers.
    var added: [String] = []
    for gone in [try #require(URL(string: "http://127.0.0.1:9")), try silence()] {
      try move(phone, to: gone)
      let began = ContinuousClock.now
      let away = await phone.session()
      #expect(away.phase == .open)
      away.visible(true)
      try await wait("the Inbox") { away.browse.shown.model?.inbox?.id == inbox }
      added.append(try #require(await away.add("Task \(added.count) today", from: .list(inbox))))
      // Nothing here waited for the server.
      #expect(ContinuousClock.now - began < .seconds(5))
      away.close()
    }

    try move(phone, to: server)
    let back = await phone.session()
    #expect(await back.sync())
    let other = await Device().session()
    #expect(await other.signIn(server: server, email: email, password: password) == .signedIn)
    let today = ScreenModel<Today>(.today, other.hub)
    let showing = Task { await today.run() }
    defer { showing.cancel() }
    try await wait("both tasks on the other device") {
      Set(today.shown.model?.groups.flatMap(\.rows).map(\.id) ?? []) == Set(added)
    }
    back.close()
    other.close()
  }

  // @feature:sync.merge
  @Test func editsOfOneTaskOnTwoDevicesBothStay() async throws {
    let server = try #require(server)
    let one = await Device().session()
    #expect(await one.signUp(server: server, email: email, password: password) == .signedIn)
    let list = try #require(await one.createList("Home"))
    let id = try #require(await one.add("Water the plants", from: .list(list)))
    #expect(await one.sync())
    let two = await Device().session()
    #expect(await two.signIn(server: server, email: email, password: password) == .signedIn)

    let (a, b) = (ScreenModel<ListScreen>(.list(list), one.hub), ScreenModel<ListScreen>(.list(list), two.hub))
    let showing = [Task { await a.run() }, Task { await b.run() }]
    defer { for s in showing { s.cancel() } }
    func row(_ m: ScreenModel<ListScreen>) -> TaskRow? { m.shown.model?.parts.flatMap(\.rows).first?.task }
    try await wait("the task on both") { row(a)?.id == id && row(b)?.id == id }
    one.retitle(try #require(row(a)), "Water the ferns")
    two.prioritise([id], 3)
    for _ in 0..<3 {
      #expect(await one.sync())
      #expect(await two.sync())
    }
    for m in [a, b] {
      try await wait("both edits") { row(m)?.title == "Water the ferns" && row(m)?.priority == 3 }
    }
    one.close()
    two.close()
  }

  /// On screen from the start, the stream's first event asks for a sync of its own.
  @Test func aFirstSignInOnScreenMakesOneInbox() async throws {
    let server = try #require(server)
    for _ in 0..<5 {
      let s = await Device().session()
      s.visible(true)
      let email = "\(UUID().uuidString.lowercased())@example.com"
      var end: Session.SignIn?
      let up = Task { end = await s.signUp(server: server, email: email, password: password) }
      // A refused one ends it too: its phase stays `.welcome`.
      while end == nil && (s.phase == .welcome || s.phase == .opening) {
        s.online()
        s.visible(true)
        try await Task.sleep(for: .milliseconds(1))
      }
      await up.value
      try #require(end == .signedIn)
      try await wait("the Inbox") { s.browse.shown.model?.inbox != nil }
      #expect(await s.sync())
      // The stream's own sync may start right after this one: idle once both are through.
      try await wait("everything synced") { s.syncStatus == "idle" }
      #expect(s.browse.shown.model?.areas.flatMap(\.lists).isEmpty == true)
      s.close()
    }
  }

  /// Ended from another device: the data stays, and logging out still works.
  @Test func anEndedSessionKeepsTheDataUntilLoggedOut() async throws {
    let server = try #require(server)
    let phone = Device()
    let s = await phone.session()
    #expect(await s.signUp(server: server, email: email, password: password) == .signedIn)
    s.visible(true)
    try await wait("the stream") { s.listening }
    let profile = try JSON(text: String(decoding: #require(phone.keys.read("profile")), as: UTF8.self))
    var request = URLRequest(url: server.appendingPathComponent("api/auth/logout"))
    request.httpMethod = "POST"
    let token = try #require(profile["token"]?.string)
    request.setValue("Bearer \(token)", forHTTPHeaderField: "authorization")
    _ = try await URLSession.shared.data(for: request)

    #expect(await !s.sync())
    #expect(s.sessionEnded)
    let list = try #require(await s.createList("Home"))
    #expect(s.phase == .open)
    try await wait("the list") {
      s.browse.shown.model?.areas.flatMap(\.lists).map(\.id) == [list]
    }
    guard case .unsynced = await s.signOut() else {
      Issue.record("changes were dropped without a word")
      return
    }
    // It stays logged in, so it goes on trying.
    #expect(s.stream?.started == true)
    #expect(await s.signOut(force: true) == .signedOut)
    #expect(s.stream == nil)
    #expect(phone.files.isEmpty)
  }

  @Test func aCallThatIsRefusedFindsOutThatTheLoginEnded() async throws {
    let server = try #require(server)
    let phone = Device()
    let s = await phone.session()
    #expect(await s.signUp(server: server, email: email, password: password) == .signedIn)
    #expect(await s.sync())
    let profile = try JSON(text: String(decoding: #require(phone.keys.read("profile")), as: UTF8.self))
    var request = URLRequest(url: server.appendingPathComponent("api/auth/logout"))
    request.httpMethod = "POST"
    let token = try #require(profile["token"]?.string)
    request.setValue("Bearer \(token)", forHTTPHeaderField: "authorization")
    _ = try await URLSession.shared.data(for: request)
    #expect(!s.sessionEnded)
    #expect(await s.sharing.owned(inGroup: UUID().uuidString.lowercased()) == nil)
    try await wait("the end of the login") { s.sessionEnded }
    #expect(s.problem == nil)
  }

  /// A login ended from another device, with a list the server never got.
  private func ended(_ phone: Device, _ server: URL) async throws -> (Session, list: String) {
    let s = await phone.session()
    #expect(await s.signUp(server: server, email: email, password: password) == .signedIn)
    let profile = try JSON(text: String(decoding: #require(phone.keys.read("profile")), as: UTF8.self))
    var request = URLRequest(url: server.appendingPathComponent("api/auth/logout"))
    request.httpMethod = "POST"
    let token = try #require(profile["token"]?.string)
    request.setValue("Bearer \(token)", forHTTPHeaderField: "authorization")
    _ = try await URLSession.shared.data(for: request)
    #expect(await !s.sync())
    try #require(s.sessionEnded)
    #expect(s.problem == nil, "told twice")
    return (s, try #require(await s.createList("Never synced")))
  }

  private func lists(_ s: Session) -> [String] {
    s.browse.shown.model?.areas.flatMap(\.lists).map(\.id) ?? []
  }

  @Test func anEndedLoginGoesOnWithItsChanges() async throws {
    let server = try #require(server)
    let phone = Device()
    let (s, list) = try await ended(phone, server)
    let store = try #require(phone.files.first { $0.hasSuffix(".db") })
    #expect(await s.logInAgain())
    #expect(s.phase == .welcome)
    #expect(s.loginEnded == .init(server: server, email: email))
    #expect(try phone.keys.read("profile") == nil)
    #expect(phone.files.contains(store))
    // The app is closed at the start, and a password mistyped: it waits on.
    let again = await phone.session()
    #expect(again.phase == .welcome)
    #expect(again.loginEnded?.email == email)
    #expect(
      await again.signIn(server: server, email: email, password: "not the password")
        == .failed("invalid_credentials"))
    #expect(again.loginEnded != nil)
    #expect(await again.signIn(server: server, email: email.uppercased(), password: password) == .signedIn)
    #expect(again.loginEnded == nil)
    try await wait("the list that never reached the server") { lists(again) == [list] }
    #expect(await again.sync())
    #expect(!again.sessionEnded)
    // The server has it now: another device finds it.
    let other = await Device().session()
    #expect(await other.signIn(server: server, email: email, password: password) == .signedIn)
    try await wait("the list on another device") { lists(other) == [list] }
    // And it opens as ever.
    again.close()
    let next = await phone.session()
    #expect(next.phase == .open)
    try await wait("the list after a start") { lists(next) == [list] }
    #expect(await next.signOut() == .signedOut)
    #expect(phone.files.isEmpty)
    other.close()
  }

  /// By itself, without asking: off screen it waits until the app is shown, and what's typed until
  /// then is kept for the next log-in.
  // @feature:account.login
  @Test func anEndedLoginLocksOnceTheAppIsShown() async throws {
    let server = try #require(server)
    let phone = Device()
    let (s, list) = try await ended(phone, server)
    // The recovery key is shown this once: never locked over it.
    s.visible(true)
    try await Task.sleep(for: .milliseconds(1500))
    #expect(s.phase == .open)
    s.visible(false)
    s.keptRecoveryKey()
    try await Task.sleep(for: .milliseconds(1500))
    #expect(s.phase == .open, "locked off screen")
    s.visible(true)
    try await wait("the pages gone") { s.locking }
    // A page going away writes what was typed in it.
    let late = try #require(await s.createList("Typed as it locked"))
    try await wait("the log-in") { s.phase == .welcome }
    #expect(!s.locking)
    #expect(s.loginEnded == .init(server: server, email: email))
    #expect(try phone.keys.read("over") == nil)
    #expect(await s.signIn(server: server, email: email, password: password) == .signedIn)
    try await wait("both lists") { Set(lists(s)) == [list, late] }
    // Logged in again it stays open.
    #expect(await s.sync())
    try await Task.sleep(for: .milliseconds(1200))
    #expect(s.phase == .open)
    s.close()
  }

  /// Not a word is lost to it: it waits for a form with text in it, and what a closed one left is
  /// there after the log-in, for nobody else.
  // @feature:account.login
  @Test func anEndedLoginKeepsWhatIsBeingTyped() async throws {
    let server = try #require(server)
    let phone = Device()
    let (s, _) = try await ended(phone, server)
    s.keptRecoveryKey()
    let form = UUID()
    s.unsaved(form, true)
    s.visible(true)
    try await Task.sleep(for: .milliseconds(2200))
    #expect(s.phase == .open && !s.locking, "locked over what's being typed")
    // Closed with it, as the sheet of a new task does.
    var rest = NewTask.Draft()
    rest.notes = "the long one"
    rest.files = [
      try #require(await s.files.take(Data([1]), name: "a.jpg", type: "image/jpeg", for: .newTask))
    ]
    s.leave("Call the pl", rest, in: s.openStore)
    s.feedback.text = "It would be ni"
    s.importer.type("Milk\nBread")
    // A file picked for a comment holds it too, once no form does.
    let file = try #require(await s.files.take(Data("page".utf8), name: "a.txt", type: "text/plain"))
    s.files.add([file], toCommentOn: "t")
    s.unsaved(form, false)
    try await Task.sleep(for: .milliseconds(2200))
    #expect(s.phase == .open && !s.locking, "locked over a picked file")
    // An opened one's plaintext goes with the lock.
    let opened = s.files.folder.appendingPathComponent("opened")
    try Data("plain".utf8).write(to: opened)
    s.files.remove(file, fromCommentOn: "t")
    try await wait("the log-in") { s.phase == .welcome }
    #expect(!FileManager.default.fileExists(atPath: s.files.folder.path))
    #expect(s.takeUnadded() == nil)
    #expect(s.feedback.text.isEmpty)
    #expect(s.importer.text.isEmpty)
    // Another account on this phone doesn't see it.
    let other = "\(UUID().uuidString.lowercased())@example.com"
    #expect(await s.signUp(server: server, email: other, password: password) == .signedIn)
    #expect(s.takeUnadded() == nil)
    #expect(s.feedback.text.isEmpty)
    #expect(s.importer.text.isEmpty)
    #expect(await s.signOut(force: true) == .signedOut)
    #expect(await s.signIn(server: server, email: email, password: password) == .signedIn)
    let left = try #require(s.takeUnadded())
    #expect(left.title == "Call the pl")
    #expect(left.rest == rest)
    #expect(s.takeUnadded() == nil)
    #expect(s.feedback.text == "It would be ni")
    #expect(s.importer.text == "Milk\nBread")
    // Signed out for good, nothing of it stays.
    s.leave("Call the pl", rest, in: s.openStore)
    #expect(await s.signOut() == .files(1))
    #expect(await s.signOut(force: true) == .signedOut)
    #expect(s.unadded.isEmpty)
    #expect(s.unsent.isEmpty)
  }

  /// Only the server's own "unauthenticated" ends a login, not a Wi-Fi's log-in page or a proxy.
  // @feature:account.login
  @Test(arguments: [
    (401, ""), (401, "<html>Log in to the Wi-Fi</html>"), (401, #"{"error":"other"}"#),
    (500, "unavailable"),
  ])
  func anotherErrorOfTheSyncEndsNoLogin(status: Int, body: String) async throws {
    let server = try #require(server)
    let phone = Device()
    let s = await phone.session()
    #expect(await s.signUp(server: server, email: email, password: password) == .signedIn)
    s.keptRecoveryKey()
    s.close()
    let (wifi, asked) = try answering(status, body)
    try move(phone, to: wifi)
    let there = await phone.session()
    #expect(there.phase == .open)
    there.visible(true)
    #expect(await !there.sync())
    #expect(asked.it, "nothing asked it")
    try await Task.sleep(for: .milliseconds(1500))
    #expect(!there.sessionEnded)
    #expect(there.phase == .open)
    #expect(try phone.keys.read("over") == nil)
    there.close()
  }

  /// Stopped before it could lock, the app starts at the log-in, without asking the server.
  @Test func anEndedLoginLocksAtTheNextStart() async throws {
    let server = try #require(server)
    let phone = Device()
    let (s, list) = try await ended(phone, server)
    s.close()
    try move(phone, to: #require(URL(string: "http://127.0.0.1:9")))
    // Its entry too, as a lock cut short leaves it.
    let profile = try #require(phone.keys.read("profile"))
    try phone.keys.write("ended", Data("[".utf8) + profile + Data("]".utf8))
    let next = await phone.session()
    #expect(next.phase == .welcome)
    #expect(!next.locking)
    #expect(next.loginEnded?.email == email)
    #expect(try phone.keys.read("over") == nil)
    let there = try #require(phone.keys.read("ended"))
    var all = try #require(JSONSerialization.jsonObject(with: there) as? [[String: Any]])
    all[0]["server"] = server.absoluteString
    try phone.keys.write("ended", JSONSerialization.data(withJSONObject: all))
    let again = await phone.session()
    #expect(await again.signIn(server: server, email: email, password: password) == .signedIn)
    try await wait("the list") { lists(again) == [list] }
    again.close()
  }

  // MARK: Continue with the browser

  /// The browser's half: signed in as `web`, it says yes to `page` and seals the data's key to the
  /// app's. The address it goes back to.
  private func answers(_ page: URL, _ web: Device, sealing: Bool = true) async throws -> URL {
    let server = try #require(server)
    let fragment = try #require(page.fragment)
    let asked = try #require(URLComponents(string: "?\(fragment)")?.queryItems)
    func part(_ name: String) throws -> String {
      let one = asked.first { $0.name == name }
      return try #require(one?.value)
    }
    let kept = try #require(web.keys.read("profile"))
    let token = try #require(
      (JSONSerialization.jsonObject(with: kept) as? [String: Any])?["token"] as? String)
    func send(_ method: String, _ path: String, _ body: [String: String]) async throws -> [String: Any] {
      var ask = URLRequest(url: server.appending(path: "api/\(path)"))
      ask.httpMethod = method
      ask.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
      ask.setValue("application/json", forHTTPHeaderField: "Content-Type")
      ask.httpBody = try JSONEncoder().encode(body)
      let (data, answer) = try await URLSession.shared.data(for: ask)
      try #require((200..<300).contains((answer as? HTTPURLResponse)?.statusCode ?? 0))
      return (try? JSONSerialization.jsonObject(with: data) as? [String: Any]) ?? [:]
    }
    let told = try await send(
      "POST", "auth/app-handoff", ["challenge": part("c"), "state": part("s")])
    let link = try #require(told["link"] as? String)
    if sealing {
      // The browser has the app's key from the page. Here a server that knows only that answers.
      let key = try part("k")
      let (stand, heard) = try answering(200, #"{"publicKey":"\#(key)"}"#)
      try move(web, to: stand)
      let one = await web.session()
      let ask = DeviceAsk(
        server: stand.absoluteString, id: link, keyHash: try keyHash(key), secret: nil)
      #expect(await one.unlock(ask) == .success(true))
      one.close()
      // Matched outside the check: what it was sent has keys in it, and a failed check is logged.
      let put = heard.text.firstMatch(of: /"sealed":"([^"]+)"/)?.output.1
      let sealed = try #require(put)
      _ = try await send("PUT", "links/\(link)", ["sealed": String(sealed)])
    }
    let redirect = try #require(told["redirect"] as? String)
    return try #require(URL(string: redirect))
  }

  /// A device key's hash as a link carries it (the kernel's `device_link_key_hash`).
  private func keyHash(_ key: String) throws -> String {
    let python = Process()
    python.executableURL = URL(filePath: "/usr/bin/env")
    python.arguments = [
      "python3", "-c",
      """
      import sys, base64, hashlib
      k = base64.urlsafe_b64decode(sys.argv[1] + '=' * (-len(sys.argv[1]) % 4))
      h = hashlib.blake2b(b'ensydo device link key v2\\0' + k, digest_size=32).digest()
      print(base64.urlsafe_b64encode(h).decode().rstrip('='), end='')
      """, key,
    ]
    let out = Pipe()
    python.standardOutput = out
    try python.run()
    let hash = String(decoding: out.fileHandleForReading.readDataToEndOfFile(), as: UTF8.self)
    python.waitUntilExit()
    return hash
  }

  // @feature:account.app-handoff
  @Test func theBrowserSignsTheAppIn() async throws {
    let server = try #require(server)
    let web = Device()
    let made = await web.session()
    #expect(await made.signUp(server: server, email: email, password: password) == .signedIn)
    let list = try #require(await made.createList("From the browser"))
    #expect(await made.sync())
    made.close()

    let phone = Device()
    let app = await phone.session()
    let page = try await app.startBrowser(server: server).get()
    #expect(page.absoluteString.hasPrefix("\(server.absoluteString)/app-signin#"))
    let back = try await answers(page, web)
    #expect(back.scheme == Session.browserScheme)
    #expect(await app.finishBrowser(back) == .signedIn)
    #expect(app.phase == .open)
    #expect(app.email == email)
    try await wait("the list") { lists(app).contains(list) }
    app.close()
    // Open again at the next start.
    let again = await phone.session()
    #expect(again.phase == .open)
    #expect(again.email == email)
    // Used up, and nothing waits any more.
    #expect(await again.finishBrowser(back) == .failed("expired"))
    again.close()
  }

  // @feature:account.app-handoff
  @Test func aBrowserThatCannotOpenTheDataSignsNobodyIn() async throws {
    let server = try #require(server)
    let web = Device()
    let made = await web.session()
    #expect(await made.signUp(server: server, email: email, password: password) == .signedIn)
    made.close()

    let phone = Device()
    let app = await phone.session()
    let page = try await app.startBrowser(server: server).get()
    let back = try await answers(page, web, sealing: false)
    #expect(await app.finishBrowser(back) == .failed("handoff_no_key"))
    #expect(app.phase == .welcome)
    #expect(phone.files.isEmpty)

    // Another sign-in's answer isn't this one's.
    _ = try await app.startBrowser(server: server).get()
    #expect(await app.finishBrowser(back) == .failed("other_login"))
    // Closed in the browser: nothing stays.
    _ = try await app.startBrowser(server: server).get()
    await app.cancelSignIn()
    #expect(phone.files.isEmpty)
    #expect(await app.finishBrowser(back) == .failed("expired"))
    // And the password still works.
    #expect(await app.signIn(server: server, email: email, password: password) == .signedIn)
    app.close()
  }

  // @feature:account.app-handoff
  @Test func theBrowserIsOfferedWhereItCanComeBack() throws {
    #expect(!Session.signsInWithBrowser(try #require(URL(string: "https://app.ensydo.com"))))
    #expect(Session.signsInWithBrowser(try #require(URL(string: "https://tasks.example.org"))))
  }

  // @feature:account.remove-ended
  @Test func anEndedLoginsDataCanBeRemoved() async throws {
    let server = try #require(server)
    let phone = Device()
    let (s, _) = try await ended(phone, server)
    // Not while it's open.
    await s.removeEnded()
    #expect(s.phase == .open)
    #expect(await s.logInAgain())
    #expect(!phone.files.isEmpty)
    await s.removeEnded()
    #expect(s.loginEnded == nil)
    #expect(s.left == .loggedOut)
    #expect(phone.files.isEmpty)
    #expect(try phone.keys.read("ended") == nil)
    let next = await phone.session()
    #expect(next.phase == .welcome)
    #expect(next.loginEnded == nil)
    // The account itself is as it was.
    #expect(await next.signIn(server: server, email: email, password: password) == .signedIn)
    #expect(lists(next).isEmpty)
    next.close()
  }

  /// Tapped twice, the second one must not take the store's only key with it.
  @Test func loggingInAgainTwiceKeepsTheKey() async throws {
    let server = try #require(server)
    let phone = Device()
    let (s, list) = try await ended(phone, server)
    async let first = s.logInAgain()
    async let second = s.logInAgain()
    #expect(await [first, second].filter { $0 }.count == 1)
    #expect(s.loginEnded?.email == email)
    #expect(try phone.keys.read("ended") != nil)
    #expect(await s.signIn(server: server, email: email, password: password) == .signedIn)
    try await wait("the list") { lists(s) == [list] }
    s.close()
  }

  /// One that can't be opened stays where it is, and no log-in fails for it.
  @Test func aWaitingStoreThatDoesNotOpenStopsNobody() async throws {
    let server = try #require(server)
    let elsewhere = await Device().session()
    #expect(await elsewhere.signUp(server: server, email: email, password: password) == .signedIn)
    elsewhere.close()
    let phone = Device()
    var waiting = Session.Profile(server: server, storageKey: try newStorageKey(seed: Session.random32()))
    waiting.email = email
    try FileManager.default.createDirectory(at: phone.folder, withIntermediateDirectories: true)
    let file = phone.folder.appendingPathComponent("\(waiting.store).db")
    let broken = Data(repeating: 7, count: 8192)
    try broken.write(to: file)
    try phone.keys.write("ended", JSONEncoder().encode([waiting]))
    let s = await phone.session()
    #expect(s.loginEnded?.email == email)
    #expect(await s.signIn(server: server, email: email, password: password) == .signedIn)
    #expect(await s.sync())
    #expect(try Data(contentsOf: file) == broken)
    #expect(s.loginEnded?.email == email)
    s.close()
  }

  @Test func aServerIsTheSameWithItsUsualPort() throws {
    func name(_ url: String) throws -> String { Session.name(of: try #require(URL(string: url))) }
    #expect(try name("https://example.com:443/") == name("HTTPS://Example.com"))
    #expect(try name("http://nas:80") == name("http://nas"))
    #expect(try name("https://example.com:80") != name("https://example.com"))
  }

  @Test func anotherAccountLeavesAnEndedLoginsDataAlone() async throws {
    let server = try #require(server)
    let phone = Device()
    let (s, list) = try await ended(phone, server)
    #expect(await s.logInAgain())
    let theirs = "\(UUID().uuidString.lowercased())@example.com"
    let elsewhere = await Device().session()
    #expect(await elsewhere.signUp(server: server, email: theirs, password: password) == .signedIn)
    #expect(await elsewhere.sync())
    elsewhere.close()
    #expect(await s.signIn(server: server, email: theirs, password: password) == .signedIn)
    #expect(await s.sync())
    #expect(lists(s).isEmpty)
    #expect(s.loginEnded?.email == email)
    #expect(await s.signOut() == .signedOut)
    #expect(await s.signIn(server: server, email: email, password: password) == .signedIn)
    try await wait("the first account's list") { lists(s) == [list] }
    #expect(await s.sync())
    s.close()
  }

  /// Stopped between two steps of it, the app opens as before or shows the log-in.
  @Test func anEndedLoginStoppedHalfwayIsPutRight() async throws {
    let server = try #require(server)
    let phone = Device()
    let (s, list) = try await ended(phone, server)
    let profile = try #require(phone.keys.read("profile"))
    s.close()
    // The entry is written, the core hasn't let go, and that it's over couldn't be written.
    try phone.keys.delete("over")
    try phone.keys.write("ended", Data("[".utf8) + profile + Data("]".utf8))
    let opened = await phone.session()
    #expect(opened.phase == .open)
    #expect(opened.loginEnded == nil)
    #expect(try phone.keys.read("ended") == nil)
    try await wait("the list") { lists(opened) == [list] }
    #expect(await !opened.sync())
    #expect(await opened.logInAgain())
    // The core let go, the profile is still there.
    try phone.keys.write("profile", profile)
    let shut = await phone.session()
    #expect(shut.phase == .welcome)
    #expect(shut.loginEnded?.email == email)
    #expect(try phone.keys.read("profile") == nil)
    #expect(await shut.signIn(server: server, email: email, password: password) == .signedIn)
    try await wait("the list again") { lists(shut) == [list] }
    // Signed in, the entry still there.
    shut.close()
    try phone.keys.write("ended", Data("[".utf8) + profile + Data("]".utf8))
    let last = await phone.session()
    #expect(last.phase == .open)
    #expect(last.loginEnded == nil)
    last.close()
  }

  @Test func plainHttpStaysInTheOwnNetwork() async throws {
    let s = await Device().session()
    let far = try #require(URL(string: "http://example.com"))
    #expect(
      await s.signIn(server: far, email: email, password: password) == .failed("plain_http"))
    #expect(
      await s.signUp(server: far, email: email, password: password) == .failed("plain_http"))
    #expect(s.phase == .welcome)
  }

  @Test func aWrongPasswordLeavesNothingBehind() async throws {
    let server = try #require(server)
    let device = Device()
    let s = await device.session()
    let end = await s.signIn(server: server, email: email, password: password)
    #expect(end == .failed("invalid_credentials"))
    #expect(s.phase == .welcome)
    #expect(device.files.isEmpty)
    #expect(try device.keys.read("profile") == nil)
    // Local mode still starts.
    await s.startLocal()
    #expect(s.phase == .open)
  }

  @Test func aServerThatIsNotThereSaysSo() async throws {
    let s = await Device().session()
    let nowhere = try #require(URL(string: "http://127.0.0.1:9"))
    #expect(
      await s.signIn(server: nowhere, email: email, password: password) == .failed("unreachable"))
    #expect(s.phase == .welcome)
  }

  /// The password, then the code of the authenticator app: a mistyped one can be typed again.
  @Test func twoStepAsksForTheCode() async throws {
    let server = try #require(server)
    let device = Device()
    let one = await device.session()
    let up = await one.signUp(server: server, email: email, password: password)
    #expect(up == .signedIn)
    let profile = try JSON(text: String(decoding: #require(device.keys.read("profile")), as: UTF8.self))
    let token = try #require(profile["token"]?.string)
    func post(_ path: String, _ body: JSON) async throws -> JSON {
      var request = URLRequest(url: server.appendingPathComponent(path))
      request.httpMethod = "POST"
      request.httpBody = Data(body.text.utf8)
      request.setValue("application/json", forHTTPHeaderField: "content-type")
      request.setValue("Bearer \(token)", forHTTPHeaderField: "authorization")
      return try JSON(text: String(decoding: await URLSession.shared.data(for: request).0, as: UTF8.self))
    }
    let secret = try #require(try await post("api/two-step/setup", [:])["secret"]?.string)
    let now = Int64(Date.now.timeIntervalSince1970) / 30
    let on = try await post("api/two-step/confirm", ["code": .string(try Self.totp(secret, now))])
    #expect(on["error"] == nil)

    let two = await Device().session()
    #expect(await two.signIn(server: server, email: email, password: password) == .twoStep)
    #expect(two.phase == .welcome)
    #expect(await two.signIn(code: "000 000") == .failed("wrong_code"))
    // The code after the one used above: each counts once, and the next is taken early.
    #expect(await two.signIn(code: try Self.totp(secret, now + 1)) == .signedIn)
    #expect(two.phase == .open)
  }

  /// What the authenticator app shows (RFC 6238), its HMAC by openssl: Linux's Swift has none.
  static func totp(_ base32: String, _ step: Int64) throws -> String {
    let letters = Array("ABCDEFGHIJKLMNOPQRSTUVWXYZ234567")
    var bits = "", key = ""
    for c in base32 {
      let n = String(try #require(letters.firstIndex(of: c)), radix: 2)
      bits += String(repeating: "0", count: 5 - n.count) + n
    }
    while bits.count >= 8 {
      key += String(format: "%02x", Int(bits.prefix(8), radix: 2)!)
      bits.removeFirst(8)
    }
    let openssl = Process()
    openssl.executableURL = URL(fileURLWithPath: "/usr/bin/env")
    openssl.arguments = ["openssl", "dgst", "-sha1", "-mac", "HMAC", "-macopt", "hexkey:\(key)", "-binary"]
    let (typed, said) = (Pipe(), Pipe())
    openssl.standardInput = typed
    openssl.standardOutput = said
    try openssl.run()
    typed.fileHandleForWriting.write(withUnsafeBytes(of: step.bigEndian) { Data($0) })
    try typed.fileHandleForWriting.close()
    let mac = [UInt8](said.fileHandleForReading.readDataToEndOfFile())
    try #require(mac.count == 20)
    let at = Int(mac[19] & 15)
    let word = mac[at..<at + 4].reduce(UInt32(0)) { $0 << 8 | UInt32($1) } & 0x7fff_ffff
    return String(format: "%06d", Int(word % 1_000_000))
  }
}
