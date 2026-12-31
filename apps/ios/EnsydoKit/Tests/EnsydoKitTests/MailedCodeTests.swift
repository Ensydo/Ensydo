import Foundation
#if canImport(FoundationNetworking)
  import FoundationNetworking
#endif
import Testing

@testable import EnsydoKit

private let env = ProcessInfo.processInfo.environment
/// A server that mails (`MAILS=1 server.sh`, apps/ios/README.md), and the folder its mails go to.
private let server = env["ENSYDO_TEST_MAIL_SERVER"].flatMap { URL(string: $0) }
private let mails = env["ENSYDO_TEST_MAILS"].map { URL(filePath: $0) }
private let password = "a long Enough one 42"

/// What only a server that mails asks for: codes and links from an email.
@MainActor
@Suite(.enabled(if: server != nil && mails != nil), .aFew)
struct MailedCodeTests {
  private typealias Device = AccountTests.Device
  private let email = "\(UUID().uuidString.lowercased())@example.com"

  private func wait(_ what: String, _ there: () -> Bool) async throws {
    for _ in 0..<1000 {
      if there() { return }
      try await Task.sleep(for: .milliseconds(10))
    }
    Issue.record("never: \(what)")
  }

  /// The oldest first.
  private static func mailed(in folder: URL) -> [URL] {
    ((try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)) ?? [])
      .filter { $0.pathExtension == "txt" }
      .sorted { $0.lastPathComponent < $1.lastPathComponent }
  }

  /// The mail to `address` after the first `known`, once it came.
  private func mail(to address: String, after known: Int = 0) async throws -> String {
    let folder = try #require(mails).appending(path: address)
    var all: [URL] = []
    try await wait("a mail to \(address)") {
      all = Self.mailed(in: folder)
      return all.count > known
    }
    return try String(contentsOf: try #require(all.dropFirst(known).first), encoding: .utf8)
  }

  private func code(to address: String, after known: Int = 0) async throws -> String {
    let text = try await mail(to: address, after: known)
    return String(try #require(text.firstMatch(of: /\b\d{6}\b/), "no code in: \(text)").output)
  }

  /// A code that isn't `right`.
  private func wrong(_ right: String) -> String { right == "123456" ? "654321" : "123456" }

  private func signedUp(_ device: Device) async throws -> Session {
    let s = await device.session()
    #expect(await s.signUp(server: try #require(server), email: email, password: password) == .mailedCode)
    let sent = try await code(to: email)
    #expect(await s.signUp(server: try #require(server), email: email, password: password, code: sent) == .signedIn)
    return s
  }

  // @feature:account.sign-up
  @Test func aSignUpAsksForTheMailedCode() async throws {
    let server = try #require(server)
    let device = Device()
    let s = await device.session()
    #expect(await s.signUp(server: server, email: email, password: password) == .mailedCode)
    #expect(s.phase == .welcome)
    let sent = try await code(to: email)
    let end = await s.signUp(server: server, email: email, password: password, code: wrong(sent))
    guard case .failed = end else {
      Issue.record("a wrong code gave \(end)")
      return
    }
    #expect(s.phase == .welcome)
    // As it's copied from a mail, with a blank in it.
    let spaced = " \(sent.prefix(3)) \(sent.suffix(3)) "
    #expect(await s.signUp(server: server, email: email, password: password, code: spaced) == .signedIn)
    #expect(s.newRecoveryKey != nil)
    #expect(await s.emailConfirmed() == true)
    let other = await Device().session()
    #expect(await other.signIn(server: server, email: email, password: password) == .signedIn)
  }

  // @feature:reminders.email
  @Test func remindersCanBeEmailed() async throws {
    let device = Device()
    let s = try await signedUp(device)
    #expect(await s.reminderEmails() == .init(address: email, confirmed: true, on: false))
    #expect(await s.setReminderEmails(true))
    #expect(await s.reminderEmails()?.on == true)
    // The server mails at the next full minute, and was told the time only.
    let due = Date(timeIntervalSinceNow: 75)
    let at = Calendar.current.dateComponents([.hour, .minute], from: due)
    let day = Calendar.current.isDateInToday(due) ? "today" : "tomorrow"
    let words = String(format: "Secret errand %@ %02d:%02d", day, at.hour ?? 0, at.minute ?? 0)
    let task = try #require(await s.add(words, from: .other))
    s.when(task, .reminder(minutes: 0, on: true, ofDeadline: false))
    let folder = try #require(mails).appending(path: email)
    for _ in 0..<150 where Self.mailed(in: folder).count < 2 {
      _ = await s.sync()
      try await Task.sleep(for: .seconds(1))
    }
    let mail = try await mail(to: email, after: 1)
    #expect(mail.lowercased().contains("reminder"))
    #expect(!mail.contains("errand"))
    #expect(s.problem == nil)
  }

  // @feature:account.change-email
  @Test func anAccountMovesWithTheMailedCode() async throws {
    let server = try #require(server)
    let device = Device()
    let one = try await signedUp(device)
    let two = await Device().session()
    #expect(await two.signIn(server: server, email: email, password: password) == .signedIn)
    let task = try #require(await one.add("Before the move", from: .today))
    #expect(await one.sync())

    let next = "new-\(email)"
    // A wrong password mails nothing to anybody.
    #expect(
      await one.changeEmail(to: next, password: "not this one")
        == .failure(AccountError("invalid_credentials")))
    #expect(!FileManager.default.fileExists(atPath: try #require(mails).appending(path: next).path))
    #expect(
      await one.changeEmail(to: " \(next.uppercased())", password: password) == .success(.codeSent(next)))
    let first = try await code(to: next)
    // Nothing moved yet, and not by a code that isn't it.
    #expect(one.email == email)
    let end = await one.changeEmail(to: next, password: password, code: wrong(first))
    guard case .failure = end else {
      Issue.record("a wrong code gave \(end)")
      return
    }
    #expect(one.email == email)
    #expect(await one.emailConfirmed() == true)
    #expect(one.email == email)

    // A new code: it's that one that counts.
    #expect(await one.changeEmail(to: next, password: password) == .success(.codeSent(next)))
    let second = try await code(to: next, after: 1)
    #expect(
      await one.changeEmail(to: next, password: password, code: "\(second.prefix(3)) \(second.suffix(3))")
        == .success(.moved(next)))
    #expect(one.email == next)
    #expect(await one.emailConfirmed() == true)
    #expect(await one.sync())

    // The other device stays logged in and hears of it.
    #expect(await two.sync())
    #expect(await two.emailConfirmed() == true)
    #expect(two.email == next)

    // Kept over a start; the new address opens the data, the old one nothing.
    one.close()
    let again = await device.session()
    #expect(again.email == next)
    let three = await Device().session()
    #expect(
      await three.signIn(server: server, email: email, password: password)
        == .failed("invalid_credentials"))
    #expect(await three.signIn(server: server, email: next, password: password) == .signedIn)
    #expect(await three.sync())
    let card = ScreenModel<TaskCard>(.task(task), three.hub)
    let showing = Task { await card.run() }
    defer { showing.cancel() }
    try await wait("the task on the new device") { card.shown.model?.row.title == "Before the move" }
  }

  /// The link in the newest mail after the first `known`. The core takes only https ones, and the
  /// tests' server has none.
  private func link(after known: Int = 1) async throws -> PasswordReset {
    let text = try await mail(to: email, after: known)
    let url = try #require(text.firstMatch(of: /http:\/\/localhost:8082\/\S+/)).output
    let read = try #require(PasswordReset(text: "https" + url.dropFirst(4)))
    #expect(read.email == email)
    return PasswordReset(server: try #require(server), email: read.email, token: read.token)
  }

  private func lists(_ s: Session) -> [String] {
    s.browse.shown.model?.areas.flatMap(\.lists).map(\.id) ?? []
  }

  /// The server ends the device's login, as when it was logged out from another one.
  private func end(_ device: Device, _ s: Session) async throws {
    let profile = try JSON(text: String(decoding: #require(device.keys.read("profile")), as: UTF8.self))
    var request = URLRequest(url: try #require(server).appendingPathComponent("api/auth/logout"))
    request.httpMethod = "POST"
    request.setValue("Bearer \(try #require(profile["token"]?.string))", forHTTPHeaderField: "authorization")
    _ = try await URLSession.shared.data(for: request)
    #expect(await !s.sync())
    try #require(s.sessionEnded)
  }

  private let next = "another long 1 of these"

  @Test func aResetLinkKnowsItsServer() throws {
    let link = try #require(
      PasswordReset(text: "https://tasks.example.org:8443/reset-password#token=abc&email=a%40example.org"))
    #expect(link.isFor(try #require(URL(string: "https://TASKS.example.org:8443/"))))
    #expect(!link.isFor(try #require(URL(string: "https://example.org"))))
    // Only a test's own server, with the link's host and port, is taken in its place.
    let test = try #require(URL(string: "http://tasks.example.org:8443"))
    #expect(link.reached(at: test).server == test)
    #expect(link.reached(at: URL(string: "http://example.org:8443")) == link)
    #expect(link.reached(at: nil) == link)
  }

  // @feature:account.forgot-password
  // @feature:account.reset-recovery-key
  @Test func theRecoveryKeyKeepsTheTasksOverAReset() async throws {
    let server = try #require(server)
    let one = try await signedUp(Device())
    let key = try #require(one.newRecoveryKey)
    let list = try #require(await one.createList("Stays"))
    #expect(await one.sync())
    one.close()

    let phone = await Device().session()
    #expect(await phone.forgotPassword(server: server, email: email) == nil)
    // The same answer for an address without an account: it isn't told whether there is one.
    #expect(await phone.forgotPassword(server: server, email: "nobody-\(email)") == nil)
    #expect(phone.phase == .welcome)
    let link = try await link()
    #expect(!"\(link) \(String(reflecting: link))".contains(link.token))

    let check = try await phone.checkReset(link).get()
    #expect(check == ResetCheck(hasData: true, passkeys: false, twoStep: false, step: .key))
    #expect(
      await phone.checkReset(link, recoveryKey: "not a key")
        == .failure(ResetProblem(code: "malformed_recovery_key", step: .key)))
    #expect(
      await phone.checkReset(link, recoveryKey: String(repeating: "A", count: 32))
        == .failure(ResetProblem(code: "wrong_recovery_key", step: .key)))
    #expect(try await phone.checkReset(link, recoveryKey: key).get().step == .password)
    // Nothing is set without the key, nor with a password that's too short.
    #expect(
      await phone.resetPassword(link, to: next, .nothingToOpen)
        == ResetProblem(code: "keys_required", step: .key))
    #expect(
      await phone.resetPassword(link, to: "short", .recoveryKey(key))
        == ResetProblem(code: "password_too_short", step: nil))
    #expect(phone.phase == .welcome)
    #expect(await phone.resetPassword(link, to: next, .recoveryKey(key)) == nil)
    #expect(phone.phase == .open)
    #expect(phone.newRecoveryKey == nil)
    #expect(phone.revoked == nil)
    #expect(await phone.sync())
    try await wait("the list from before") { lists(phone) == [list] }

    // Used: it sets no other password, and the new one is the one that works.
    let third = await Device().session()
    #expect(await third.checkReset(link) == .failure(ResetProblem(code: "invalid_token", step: .forgot)))
    #expect(!third.loginWaits)
    #expect(
      await third.signIn(server: server, email: email, password: password)
        == .failed("invalid_credentials"))
    #expect(await third.signIn(server: server, email: email, password: next) == .signedIn)
    #expect(await third.sync())
    try await wait("the list with the new password") { lists(third) == [list] }
  }

  // @feature:account.start-over
  @Test func withoutTheRecoveryKeyTheAccountStartsOver() async throws {
    let server = try #require(server)
    let device = Device()
    let phone = try await signedUp(device)
    let old = try #require(phone.newRecoveryKey)
    #expect(await phone.createList("Goes") != nil)
    #expect(await phone.sync())
    // Its login ended with a change the server never got: that goes with the rest.
    try await end(device, phone)
    #expect(await phone.createList("Goes unsynced") != nil)
    #expect(await phone.logInAgain())
    let stale = try #require(device.files.first { $0.hasSuffix(".db") })

    #expect(await phone.forgotPassword(server: server, email: email) == nil)
    let link = try await link()
    #expect(try await phone.checkReset(link).get().step == .key)
    #expect(
      await phone.resetPassword(link, to: "short", .startOver)
        == ResetProblem(code: "password_too_short", step: nil))
    // Not deleted before the server took it.
    #expect(phone.loginEnded?.email == email)
    #expect(device.files.contains(stale))
    #expect(await phone.resetPassword(link, to: next, .startOver) == nil)
    #expect(phone.phase == .open)
    #expect(phone.loginEnded == nil)
    #expect(!device.files.contains(stale))
    let key = try #require(phone.newRecoveryKey)
    #expect(key != old)
    #expect(phone.recoveryUnsaved)
    #expect(await phone.sync())
    #expect(lists(phone).isEmpty)
    #expect(await phone.checkRecoveryKey(old) == .success(false))
    #expect(await phone.checkRecoveryKey(key) == .success(true))
    let list = try #require(await phone.createList("New"))
    #expect(await phone.sync())
    let other = await Device().session()
    #expect(await other.signIn(server: server, email: email, password: next) == .signedIn)
    #expect(await other.sync())
    try await wait("only the new list") { lists(other) == [list] }
  }

  /// A login that ended on this phone waits with a change of its own: the reset brings it along.
  // @feature:account.reset-recovery-key
  @Test func aResetKeepsWhatThisPhoneHadNotSynced() async throws {
    let server = try #require(server)
    let device = Device()
    let phone = try await signedUp(device)
    let key = try #require(phone.newRecoveryKey)
    try await end(device, phone)
    let list = try #require(await phone.createList("Never synced"))
    #expect(await phone.logInAgain())
    #expect(await phone.forgotPassword(server: server, email: email) == nil)
    let link = try await link()
    #expect(try await phone.checkReset(link).get().step == .key)
    // Given up on halfway, it waits on.
    await phone.cancelSignIn()
    #expect(phone.loginEnded?.email == email)
    #expect(await phone.resetPassword(link, to: next, .recoveryKey(key)) == nil)
    #expect(phone.loginEnded == nil)
    try await wait("the list the server never got") { lists(phone) == [list] }
    #expect(await phone.sync())
    let other = await Device().session()
    #expect(await other.signIn(server: server, email: email, password: next) == .signedIn)
    #expect(await other.sync())
    try await wait("the list elsewhere") { lists(other) == [list] }
  }

  // @feature:account.forgot-password
  @Test func aResetAsksForTheSecondStepToo() async throws {
    let server = try #require(server)
    let one = try await signedUp(Device())
    let key = try #require(one.newRecoveryKey)
    let secret = try await one.startTwoStep().get().secret
    let now = Int64(Date.now.timeIntervalSince1970) / 30
    let codes = try await one.confirmTwoStep(code: try AccountTests.totp(secret, now)).get()
    let phone = await Device().session()
    #expect(await phone.forgotPassword(server: server, email: email) == nil)
    // The second mail says that two-step sign-in was turned on.
    let link = try await link(after: 2)
    #expect(try await phone.checkReset(link).get() == ResetCheck(hasData: true, passkeys: false, twoStep: true, step: .key))
    #expect(try await phone.checkReset(link, recoveryKey: key).get().step == .code)
    #expect(
      await phone.resetPassword(link, to: next, .recoveryKey(key))
        == ResetProblem(code: "code_required", step: .code))
    #expect(
      await phone.resetPassword(link, to: next, .recoveryKey(key), code: "000 000")
        == ResetProblem(code: "wrong_code", step: nil))
    let backup = try #require(codes.first)
    #expect(await phone.resetPassword(link, to: next, .recoveryKey(key), code: backup) == nil)
    #expect(phone.phase == .open)
  }

  @Test func aResetLinkIsFoundInWhatWasPasted() throws {
    let url = "https://tasks.example.com/reset-password#token=abc&email=ana%40example.com"
    let link = try #require(PasswordReset(text: "Set a new password:\n\(url)\nIt works once."))
    #expect(link.server == URL(string: "https://tasks.example.com"))
    #expect(link.email == "ana@example.com")
    #expect(PasswordReset(text: "https://tasks.example.com/join#token=abc") == nil)
    #expect(PasswordReset(text: "") == nil)
  }
}
