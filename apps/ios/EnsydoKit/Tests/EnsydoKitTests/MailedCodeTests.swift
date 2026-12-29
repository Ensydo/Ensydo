import Foundation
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

  // @feature:account.forgot-password
  @Test func aForgottenPasswordGetsALink() async throws {
    let server = try #require(server)
    let s = try await signedUp(Device())
    s.close()
    let phone = await Device().session()
    #expect(await phone.forgotPassword(server: server, email: email) == nil)
    let text = try await mail(to: email, after: 1)
    #expect(text.contains("http://localhost:8082/"), "no link in: \(text)")
    // The same answer for an address without an account: it isn't told whether there is one.
    #expect(await phone.forgotPassword(server: server, email: "nobody-\(email)") == nil)
    #expect(phone.phase == .welcome)
  }
}
