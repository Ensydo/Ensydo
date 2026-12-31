import EnsydoCore
import Foundation

/// The core's word for an account call that didn't work: `unreachable`, `wrong_password`, …
public struct AccountError: Error, Hashable, Sendable {
  public let code: String
  init(_ code: String) { self.code = code }
}

/// What a server offers before anybody is signed in.
public struct ServerOffer: Hashable, Sendable {
  /// Anyone may make an account.
  public var signUp: Bool
  /// Only with an invitation.
  public var inviteOnly: Bool
  /// A forgotten password can be set anew by email.
  public var reset: Bool
}

/// Two-step sign-in, as the server has it.
public struct TwoStep: Decodable, Hashable, Sendable {
  public let on: Bool
  /// When it was turned on (ms).
  public let since: Int64?
  /// The backup codes left.
  public let backupCodes: Int
}

/// The secret an authenticator app is set up with. Never logged.
public struct TwoStepSetup: Decodable, Hashable, Sendable {
  public let secret: String
  /// In groups, to type.
  public let grouped: String
  /// `otpauth://…`, which an authenticator app opens or scans.
  public let uri: String
}

/// The account's signed-in devices.
public struct Devices: Decodable, Hashable, Sendable {
  public struct Name: Decodable, Hashable, Sendable {
    /// `unknown`, `app`, `cli`, `extension`, `browser`.
    public let kind: String
    public let browser: String?
    public let os: String?
  }
  public struct Ago: Decodable, Hashable, Sendable {
    public let unit: String
    public let count: Int?
  }
  public struct Row: Decodable, Hashable, Sendable, Identifiable {
    public let id: String
    public let name: Name
    public let mobile: Bool
    /// This one.
    public let current: Bool
    public let active: Ago?
    public let created: Ago?
  }
  public let rows: [Row]
  /// How many "Sign out all others" would end.
  public let others: Int
}

/// Delete account's page: the shared lists the user owns, and who could keep each
/// (`screens/delete_account.rs`).
public struct DeleteAccount: Decodable, Hashable, Sendable {
  public struct Handover: Decodable, Hashable, Sendable {
    public let list: String
    /// The member who keeps it; nil deletes it for everyone.
    public let to: String?
    public init(list: String, to: String?) { (self.list, self.to) = (list, to) }
    var json: JSON { ["list": .string(list), "to": JSON(to)] }
  }
  public struct Heir: Decodable, Hashable, Sendable, Identifiable {
    public let id: String
    public let name: String
  }
  public struct List: Decodable, Hashable, Sendable, Identifiable {
    public let id: String
    public let name: String
    public let heirs: [Heir]
    public let to: String?
  }
  public let lists: [List]
  public let handovers: [Handover]
  /// `failed`: their people couldn't be asked.
  public let fetch: String
  /// Everybody who could keep a list is known: it can go.
  public let ready: Bool
}

/// What a code or link of another device is to this one (the core's `scan_device_link`).
public enum OtherDevice: Hashable, Sendable {
  /// A device of this account's server asks to be unlocked: say yes with `Session.unlock(_:)`.
  case asks(DeviceAsk)
  /// Its server isn't this account's: nothing to say yes to.
  case otherServer(String)
  case notALink
}

/// A device that asks to be unlocked. It holds the link's secret: shown and logged nowhere.
public struct DeviceAsk: Hashable, Sendable, CustomStringConvertible, CustomReflectable {
  let server, id, keyHash: String
  let secret: String?
  public var description: String { "DeviceAsk" }
  public var customMirror: Mirror { Mirror(self, children: [:]) }
}

/// Someone's invitation to a server, as its link and that server say. It holds the link's secret:
/// shown and logged nowhere.
// @feature:account.sign-up-invite-only
public struct Invitation: Hashable, Sendable, CustomStringConvertible, CustomReflectable {
  public let server: URL
  /// Who invited, if the server says.
  public let from: String?
  /// Where it was sent: the account is made with this address. Empty: any.
  public let email: String
  let token: String
  public var description: String { "Invitation" }
  public var customMirror: Mirror { Mirror(self, children: [:]) }
}

/// What's typed to log in or to make an account.
public struct SignInForm {
  public var server: String
  public var email: String
  public var password = ""
  /// From a mail or the authenticator app.
  public var code = ""
  /// The account is made with it.
  public private(set) var invitation: Invitation?

  public init(server: String, email: String) {
    self.server = server
    self.email = email
  }

  /// To the invitation's server. A password typed for another one never goes there: that server
  /// could guess it from what it's sent.
  public mutating func take(_ found: Invitation) {
    invitation = found
    server = found.server.absoluteString
    if !found.email.isEmpty { email = found.email }
    password = ""
    code = ""
  }

  /// Without its invitation, and so without the password chosen for that server.
  public mutating func leaveInvitation() {
    guard invitation != nil else { return }
    invitation = nil
    password = ""
    code = ""
  }
}

/// What a server says about itself (`GET /api/instance`): who runs it, and what it takes.
public struct ServerNote: Hashable, Sendable {
  public enum Diagnostics: Hashable, Sendable { case none, off, on }

  public var operatorName: String?
  public var operatorEmail: String?
  public var diagnostics: Diagnostics
  public var sendsEmail: Bool
  /// It takes anonymous usage statistics from devices that say yes.
  public var usageStats = false

  /// Asks a server, signed in or not; nil when it isn't reached.
  public static func ask(_ server: URL) async -> ServerNote? {
    let asked = ServerRequest(method: "GET", path: "/instance", headers: [], body: nil)
    guard let (status, body) = try? await Http(server: server, token: nil).send(asked),
      status == 200, let told = try? JSON(text: String(decoding: body, as: UTF8.self))
    else { return nil }
    return read(told)
  }

  /// `instance_info` (crates/ensydo-core's instance.rs), the parts shown here.
  static func read(_ told: JSON) -> ServerNote {
    func text(_ key: String) -> String? {
      told["operator"]?[key]?.string.flatMap { $0.isEmpty ? nil : $0 }
    }
    let diagnostics: Diagnostics =
      switch told["telemetry"]?.string {
      case "none": .none
      case "on": .on
      default: .off
      }
    return ServerNote(
      operatorName: text("name"), operatorEmail: text("email"), diagnostics: diagnostics,
      sendsEmail: told["email"]?.bool ?? true, usageStats: told["usageStats"]?.bool == true)
  }
}

/// How far moving the account to another address came.
public enum EmailChange: Hashable, Sendable {
  /// A code went to this address: the account moves once it's typed in.
  case codeSent(String)
  /// The account signs in with this address now.
  case moved(String)
}

/// One page's calls about the account. Each answers with what it asked for, or the core's word for
/// why not. Passwords, keys and codes go to the core and are kept nowhere here.
extension Session {
  func account(_ event: String, _ fields: [String: JSON] = [:]) async -> Result<JSON, AccountError> {
    var all = fields
    all["feature"] = "account"
    all["event"] = .string(event)
    all["now"] = now
    switch await run(.object(all), call: event) {
    case .account(_, let result):
      if result["outcome"] == "failed" {
        return .failure(AccountError(result["code"]?.string ?? "failed"))
      }
      return .success(result)
    case .done(_, let error): return .failure(AccountError(error ?? "failed"))
    default: return .failure(AccountError("failed"))
    }
  }

  private func read<T: Decodable>(_ event: String, _ part: String, as: T.Type) async
    -> Result<T, AccountError>
  {
    await account(event).flatMap { result in
      guard let json = result[part],
        let value = try? JSONDecoder().decode(T.self, from: Data(json.text.utf8))
      else { return .failure(AccountError("failed")) }
      return .success(value)
    }
  }

  /// A call that answers nothing but that it worked: nil, or what went wrong.
  private func problem(_ event: String, _ fields: [String: JSON] = [:]) async -> String? {
    if case .failure(let error) = await account(event, fields) { return error.code }
    return nil
  }

  private var address: JSON { .string(email ?? "") }

  // MARK: Email and password

  /// Whether the account's address is confirmed; nil when the server couldn't be asked.
  // @feature:account.email-confirm
  public func emailConfirmed() async -> Bool? {
    let asked = opened
    guard let told = try? await account("emailStatus").get() else { return nil }
    // Another address than this device's: a change whose answer got lost, or made elsewhere.
    if asked == opened, let now = told["email"]?.string { readdress(now) }
    return told["verified"]?.bool
  }

  /// Moves the account to another address. Without a code the password is checked and one mailed
  /// there; a server that can't mail needs none, and moves it at once.
  // @feature:account.change-email
  public func changeEmail(to address: String, password: String, code: String? = nil) async
    -> Result<EmailChange, AccountError>
  {
    let (asked, old) = (opened, email?.lowercased())
    let to = address.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    let end = await account(
      "changeEmail",
      [
        "email": self.address, "to": .string(to), "password": .string(password),
        "code": code.map { .string($0.filter { !$0.isWhitespace }) } ?? .null,
        "locale": .string(Locality.current.language),
      ])
    switch end {
    case .success(let told):
      guard told["outcome"] == "emailChanged" else { return .success(.codeSent(to)) }
      let now = told["email"]?.string ?? to
      if asked == opened { readdress(now) }
      return .success(.moved(now))
    case .failure(let error):
      // Its answer may be all that got lost: the server knows which address the account has.
      if to != old, asked == opened, await emailConfirmed() != nil, email?.lowercased() == to {
        return .success(.moved(to))
      }
      return .failure(error)
    }
  }

  /// Mails a code to confirm the address with.
  public func mailCode() async -> String? {
    await problem(
      "emailCode", ["purpose": "confirm", "locale": .string(Locality.current.language)])
  }

  public func confirmEmail(code: String) async -> String? {
    await problem("confirmEmail", ["code": .string(code.filter { !$0.isWhitespace })])
  }

  // @feature:account.change-password
  public func changePassword(from current: String, to next: String) async -> String? {
    defer { keepWay() }
    return await problem(
      "changePassword", ["email": address, "current": .string(current), "next": .string(next)])
  }

  /// The password again, before a change that needs a fresh sign-in (`reauth_required`).
  public func confirmPassword(_ password: String) async -> String? {
    await problem("reauthPassword", ["email": address, "password": .string(password)])
  }

  // MARK: Two-step sign-in

  // @feature:account.two-step
  public func twoStep() async -> Result<TwoStep, AccountError> {
    await read("twoStepInfo", "info", as: TwoStep.self)
  }

  public func startTwoStep() async -> Result<TwoStepSetup, AccountError> {
    await read("startTwoStep", "setup", as: TwoStepSetup.self)
  }

  /// The authenticator app's first code turns it on; the backup codes are shown once.
  public func confirmTwoStep(code: String) async -> Result<[String], AccountError> {
    codes(await account("confirmTwoStep", ["code": .string(code.filter { !$0.isWhitespace })]))
  }

  public func newBackupCodes() async -> Result<[String], AccountError> {
    codes(await account("newBackupCodes"))
  }

  public func turnOffTwoStep() async -> String? { await problem("turnOffTwoStep") }

  private func codes(_ end: Result<JSON, AccountError>) -> Result<[String], AccountError> {
    end.map { $0["codes"]?.array?.compactMap(\.string) ?? [] }
  }

  // MARK: The recovery key

  /// A new recovery key, to show. The old one works until it's typed in again (`saveRecoveryKey`).
  public func makeRecoveryKey(password: String) async -> Result<String, AccountError> {
    key(await account("newRecoveryKey", ["email": address, "current": .string(password)]))
  }

  /// The same for a profile without an account, whose backups need one.
  public func makeLocalRecoveryKey() async -> Result<String, AccountError> {
    defer { keepWay() }
    return key(await account("localRecoveryKey"))
  }

  public func saveRecoveryKey(typed: String) async -> String? {
    let end = await problem("saveRecoveryKey", ["typed": .string(typed)])
    if end == nil { keptRecoveryKey() }
    keepWay()
    return end
  }

  /// Whether what was typed opens the account's data: checked on this device, sent nowhere.
  // @feature:backup.recovery-key-check
  public func checkRecoveryKey(_ typed: String) async -> Result<Bool, AccountError> {
    // One letter too few is as wrong as another key; the core calls that a failure of its own.
    guard typed.count(where: { $0.isLetter || $0.isNumber }) == 32 else { return .success(false) }
    let end = await account("checkRecoveryKey", ["typed": .string(typed)])
      .map { $0["right"]?.bool == true }
    if case .success(true) = end {
      keptRecoveryKey()
      recoveryCheckDue = false
    }
    return end
  }

  /// The user went to check it. Closed without an answer, it's asked at the next start.
  public func recoveryCheckOpened() { recoveryCheckDue = false }

  /// Not now, or it can't be found: asks again in a week.
  public func checkRecoveryKeyLater() async {
    recoveryCheckDue = false
    _ = await account("recoveryCheckLater")
  }

  /// Once a start, after a sync: whether it's time to ask for the key again. One that was never
  /// typed in at all is asked for by its own note.
  func askRecoveryCheck() async {
    guard !recoveryUnsaved else { return }
    let asked = opened
    let due = try? await account("recoveryCheckDue").get()["due"]?.bool
    if asked == opened { recoveryCheckDue = due == true }
  }

  /// Whether what was typed is the key shown, whatever its case and dashes.
  public nonisolated static func sameKey(_ typed: String, _ shown: String) -> Bool {
    sameRecoveryKey(typed: typed, shown: shown)
  }

  private func key(_ end: Result<JSON, AccountError>) -> Result<String, AccountError> {
    end.flatMap { result in
      guard let key = result["recoveryKey"]?.string else { return .failure(AccountError("failed")) }
      return .success(key)
    }
  }

  // MARK: Devices

  // @feature:account.logout-others
  public func devices() async -> Result<Devices, AccountError> {
    await read("sessions", "devices", as: Devices.self)
  }

  public func logOut(device id: String) async -> String? {
    await problem("revokeSession", ["id": .string(id)])
  }

  public func logOutOthers() async -> String? { await problem("revokeOtherSessions") }

  /// What another device's code or link says, for this account's server only.
  // @feature:account.unlock-other-device
  public func otherDevice(_ text: String) -> OtherDevice {
    guard let home else { return .notALink }
    return switch scanDeviceLink(text: text, home: home) {
    case .link(let link):
      .asks(
        DeviceAsk(server: link.server, id: link.id, keyHash: link.keyHash, secret: link.secret))
    case .otherServer(let host): .otherServer(host)
    case .notALink: .notALink
    }
  }

  /// Hands the data's key to a device that asked, sealed to it by the core: true once the server
  /// has it, false when the device's code has run out or was used.
  // @feature:account.unlock-other-device
  public func unlock(_ device: DeviceAsk) async -> Result<Bool, AccountError> {
    await account(
      "approveLink",
      [
        "server": .string(device.server), "home": .string(home ?? ""), "id": .string(device.id),
        "keyHash": .string(device.keyHash), "secret": JSON(device.secret),
      ]
    ).map { $0["approved"]?.bool == true }
  }

  /// The account's server as the core compares it.
  private var home: String? {
    server?.absoluteString.trimmingCharacters(in: ["/"])
  }

  // MARK: Privacy

  /// The code others compare to know it's this user, in groups; nil while it can't be told.
  // @feature:account.safety-code
  public func safetyCode() async -> String? {
    try? await account("safetyCode").get()["code"]?.string
  }

  /// What this server may be told: diagnostics about this user, and this device's anonymous usage
  /// statistics; nil: it takes none, or wasn't reached.
  // @feature:settings.diagnostics
  public func reports() async -> (diagnostics: Bool?, usage: Bool?) {
    guard let told = try? await account("telemetry").get() else { return (nil, nil) }
    let takes = told["usageStats"]?.bool == true
    return (
      told["available"]?.bool == true ? told["on"]?.bool : nil, takes ? await usageShared() : nil
    )
  }

  public func setDiagnostics(_ on: Bool) async -> String? {
    await problem("setTelemetry", ["on": .bool(on)])
  }
}

extension ServerOffer {
  /// Asks a server; nil when it isn't reached or isn't Ensydo's.
  public static func ask(_ server: URL) async -> ServerOffer? {
    let asked = ServerRequest(method: "GET", path: "/auth/methods", headers: [], body: nil)
    guard let (status, body) = try? await Http(server: server, token: nil).send(asked),
      status == 200, let methods = try? JSON(text: String(decoding: body, as: UTF8.self))
    else { return nil }
    return read(methods)
  }

  /// `AuthMethods` (packages/shared's protocol.ts).
  static func read(_ methods: JSON) -> ServerOffer? {
    guard let signUp = methods["signup"]?.bool else { return nil }
    return ServerOffer(
      signUp: signUp, inviteOnly: methods["inviteOnly"]?.bool ?? false,
      reset: methods["reset"]?.bool ?? false)
  }
}
