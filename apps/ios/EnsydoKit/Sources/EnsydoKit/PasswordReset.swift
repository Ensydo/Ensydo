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
    if let link = links.first, let server = URL(string: link.server) {
      self.init(server: server, email: link.email, token: link.token)
      return
    }
    // The core reads https ones only. A server at home may mail plain http ones: taken where a
    // log-in is, and nowhere else.
    for word in text.split(whereSeparator: \.isWhitespace) {
      guard let url = URL(string: String(word)), url.scheme?.lowercased() == "http",
        Http.allowed(url), let link = resetLink(url: "https" + word.dropFirst(4)),
        let server = URL(string: "http" + link.server.dropFirst(5))
      else { continue }
      self.init(server: server, email: link.email, token: link.token)
      return
    }
    return nil
  }

  public func isFor(_ server: URL) -> Bool { Session.name(of: self.server) == Session.name(of: server) }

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

  public init(hasData: Bool, passkeys: Bool, twoStep: Bool, step: ResetStep) {
    self.hasData = hasData
    self.passkeys = passkeys
    self.twoStep = twoStep
    self.step = step
  }
}

/// Why a step of a reset didn't work.
public struct ResetProblem: Error, Hashable, Sendable {
  /// The core's word for it: `wrong_recovery_key`, `unreachable`, …; `password_set`: the new
  /// password works, only this phone isn't logged in; `maybe_set`: nobody heard whether it does.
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
  /// A passkey opened them (`openReset`), and the password does from then on too.
  case passkey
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
        hasData: result["hasData"]?.bool == true, passkeys: (result["passkeys"]?.int ?? 0) > 0,
        twoStep: result["twoStep"]?.bool == true, step: step))
  }

  /// One of the account's passkeys opens the data instead of the recovery key; nil once it did, and
  /// `resetPassword` goes on with `.passkey`.
  // @feature:account.reset-recovery-key
  public func openReset(_ link: PasswordReset) async -> ResetProblem? {
    guard phase == .welcome, !signingIn else { return ResetProblem(code: "busy", step: nil) }
    signingIn = true
    defer { signingIn = false }
    if let problem = await prepare(link, fresh: false) { return problem }
    let end = await run(
      [
        "feature": "account", "event": "resetPasskey", "now": now, "token": .string(link.token),
        "email": .string(link.email), "serverHost": .string(link.server.host()?.lowercased() ?? ""),
      ], call: "resetPasskey")
    guard case .account(_, let result) = end, result["outcome"] == "resetPasskeyOpened" else {
      return resetProblem(end)
    }
    return nil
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
        "code": JSON(code.map { $0.filter { !$0.isWhitespace } }), "passkey": .bool(way == .passkey),
      ], call: "resetPassword")
    guard case .account(_, let result) = end, result["outcome"] == "signedIn" else {
      return resetProblem(end, setting: true)
    }
    if over { dropEnded(of: link.email, on: link.server) }
    let ended = Revoked(result["revoked"])
    revoked = ended
    let login = await signedIn(end)
    if login == .signedIn { return nil }
    revoked = nil
    // The app itself doesn't open: it says so.
    if case .failed = phase { return ResetProblem(code: "failed", step: nil) }
    if case .needsRecoveryKey = login { await dropSignIn() }
    // The link is used up and the password set: the log-in is next, and the note comes after it.
    revokedLater = ended.map { (link.email.lowercased(), $0) }
    return ResetProblem(code: "password_set", step: nil)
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

  /// `setting`: the new password was sent.
  private func resetProblem(_ end: Note, setting: Bool = false) -> ResetProblem {
    guard case .account(_, let result) = end else {
      dropPending()
      return ResetProblem(code: "closed", step: nil)
    }
    let step = result["step"]?.string.flatMap(ResetStep.init)
    var code = result["code"]?.string ?? "failed"
    if code == "bound", let pending, pending.again {
      // Another account's: the password is set, and the log-in goes past this store.
      notTheirs[pending.email.lowercased(), default: []].insert(pending.profile.store)
    }
    // Its answer didn't come: when the link is used up the next time, this one did it.
    if step == .forgot, pending?.resetUnheard == true { code = "maybe_set" }
    if code == "unreachable" || code.hasPrefix("http_5") {
      pending?.resetUnheard = setting || pending?.resetUnheard == true
    }
    // A key, a code or a password can be typed again, and the server asked again.
    if step == .forgot || code == "bound" { dropPending() }
    if code == "bound" { code = "password_set" }
    return ResetProblem(code: code, step: step)
  }
}
