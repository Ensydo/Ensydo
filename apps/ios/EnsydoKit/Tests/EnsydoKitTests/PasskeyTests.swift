import EnsydoCore
import Foundation
import Testing

@testable import EnsydoKit

/// What goes between the core and the system's passkey sheet.
struct PasskeyMessageTests {
  private func op(_ kind: String, _ request: JSON) -> JSON {
    ["op": .string(kind), "request": .string(request.text), "immediate": false]
  }

  @Test func aRequestIsRead() throws {
    let prf: JSON = ["prf": ["eval": ["first": "AQ", "second": "Ag"]]]
    let new = try #require(
      PasskeyAsk(
        op(
          "create",
          [
            "challenge": "-_8", "rp": ["id": "example.org", "name": "Ensydo"],
            "user": ["id": "dQ", "name": "ana@example.org"], "excludeCredentials": [["id": "eA"]],
            "extensions": prf,
          ]), host: "tasks.example.org"))
    #expect(new.kind == .create(name: "ana@example.org", user: Data("u".utf8), except: [Data("x".utf8)]))
    #expect(new.domain == "example.org")
    #expect(new.challenge == Data([0xFB, 0xFF]))
    #expect(new.inputs == [Data([1]), Data([2])])
    // Without a domain it's the server's own.
    let old = try #require(PasskeyAsk(op("get", ["challenge": "AQ"]), host: "tasks.example.org"))
    #expect(old.kind == .get(among: []))
    #expect(old.domain == "tasks.example.org")
    #expect(old.inputs.isEmpty)
    #expect(PasskeyAsk(op("get", ["rpId": "example.org"]), host: "example.org") == nil)
    #expect(PasskeyAsk(op("other", ["challenge": "AQ"]), host: "example.org") == nil)
    #expect(PasskeyAsk(op("create", ["challenge": "AQ"]), host: "example.org") == nil)
  }

  @Test func anAnswerIsWrittenAsABrowserDoes() throws {
    #expect(PasskeyAnswer.failed("exists").json == ["answer": "passkeyFailed", "code": "exists"])
    let signed = PasskeyAnswer.signed(
      id: Data([0xFB, 0xFF]), client: Data([1]), authenticator: Data([2]), signature: Data([3]),
      user: nil, secrets: [Data([4]), Data([5])])
    #expect(signed.json["answer"] == "passkey")
    let json = try JSON(text: #require(signed.json["response"]?.string))
    #expect(json["id"] == "-_8")
    #expect(json["response"]?["signature"] == "Aw")
    #expect(json["response"]?["userHandle"] == nil)
    #expect(json["clientExtensionResults"]?["prf"]?["results"] == ["first": "BA", "second": "BQ"])
    let made = PasskeyAnswer.created(
      id: Data([1]), client: Data([1]), attestation: Data([2]), prf: true, secrets: [])
    let new = try JSON(text: #require(made.json["response"]?.string))
    #expect(new["clientExtensionResults"]?["prf"] == ["enabled": true])
    // Nothing of it in what's printed.
    #expect("\(signed) \(String(reflecting: signed))" == "PasskeyAnswer PasskeyAnswer")
    var dumped = ""
    dump(signed, to: &dumped)
    #expect(!dumped.contains("bytes"))
  }
}

/// The server's passkeys are for `localhost`, the host of its address, not for 127.0.0.1.
private func local(_ name: String) -> URL? {
  ProcessInfo.processInfo.environment[name].flatMap { URL(string: $0) }?.port
    .flatMap { URL(string: "http://localhost:\($0)") }
}
private let server = local("ENSYDO_TEST_SERVER")

/// Passkeys against a real server, with a password manager in software.
@MainActor
@Suite(.enabled(if: server != nil), .aFew)
struct PasskeyTests {
  private let email = "\(UUID().uuidString.lowercased())@example.com"
  private let password = "a long Enough one 42"

  private func session(_ sheet: SoftPasskeys?) async -> Session {
    let s = Session(
      keys: MemoryKeys(),
      folder: FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString))
    s.passkeySheet = sheet
    await s.start()
    return s
  }

  private func signedUp(_ sheet: SoftPasskeys?) async throws -> Session {
    let s = await session(sheet)
    #expect(await s.signUp(server: try #require(server), email: email, password: password) == .signedIn)
    return s
  }

  private func sheet(_ prf: SoftPasskeys.Prf = .always) throws -> SoftPasskeys {
    SoftPasskeys(origin: try #require(server).absoluteString, prf: prf)
  }

  private func lists(_ s: Session) async throws -> [String] {
    #expect(await s.sync())
    for _ in 0..<500 where s.browse.shown.model == nil { try await Task.sleep(for: .milliseconds(10)) }
    return s.browse.shown.model?.areas.flatMap(\.lists).map(\.id) ?? []
  }

  // @feature:account.passkeys
  // @feature:account.login-passkey
  // @feature:account.unlock-passkey
  @Test(arguments: [SoftPasskeys.Prf.always, .onlySigning])
  func onePasskeySignsInAndOpensTheData(_ prf: SoftPasskeys.Prf) async throws {
    let server = try #require(server)
    let sheet = try sheet(prf)
    let one = try await signedUp(sheet)
    #expect(one.usesPasskeys(server))
    #expect(try await one.passkeys().get().isEmpty)
    #expect(await one.addPasskey() == .success(true))
    // One that tells its secret only when it signs is asked twice.
    #expect(await sheet.asked == (prf == .always ? 1 : 2))
    let mine = try #require(try await one.passkeys().get().first)
    #expect(mine.unlocks)
    #expect(!mine.used)
    // Another one of the same password manager isn't made.
    #expect(await one.addPasskey() == .failure(AccountError("exists")))
    let list = try #require(await one.createList("Garden"))
    #expect(await one.sync())

    let two = await session(sheet)
    #expect(await two.signIn(passkeyAt: server) == .signedIn)
    #expect(two.phase == .open)
    #expect(two.email == email)
    #expect(two.newRecoveryKey == nil)
    #expect(try await lists(two) == [list])
    #expect(try await two.passkeys().get().first?.used == true)

    // Removed, it signs nobody in, and the password still does.
    #expect(await two.remove(passkey: mine.id) == nil)
    #expect(try await two.passkeys().get().isEmpty)
    let three = await session(sheet)
    #expect(await three.signIn(passkeyAt: server) == .failed("unknown_passkey"))
    #expect(three.phase == .welcome)
    #expect(await three.signIn(server: server, email: email, password: password) == .signedIn)
  }

  // @feature:account.unlock-passkey
  @Test func oneThatOnlySignsInCanUnlockLater() async throws {
    let server = try #require(server)
    let sheet = try sheet(.none)
    let one = try await signedUp(sheet)
    #expect(await one.addPasskey() == .success(false))
    let mine = try #require(try await one.passkeys().get().first)
    #expect(!mine.unlocks)
    #expect(await one.unlocksToo(passkey: mine.id) == .success(false))

    let two = await session(sheet)
    #expect(await two.signIn(passkeyAt: server) == .failed("passkey_cant_unlock"))
    // Nothing of the try stays here.
    #expect(two.phase == .welcome)
    #expect(two.loginEnded == nil)

    await sheet.set(.onlySigning)
    #expect(await one.unlocksToo(passkey: mine.id) == .success(true))
    #expect(try await one.passkeys().get().first?.unlocks == true)
    #expect(await two.signIn(passkeyAt: server) == .signedIn)
  }

  // @feature:account.login-passkey
  @Test func aClosedSheetChangesNothing() async throws {
    let server = try #require(server)
    let sheet = try sheet()
    let one = try await signedUp(sheet)
    await sheet.fail("cancelled", "none", "failed")
    #expect(await one.addPasskey() == .failure(AccountError("cancelled")))
    #expect(try await one.passkeys().get().isEmpty)
    let two = await session(sheet)
    #expect(await two.signIn(passkeyAt: server) == .failed("none"))
    #expect(await two.signIn(passkeyAt: server) == .failed("failed"))
    #expect(two.phase == .welcome)
    #expect(await two.signIn(server: server, email: email, password: password) == .signedIn)
  }

  // @feature:account.passkeys
  @Test func withoutTheAppsDomainTheyAreOnlyListedAndRemoved() async throws {
    let server = try #require(server)
    let one = try await signedUp(try sheet())
    #expect(await one.addPasskey() == .success(true))
    let two = await session(SoftPasskeys(origin: "", hosts: ["example.org"]))
    #expect(!two.usesPasskeys(server))
    #expect(!two.usesPasskeys(nil))
    #expect(await two.signIn(passkeyAt: server) == .failed("none"))
    #expect(await two.signIn(server: server, email: email, password: password) == .signedIn)
    #expect(await two.addPasskey() == .failure(AccountError("none")))
    let mine = try #require(try await two.passkeys().get().first)
    #expect(await two.remove(passkey: mine.id) == nil)
    #expect(try await one.passkeys().get().isEmpty)
  }

  // @feature:account.reauth
  @Test func aPasskeyConfirmsItsTheUser() async throws {
    let sheet = try sheet()
    let one = try await signedUp(sheet)
    #expect(await one.addPasskey() == .success(true))
    #expect(await one.confirmWithPasskey() == nil)
    await sheet.fail("cancelled")
    #expect(await one.confirmWithPasskey() == "cancelled")
  }
}
