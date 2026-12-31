import EnsydoCore
import Foundation

/// "Continue with the browser": Safari, already logged in to the account, signs this app in after
/// one tap, with a session of its own and the data's key. The core keeps the secrets of it.
// @feature:account.app-handoff
extension Session {
  /// The app's name to the server, and the scheme its browser page comes back with.
  public nonisolated static let browserScheme = "com.ensydo.app"

  /// Whether a server's page can come back to this app. Ensydo's own answers only through a link
  /// that opens the app, which needs the app registered with Apple for that domain.
  public nonisolated static func signsInWithBrowser(_ server: URL) -> Bool {
    server.host()?.lowercased() != "app.ensydo.com"
  }

  /// Begins it: the page for the system's browser. `finishBrowser` or `cancelSignIn` ends it. The
  /// address holds what the browser needs to answer: never logged.
  public func startBrowser(server: URL) async -> Result<URL, AccountError> {
    guard phase == .welcome, !signingIn else { return .failure(AccountError("busy")) }
    signingIn = true
    defer { signingIn = false }
    if let problem = await prepare(server, "", again: .sameServer) {
      return .failure(AccountError(problem))
    }
    let asked = await account(
      "startHandoff",
      ["server": .string(server.absoluteString), "package": .string(Self.browserScheme)])
    let page = asked.flatMap { result -> Result<URL, AccountError> in
      guard let url = result["url"]?.string.flatMap(URL.init(string:)) else {
        return .failure(AccountError("failed"))
      }
      return .success(url)
    }
    if case .failure = page { dropPending() }
    return page
  }

  /// The browser came back with `url`: signed in and unlocked, or why not.
  public func finishBrowser(_ url: URL) async -> SignIn {
    guard pending != nil, !signingIn else { return .failed("expired") }
    signingIn = true
    defer { signingIn = false }
    return await signedIn(
      run(
        [
          "feature": "account", "event": "finishHandoff", "now": now,
          "url": .string(url.absoluteString),
        ], call: "finishHandoff"))
  }
}
