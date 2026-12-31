import EnsydoCore
import Foundation

/// One of the account's passkeys, as the core lists it (`PasskeyRow`).
// @feature:account.passkeys
public struct Passkey: Decodable, Hashable, Sendable, Identifiable {
  public let id: String
  /// Where it lives, if that's known: "iCloud Keychain".
  public let provider: String?
  /// It opens the data too; else it only signs in.
  public let unlocks: Bool
  /// Nil: just now.
  public let created: Devices.Ago?
  public let used: Bool
  /// Nil, if it was used: just now.
  public let usedAgo: Devices.Ago?
}

/// What the core wants of the system's passkey sheet (WebAuthn's options). The core never tells
/// what it's for; the answer goes back to it as it is.
public struct PasskeyAsk: Sendable {
  public enum Kind: Hashable, Sendable {
    /// A new one for this user, unless one of `except` is there already.
    case create(name: String, user: Data, except: [Data])
    /// One of `among`; empty: any of the server's.
    case get(among: [Data])
  }

  public let kind: Kind
  /// The domain the passkey belongs to.
  public let domain: String
  public let challenge: Data
  /// What the passkey turns into the secrets that open the data (the PRF extension).
  public let inputs: [Data]

  /// Reads the core's effect; `host` is the server's, for a request that names no domain.
  init?(_ op: JSON, host: String) {
    guard let request = op["request"]?.string.flatMap({ try? JSON(text: $0) }),
      let challenge = Self.bytes(request["challenge"])
    else { return nil }
    func ids(_ key: String) -> [Data] {
      (request[key]?.array ?? []).compactMap { Self.bytes($0["id"]) }
    }
    let domain: String?
    switch op["op"]?.string {
    case "create":
      guard let user = Self.bytes(request["user"]?["id"]), let name = request["user"]?["name"]?.string
      else { return nil }
      kind = .create(name: name, user: user, except: ids("excludeCredentials"))
      domain = request["rp"]?["id"]?.string
    case "get":
      kind = .get(among: ids("allowCredentials"))
      domain = request["rpId"]?.string ?? host
    default: return nil
    }
    guard let domain, !domain.isEmpty else { return nil }
    self.domain = domain
    self.challenge = challenge
    let eval = request["extensions"]?["prf"]?["eval"]
    inputs = ["first", "second"].compactMap { Self.bytes(eval?[$0]) }
  }

  private static func bytes(_ json: JSON?) -> Data? { json?.string.flatMap(Data.init(base64URL:)) }
}

/// What the system's sheet gave back. Holds the secrets that open the data: shown and logged nowhere.
public enum PasskeyAnswer: Sendable, CustomStringConvertible, CustomReflectable {
  /// `secrets`: what it made of `inputs`; `prf`: it can, even if it didn't now.
  case created(id: Data, client: Data, attestation: Data, prf: Bool, secrets: [Data])
  case signed(
    id: Data, client: Data, authenticator: Data, signature: Data, user: Data?, secrets: [Data])
  /// `cancelled`, `none`, `exists` or `failed`.
  case failed(String)

  public var description: String { "PasskeyAnswer" }
  public var customMirror: Mirror { Mirror(self, children: [:]) }

  /// The core's `Answer`: the credential as a browser writes it.
  var json: JSON {
    switch self {
    case .failed(let code): return ["answer": "passkeyFailed", "code": .string(code)]
    case .created(let id, let client, let attestation, let prf, let secrets):
      return Self.credential(
        id, ["clientDataJSON": Self.text(client), "attestationObject": Self.text(attestation),
          "transports": ["internal", "hybrid"]], prf: prf, secrets)
    case .signed(let id, let client, let authenticator, let signature, let user, let secrets):
      var response: [String: JSON] = [
        "clientDataJSON": Self.text(client), "authenticatorData": Self.text(authenticator),
        "signature": Self.text(signature),
      ]
      if let user { response["userHandle"] = Self.text(user) }
      return Self.credential(id, response, prf: nil, secrets)
    }
  }

  private static func text(_ bytes: Data) -> JSON { .string(bytes.base64URL) }

  private static func credential(
    _ id: Data, _ response: [String: JSON], prf: Bool?, _ secrets: [Data]
  ) -> JSON {
    var extensions: [String: JSON] = [:]
    if let prf { extensions["enabled"] = .bool(prf) }
    if !secrets.isEmpty {
      extensions["results"] = .object(
        Dictionary(zip(["first", "second"], secrets.map(text))) { first, _ in first })
    }
    let credential: JSON = [
      "id": text(id), "rawId": text(id), "type": "public-key", "response": .object(response),
      "clientExtensionResults": ["prf": .object(extensions)],
    ]
    return ["answer": "passkey", "response": .string(credential.text)]
  }
}

/// The system's passkey sheet, or a test's stand-in.
public protocol PasskeySheet: Sendable {
  /// Whether passkeys of this server can be used in the app at all: iOS lets an app use only the
  /// domains it's registered for.
  func serves(_ host: String) -> Bool
  func ask(_ ask: PasskeyAsk) async -> PasskeyAnswer
}

extension Session {
  /// Whether the server's passkeys can sign in, be added and unlock here. Listing and removing them
  /// works without.
  public func usesPasskeys(_ server: URL?) -> Bool {
    guard let host = server.flatMap(Self.host) else { return false }
    return passkeySheet?.serves(host) == true
  }

  nonisolated private static func host(_ server: URL) -> String? { server.host()?.lowercased() }

  /// Carries out the core's `passkey` effect for the server at `server`.
  nonisolated static func carryOut(_ op: JSON, _ server: URL?, _ sheet: (any PasskeySheet)?) async -> JSON {
    let host = server.flatMap(host) ?? ""
    guard let sheet, sheet.serves(host) else { return PasskeyAnswer.failed("none").json }
    guard let ask = PasskeyAsk(op, host: host) else { return PasskeyAnswer.failed("failed").json }
    return await sheet.ask(ask).json
  }

  private var passkeyHost: JSON { .string(server.flatMap(Self.host) ?? "") }

  // MARK: Signing in

  /// Signs in with one of this device's passkeys for the server, which opens the data too. The user
  /// closing the sheet is `cancelled`.
  // @feature:account.login-passkey
  // @feature:account.unlock-passkey
  public func signIn(passkeyAt server: URL) async -> SignIn {
    guard phase == .welcome, !signingIn else { return .failed("busy") }
    signingIn = true
    defer { signingIn = false }
    if let problem = await prepare(server, "", again: .sameServer) { return .failed(problem) }
    return await signedIn(
      run(
        [
          "feature": "account", "event": "passkeySignIn", "now": now,
          "serverHost": .string(Self.host(server) ?? ""),
        ], call: "passkeySignIn"))
  }

  // MARK: Settings

  // @feature:account.passkeys
  public func passkeys() async -> Result<[Passkey], AccountError> {
    await account("passkeys").flatMap { result in
      guard let rows = result["rows"],
        let all = try? JSONDecoder().decode([Passkey].self, from: Data(rows.text.utf8))
      else { return .failure(AccountError("failed")) }
      return .success(all)
    }
  }

  /// Adds one of this device's: true when it unlocks too, not only signs in. `reauth_required`:
  /// the server wants the user confirmed first.
  // @feature:account.passkeys
  public func addPasskey() async -> Result<Bool, AccountError> {
    await account("addPasskey", ["serverHost": passkeyHost]).map { $0["unlocks"]?.bool == true }
  }

  /// Makes one that only signs in unlock too; false when it can't.
  // @feature:account.unlock-passkey
  public func unlocksToo(passkey id: String) async -> Result<Bool, AccountError> {
    await account("enablePasskeyUnlock", ["serverHost": passkeyHost, "id": .string(id)])
      .map { $0["unlocks"]?.bool == true }
  }

  public func remove(passkey id: String) async -> String? {
    await failure("removePasskey", ["id": .string(id)])
  }

  /// "Confirm it's you" with a passkey, as `confirmPassword`.
  // @feature:account.reauth
  public func confirmWithPasskey() async -> String? {
    await failure("reauthPasskey", ["serverHost": passkeyHost])
  }

  private func failure(_ event: String, _ fields: [String: JSON]) async -> String? {
    if case .failure(let error) = await account(event, fields) { return error.code }
    return nil
  }
}

extension Data {
  init?(base64URL text: String) {
    let plain = text.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
    self.init(base64Encoded: plain + String(repeating: "=", count: (4 - plain.count % 4) % 4))
  }

  var base64URL: String {
    base64EncodedString().replacingOccurrences(of: "+", with: "-")
      .replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
  }
}
