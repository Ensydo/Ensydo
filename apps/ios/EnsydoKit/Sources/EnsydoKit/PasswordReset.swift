import EnsydoCore
import Foundation

/// The mailed link to set a new password. It holds the link's secret: shown and logged nowhere.
// @feature:account.forgot-password
public struct PasswordReset: Hashable, Sendable, CustomStringConvertible, CustomReflectable {
  public let server: URL
  public let email: String
  let token: String

  init(server: URL, email: String, token: String) {
    (self.server, self.email, self.token) = (server, email, token)
  }

  /// The link in what was pasted, with whatever stands around it; nil if there's none.
  public init?(text: String) {
    let links = text.split(whereSeparator: \.isWhitespace).lazy.compactMap { resetLink(url: String($0)) }
    guard let link = links.first, let server = URL(string: link.server) else { return nil }
    self.init(server: server, email: link.email, token: link.token)
  }

  public func isFor(_ server: URL) -> Bool { Session.name(of: self.server) == Session.name(of: server) }

  /// The same link at a test's own server, which speaks plain http and has the link's host.
  public func reached(at test: URL?) -> PasswordReset {
    guard let test, test.host() == server.host(), test.port == server.port else { return self }
    return PasswordReset(server: test, email: email, token: token)
  }

  public var description: String { "PasswordReset" }
  public var customMirror: Mirror { Mirror(self, children: [:]) }
}

/// Where a reset goes next, as the core says.
public enum ResetStep: String, Hashable, Sendable {
  /// The recovery key, which opens the data, or starting over without it.
  case key
  /// The new password.
  case password
  /// The new password and a code: two-step sign-in is on.
  case code
  /// The link doesn't work any more: a new one is mailed.
  case forgot
}

/// What the server knows about the account a link is for.
public struct ResetCheck: Hashable, Sendable {
  /// It holds tasks, which a new password alone doesn't open.
  public let hasData: Bool
  /// It has passkeys that could open them.
  public let passkeys: Bool
  public var twoStep: Bool
  public let step: ResetStep
}

/// Why a step of a reset didn't work.
public struct ResetProblem: Error, Hashable, Sendable {
  /// The core's word for it: `wrong_recovery_key`, `unreachable`, …
  public let code: String
  /// Where to go on; nil: where the user is.
  public let step: ResetStep?
}

/// What becomes of the account's tasks with the new password.
public enum ResetWay: Hashable, Sendable {
  /// There are none.
  case nothingToOpen
  /// The recovery key opens them, and the password does from then on.
  case recoveryKey(String)
  /// They're deleted, on the server and here.
  // @feature:account.start-over
  case startOver
}

/// What a reset ended besides the other devices' logins.
public struct Revoked: Hashable, Sendable {
  public let apiKeys: Int
  public let agents: Int
  public let passkeys: Int

  public init(apiKeys: Int, agents: Int, passkeys: Int) {
    (self.apiKeys, self.agents, self.passkeys) = (apiKeys, agents, passkeys)
  }

  /// Nil when it ended nothing.
  init?(_ told: JSON?) {
    func count(_ name: String) -> Int { Int(told?[name]?.int ?? 0) }
    (apiKeys, agents, passkeys) = (count("apiKeys"), count("agents"), count("passkeys"))
    if apiKeys + agents + passkeys == 0 { return nil }
  }
}

extension Session {
  /// Asks the link's server where to go on, and with a recovery key whether it opens the data. The
  /// link works on.
  // @feature:account.reset-recovery-key
  public func checkReset(_ link: PasswordReset, recoveryKey: String? = nil) async
    -> Result<ResetCheck, ResetProblem>
  {
    guard phase == .welcome, !signingIn else { return .failure(ResetProblem(code: "busy", step: nil)) }
    signingIn = true
    defer { signingIn = false }
    if let problem = await prepare(link, fresh: false) { return .failure(problem) }
    let end = await run(
      [
        "feature": "account", "event": "checkReset", "now": now, "token": .string(link.token),
        "email": .string(link.email), "recoveryKey": JSON(recoveryKey),
      ], call: "checkReset")
    guard case .account(_, let result) = end, result["outcome"] == "resetCheck",
      let step = result["step"]?.string.flatMap(ResetStep.init)
    else { return .failure(resetProblem(end)) }
    return .success(
      ResetCheck(
        hasData: result["hasData"]?.bool == true, passkeys: result["passkeys"]?.bool == true,
        twoStep: result["twoStep"]?.bool == true, step: step))
  }

  /// Sets the new password and signs in with it; nil once the account is open here.
  public func resetPassword(
    _ link: PasswordReset, to password: String, _ way: ResetWay, code: String? = nil
  ) async -> ResetProblem? {
    guard phase == .welcome, !signingIn else { return ResetProblem(code: "busy", step: nil) }
    signingIn = true
    defer { signingIn = false }
    let over = way == .startOver
    // The core empties the store it starts over in, and refuses one with changes the server never
    // got: it's done in a new one, and this account's old one goes only once the server said yes.
    if let problem = await prepare(link, fresh: over) { return problem }
    var key: String?
    if case .recoveryKey(let typed) = way { key = typed }
    let end = await run(
      [
        "feature": "account", "event": "resetPassword", "now": now, "token": .string(link.token),
        "email": .string(link.email), "password": .string(password), "recoveryKey": JSON(key),
        "startOver": .bool(over),
        "code": JSON(code.map { $0.filter { !$0.isWhitespace } }), "passkey": false,
      ], call: "resetPassword")
    guard case .account(_, let result) = end, result["outcome"] == "signedIn" else {
      return resetProblem(end)
    }
    if over { dropEnded(of: link.email, on: link.server) }
    revoked = Revoked(result["revoked"])
    guard case .failed(let code) = await signedIn(end) else { return nil }
    revoked = nil
    return ResetProblem(code: code, step: nil)
  }

  /// The note on what the reset ended was read.
  public func revokedSeen() { revoked = nil }

  /// A store and a core for this link, kept from step to step. `fresh`: not the one that waits here
  /// for the account's log-in.
  private func prepare(_ link: PasswordReset, fresh: Bool) async -> ResetProblem? {
    if let pending, pending.reset == link, !(fresh && pending.again) { return nil }
    if let problem = await prepare(link.server, link.email, again: fresh ? .no : .sameAddress) {
      return ResetProblem(code: problem, step: nil)
    }
    pending?.reset = link
    return nil
  }

  private func resetProblem(_ end: Note) -> ResetProblem {
    guard case .account(_, let result) = end else {
      dropPending()
      return ResetProblem(code: "closed", step: nil)
    }
    let step = result["step"]?.string.flatMap(ResetStep.init)
    let code = result["code"]?.string ?? "failed"
    if code == "bound", let pending, pending.again {
      // Another account's: the password is set, and the log-in goes past this store.
      notTheirs[pending.email.lowercased(), default: []].insert(pending.profile.store)
    }
    // A key, a code or a password can be typed again, and the server asked again.
    if step == .forgot || code == "bound" { dropPending() }
    return ResetProblem(code: code, step: step)
  }
}
