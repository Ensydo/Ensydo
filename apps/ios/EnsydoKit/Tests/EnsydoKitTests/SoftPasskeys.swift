import EnsydoCore
import Foundation
#if canImport(CryptoKit)
  import CryptoKit
#endif

@testable import EnsydoKit

/// Passkeys in software: it answers as the system's sheet does once the user said yes ("none"
/// attestation, ES256). One of them is one password manager, synced between the tests' devices.
actor SoftPasskeys: PasskeySheet {
  enum Prf { case none, always, onlySigning }

  private struct Key {
    let id: Data
    let user: Data
    let domain: String
    let signer: Signer
    let secret: Data
  }

  private let origin: String
  private let hosts: Set<String>
  private var prf: Prf
  private var keys: [Key] = []
  /// What the next asks end with instead.
  private var failures: [String] = []
  private(set) var asked = 0

  init(origin: String, prf: Prf = .always, hosts: Set<String> = ["localhost"]) {
    (self.origin, self.prf, self.hosts) = (origin, prf, hosts)
  }

  func fail(_ codes: String...) { failures = codes }
  func set(_ prf: Prf) { self.prf = prf }

  nonisolated func serves(_ host: String) -> Bool { hosts.contains(host) }

  func ask(_ ask: PasskeyAsk) async -> PasskeyAnswer {
    asked += 1
    if !failures.isEmpty { return .failed(failures.removeFirst()) }
    do {
      switch ask.kind {
      case .create(_, let user, let except):
        if keys.contains(where: { except.contains($0.id) }) { return .failed("exists") }
        let key = Key(
          id: Self.random(16), user: user, domain: ask.domain, signer: try Signer(),
          secret: Self.random(32))
        keys.append(key)
        var about = Self.about(ask.domain, attached: true)
        about += Data(count: 16) + Data([0, UInt8(key.id.count)]) + key.id
        about += Data([0xA5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21, 0x58, 0x20])
        about += key.signer.point.prefix(32) + Data([0x22, 0x58, 0x20]) + key.signer.point.suffix(32)
        // {"fmt": "none", "attStmt": {}, "authData": …}
        let statement =
          Data([0xA3, 0x63]) + Data("fmt".utf8) + Data([0x64]) + Data("none".utf8) + Data([0x67])
          + Data("attStmt".utf8) + Data([0xA0, 0x68]) + Data("authData".utf8)
          + Data([0x58, UInt8(about.count)]) + about
        return .created(
          id: key.id, client: client("webauthn.create", ask.challenge), attestation: statement,
          prf: prf != .none, secrets: prf == .always ? secrets(key, ask.inputs) : [])
      case .get(let among):
        guard
          let key = keys.last(where: {
            $0.domain == ask.domain && (among.isEmpty || among.contains($0.id))
          })
        else { return .failed("none") }
        let (client, about) = (client("webauthn.get", ask.challenge), Self.about(ask.domain, attached: false))
        return .signed(
          id: key.id, client: client, authenticator: about,
          signature: try key.signer.sign(about + sha256(bytes: client)), user: key.user,
          secrets: prf == .none ? [] : secrets(key, ask.inputs))
      }
    } catch { return .failed("failed") }
  }

  private func secrets(_ key: Key, _ inputs: [Data]) -> [Data] {
    inputs.map { sha256(bytes: key.secret + $0) }
  }

  private func client(_ type: String, _ challenge: Data) -> Data {
    Data(#"{"type":"\#(type)","challenge":"\#(challenge.base64URL)","origin":"\#(origin)"}"#.utf8)
  }

  /// The domain, that the user was there and was checked, that it's synced, and no counter.
  private static func about(_ domain: String, attached: Bool) -> Data {
    sha256(bytes: Data(domain.utf8)) + Data([attached ? 0x5D : 0x1D]) + Data(count: 4)
  }

  private static func random(_ count: Int) -> Data {
    Data((0..<count).map { _ in UInt8.random(in: .min ... .max) })
  }
}

#if canImport(CryptoKit)
  private struct Signer {
    private let key = P256.Signing.PrivateKey()
    init() throws {}
    var point: Data { key.publicKey.rawRepresentation }
    func sign(_ bytes: Data) throws -> Data { try key.signature(for: bytes).derRepresentation }
  }
  private func sha256(bytes: Data) -> Data { Data(SHA256.hash(data: bytes)) }
#else
  /// Linux has no CryptoKit: the `openssl` command.
  private struct Signer {
    private let file = FileManager.default.temporaryDirectory.appending(path: "\(UUID().uuidString).pem")
    let point: Data
    init() throws {
      _ = try openssl(["ecparam", "-genkey", "-name", "prime256v1", "-noout", "-out", file.path])
      point = Data(try openssl(["ec", "-in", file.path, "-pubout", "-outform", "DER"]).suffix(64))
    }
    func sign(_ bytes: Data) throws -> Data { try openssl(["dgst", "-sha256", "-sign", file.path], bytes) }
  }
  private func sha256(bytes: Data) -> Data {
    (try? openssl(["dgst", "-sha256", "-binary"], bytes)) ?? Data()
  }
  private func openssl(_ arguments: [String], _ input: Data = Data()) throws -> Data {
    let run = Process()
    let (to, from) = (Pipe(), Pipe())
    run.executableURL = URL(filePath: "/usr/bin/openssl")
    run.arguments = arguments
    (run.standardInput, run.standardOutput, run.standardError) = (to, from, FileHandle.nullDevice)
    try run.run()
    try to.fileHandleForWriting.write(contentsOf: input)
    try to.fileHandleForWriting.close()
    let out = try from.fileHandleForReading.readToEnd() ?? Data()
    run.waitUntilExit()
    guard run.terminationStatus == 0 else { throw CocoaError(.executableLoad) }
    return out
  }
#endif
