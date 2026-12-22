import Foundation
#if canImport(FoundationNetworking)
  import FoundationNetworking
#endif
import Testing

@testable import EnsydoKit

private let server = ProcessInfo.processInfo.environment["ENSYDO_TEST_SERVER"].flatMap {
  URL(string: $0)
}

/// Sign-in and sync against a real server, two devices of one account. Runs when
/// ENSYDO_TEST_SERVER names one that takes sign-ups (apps/ios/README.md).
@MainActor
@Suite(.enabled(if: server != nil))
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
    #expect(await two.signIn(server: server, email: email, password: password) == .signedIn)
    let today = ScreenModel<Today>(.today, two.hub)
    let showing = Task { await today.run() }
    defer { showing.cancel() }
    try await wait("the task on the second device") { today.shown.model?.groups.first?.rows.first?.id == id }
    #expect(two.browse.shown.model?.areas.flatMap(\.lists).map(\.name) == ["Home"])
    // One Inbox, the first device's.
    #expect(two.browse.shown.model?.inbox?.id == one.browse.shown.model?.inbox?.id)

    // Pushed by itself, a moment after the tap.
    two.complete([id])
    let back = ScreenModel<Today>(.today, one.hub)
    let watching = Task { await back.run() }
    defer { watching.cancel() }
    for _ in 0..<40 where back.shown.model?.done.first?.id != id {
      await one.sync()
      try await Task.sleep(for: .milliseconds(100))
    }
    #expect(back.shown.model?.done.first?.id == id)

    // Opened again: unlocked with what the device keeps, signed out: nothing left of it.
    two.close()
    let again = await phone.session()
    #expect(again.phase == .open)
    #expect(again.server == server)
    #expect(await again.sync())
    let out = await again.signOut()
    #expect(out == .signedOut)
    #expect(again.phase == .welcome)
    #expect(phone.files.isEmpty)
    #expect(try phone.keys.read("profile") == nil)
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
    #expect(await one.signUp(server: server, email: email, password: password) == .signedIn)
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
  private static func totp(_ base32: String, _ step: Int64) throws -> String {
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
