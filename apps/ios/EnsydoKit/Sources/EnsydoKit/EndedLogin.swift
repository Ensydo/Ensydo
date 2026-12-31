import Foundation

/// A login the server ended: the password was changed, another device logged this one out, or it
/// ran out. The core drops the account's keys and writes down whose store it is (`endSession`), so
/// what's in it, changes that never reached the server among it, stays sealed on this device
/// until the same account logs in again.
extension Session {
  private static let endedKey = "ended"
  /// Names the open store whose login the server ended, until the app has locked.
  static let over = "over"

  /// Whose data waits here for its next log-in: the account that was open last.
  public struct Waiting: Hashable, Sendable {
    public let server: URL
    public let email: String

    public init(server: URL, email: String) {
      self.server = server
      self.email = email
    }
  }
  public var loginEnded: Waiting? {
    guard let last = ended.last, let server = last.server else { return nil }
    return Waiting(server: server, email: last.email ?? "")
  }

  /// To the log-in, with everything kept for it. False when it couldn't be, and all is as it was.
  @discardableResult
  public func logInAgain() async -> Bool {
    guard phase == .open, !lettingGo, sessionEnded, let profile = kept, profile.server != nil else {
      return false
    }
    return await letGo(profile)
  }

  /// Locks the app once the server ended its login: at once on screen, else as soon as it's shown
  /// again. Not in the middle of something, nor over a recovery key that's shown this once, a form
  /// with text that's nowhere else or files picked and not sent.
  func lockSoon() {
    guard sessionEnded, onScreen, locker == nil else { return }
    locker = Task { [weak self] in
      while let self, !Task.isCancelled, self.sessionEnded, self.onScreen {
        var pause = 1
        if self.phase == .open, !self.lettingGo, !self.askedSomething, self.newRecoveryKey == nil,
          self.localTasks == nil, self.unsavedForms.isEmpty, !self.files.unsent
        {
          if await self.lock() { return }
          pause = 30
        }
        try? await Task.sleep(for: .seconds(pause))
      }
      if !Task.isCancelled { self?.locker = nil }
    }
  }

  private func lock() async -> Bool {
    locking = true
    defer { locking = false }
    // What's typed in an open page is written as it goes: with this core, still open.
    try? await Task.sleep(for: .milliseconds(700))
    return await logInAgain()
  }

  /// Takes what waits for its log-in off this device (`loginEnded`), unsynced changes too.
  // @feature:account.remove-ended
  public func removeEnded() async {
    guard phase == .welcome, !signingIn, !loginWaits, let last = ended.last else { return }
    // The files first: an entry without its store is over (`readEnded`).
    remove(last)
    forgetEnded(last.store)
    await reminders?.clear()
    left = .loggedOut
  }

  /// Lets go of a profile the server ended. The entry first: an app stopped anywhere from here on
  /// finds either the profile as it was, or the store with its key (`openKept`).
  func letGo(_ profile: Profile) async -> Bool {
    lettingGo = true
    defer { lettingGo = false }
    pauseSync()
    do { try keepEnded(profile) } catch {
      goOnSyncing()
      return false
    }
    let end = await account("endSession", ["userId": .string(profile.userId)])
    guard case .success(let result) = end, result["outcome"] == "signedOut" else {
      // The session was closed meanwhile, and the core may have let go: the entry stays, for it has
      // the store's key. The next start puts it right.
      if case .failure(let why) = end, why.code == "closed" { return false }
      forgetEnded(profile.store)
      goOnSyncing()
      return false
    }
    toLogIn()
    return true
  }

  /// The core let go of the open profile: the log-in is next. Its reminders ring on, a missed one
  /// is worse than one of an account that has to log in.
  func toLogIn() {
    if let kept { unsent[kept.store] = Unsent(feedback: feedback.draft, pasted: importer.text) }
    close()
    // Plaintext of what was picked or opened: not only once this store opens again.
    Files.sweep(files.folder)
    try? keys.delete(Self.profile)
    try? keys.delete(Self.leaving)
    try? keys.delete(Self.over)
    kept = nil
    left = nil
    phase = .welcome
  }

  /// Reads them at the start. One without its store is over: the app was deleted since.
  func readEnded() throws {
    let all = try keys.read(Self.endedKey)
      .map { try JSONDecoder().decode([Profile].self, from: $0) } ?? []
    ended = all.filter { FileManager.default.fileExists(atPath: store($0).path) }
  }

  private func keepEnded(_ profile: Profile) throws {
    var profile = profile
    // The server doesn't know it any more.
    profile.token = nil
    let all = ended.filter { $0.store != profile.store } + [profile]
    try keys.write(Self.endedKey, JSONEncoder().encode(all))
    ended = all
  }

  /// It's the open profile again, or never was let go.
  func forgetEnded(_ store: String) {
    guard ended.contains(where: { $0.store == store }) else { return }
    ended.removeAll { $0.store == store }
    // One left behind is put right at the next start.
    if ended.isEmpty {
      try? keys.delete(Self.endedKey)
    } else if let all = try? JSONEncoder().encode(ended) {
      try? keys.write(Self.endedKey, all)
    }
  }

  /// The store a log-in begins with, if one waits for it: the same address first, then any of that
  /// server, for an account's address can be changed. The core refuses another account's (`bound`),
  /// and nothing in it is touched then.
  func waitingStore(for server: URL, _ email: String, _ again: Again) -> Profile? {
    if again == .no { return nil }
    let not = notTheirs[email.lowercased()] ?? []
    let here = ended.filter {
      $0.server.map(Self.name(of:)) == Self.name(of: server) && !not.contains($0.store)
    }
    return here.last { $0.email?.lowercased() == email.lowercased() }
      ?? (again == .sameServer ? here.last : nil)
  }

  /// The account was started over: what waits here for its log-in is of the data that was deleted.
  func dropEnded(of email: String, on server: URL) {
    for old in endedOnes(of: email, on: server) {
      remove(old)
      forgetEnded(old.store)
    }
  }

  private func endedOnes(of email: String, on server: URL) -> [Profile] {
    ended.filter {
      $0.email?.lowercased() == email.lowercased()
        && $0.server.map(Self.name(of:)) == Self.name(of: server)
    }
  }

  /// Whether starting over deletes something on this phone too: said before.
  // @feature:account.start-over
  public func waits(for reset: PasswordReset) -> Bool {
    !endedOnes(of: reset.email, on: reset.server).isEmpty
  }

  /// A server's address, however it was typed.
  nonisolated static func name(of server: URL) -> String {
    let usual = ["https": 443, "http": 80][server.scheme?.lowercased() ?? ""]
    let port = server.port.flatMap { $0 == usual ? nil : ":\($0)" } ?? ""
    let path = server.path.trimmingCharacters(in: ["/"])
    return "\(server.scheme?.lowercased() ?? "")://\(server.host()?.lowercased() ?? "")\(port)/\(path)"
  }
}
