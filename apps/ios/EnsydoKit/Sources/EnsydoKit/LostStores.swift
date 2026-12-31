import EnsydoCore
import Foundation

/// A store on this phone without the key that opens it: the Keychain lost it, or it stayed on the
/// phone a backup was made on. It may hold tasks that are nowhere else, so only the user deletes it.
// @feature:app.lost-key
public struct LostStore: Identifiable, Hashable, Sendable {
  public enum Whose: Hashable, Sendable {
    /// A profile on this device only.
    case local
    /// An account's, on this server.
    case account(String)
    /// Nothing beside it says.
    case unknown
  }

  /// Its file's name.
  public let id: String
  public let whose: Whose
  /// What it takes can be had: a log-in for an account's; a local profile's recovery key, if it was
  /// ever shown.
  public let opens: Bool
  public let lastUsed: Date
  /// The user went on without it.
  var aside: Bool
  var user: String?

  public init(id: String, whose: Whose, opens: Bool, lastUsed: Date) {
    (self.id, self.whose, self.opens, self.lastUsed) = (id, whose, opens, lastUsed)
    (aside, user) = (false, nil)
  }

  /// Why one didn't open.
  public enum Problem: Hashable, Sendable {
    /// Not its recovery key: it can be typed again.
    case wrong
    /// Nothing opens it.
    case closed
    /// Other tasks wait for their account here.
    case occupied
    /// Not just now.
    case notNow
  }

  /// Whether it's this user's: the core's word for whose a store is, and the server's address.
  func belongs(to profile: Session.Profile) -> Bool {
    guard user == profile.userId else { return false }
    switch whose {
    case .unknown: return false
    case .local: return profile.server == nil
    case .account(let server):
      return URL(string: server).map(Session.name(of:)) == profile.server.map(Session.name(of:))
    }
  }
}

/// The way back into such a store: a small text beside every store, `<store>.way`, with its storage
/// key sealed by the master key and whose it is. No key is in it in the clear
/// (docs/crypto-details.md). A log-in to the account, or the recovery key, opens it.
extension Session {
  func way(_ store: String) -> URL { folder.appendingPathComponent("\(store).way") }
  /// There once the user went on without the store.
  func asideMark(_ store: String) -> URL { folder.appendingPathComponent("\(store).aside") }

  /// Keeps the way back right: the storage key, the master key and the recovery key can change.
  func keepWay() {
    guard let profile = kept, let driver else { return }
    driver.keepWay(
      way(profile.store), key: profile.storageKey, userId: profile.userId,
      server: profile.server?.absoluteString ?? "", local: profile.server == nil)
  }

  /// Looks for them. Only once the Keychain was read: one that fails for now has lost nothing.
  func readLost() {
    let files = FileManager.default
    let there = (try? files.contentsOfDirectory(atPath: folder.path)) ?? []
    // How it was put aside at first, away from its journal.
    for old in there where old.hasSuffix(".db.unreadable") {
      let store = String(old.dropLast(".db.unreadable".count))
      files.createFile(atPath: asideMark(store).path, contents: nil)
      try? files.moveItem(
        at: folder.appendingPathComponent(old), to: folder.appendingPathComponent("\(store).db"))
    }
    let mine = Set(
      ([kept, aside?.profile, pending?.profile].compactMap { $0 } + ended).map(\.store))
    let stores = ((try? files.contentsOfDirectory(atPath: folder.path)) ?? [])
      .filter { $0.hasSuffix(".db") }.map { String($0.dropLast(3)) }
    for left in there where left.hasSuffix(".way") && !stores.contains(String(left.dropLast(4))) {
      try? files.removeItem(at: folder.appendingPathComponent(left))
    }
    lost = stores.filter { !mine.contains($0) }.map(lostStore)
      .sorted { ($0.lastUsed, $0.id) > ($1.lastUsed, $1.id) }
  }

  private func lostStore(_ store: String) -> LostStore {
    let files = FileManager.default
    let used = ["", "-wal"].compactMap { end in
      (try? files.attributesOfItem(atPath: folder.appendingPathComponent("\(store).db\(end)").path))?[
        .modificationDate] as? Date
    }.max()
    let owner = (try? String(contentsOf: way(store), encoding: .utf8)).flatMap { wayBackOwner(text: $0) }
    var lost = LostStore(
      id: store, whose: owner.map { $0.local ? .local : .account($0.server) } ?? .unknown,
      opens: owner?.opens ?? false, lastUsed: used ?? .distantPast)
    lost.aside = files.fileExists(atPath: asideMark(store).path)
    lost.user = owner?.userId
    return lost
  }

  /// Continues without the stores that have no key. They stay where they are (`lost`).
  public func startOver() {
    guard phase == .failed(Self.noKey), !signingIn else { return }
    for store in lost {
      FileManager.default.createFile(atPath: asideMark(store.id).path, contents: nil)
    }
    readLost()
    phase = .welcome
  }

  /// Back to the page about them, from the start screen.
  public func showLost() {
    guard phase == .welcome, !signingIn, !lost.isEmpty else { return }
    phase = .failed(Self.noKey)
  }

  /// Deletes one for good. Nobody else does.
  public func deleteLost(_ id: String) {
    guard !signingIn, lost.contains(where: { $0.id == id }) else { return }
    remove(id)
    readLost()
    if phase == .failed(Self.noKey), lost.isEmpty { phase = .welcome }
  }

  /// Opens a local profile's with its recovery key, and the app with it; nil once it's open.
  public func bringBack(_ id: String, recoveryKey: String) async -> LostStore.Problem? {
    let before = phase
    guard before == .welcome || before == .failed(Self.noKey), !signingIn,
      let store = lost.first(where: { $0.id == id })
    else { return .notNow }
    guard aside == nil else { return .occupied }
    guard store.whose == .local, store.opens, let user = store.user,
      let text = try? String(contentsOf: way(id), encoding: .utf8)
    else { return .closed }
    signingIn = true
    defer { signingIn = false }
    let path = folder.appendingPathComponent("\(id).db").path
    do {
      let came = try await Task.detached(priority: .userInitiated) {
        try comeBackWithRecoveryKey(path: path, text: text, typed: recoveryKey, seed: Self.random32())
      }.value
      guard case .ready(let key) = came else { return came == .wrong ? .wrong : .closed }
      let profile = Profile(store: id, userId: user, storageKey: key, begun: true)
      try? FileManager.default.removeItem(at: asideMark(id))
      try keep(profile)
      try await open(profile)
      return nil
    } catch {
      close()
      kept = nil
      try? keys.delete(Self.profile)
      readLost()
      phase = before
      log("a lost store didn't open: \(Self.name(error))")
      return .notNow
    }
  }

  /// The account that has just logged in, in the store it had here before the key was lost; nil: it
  /// goes on in the one of the log-in. Asked before anything syncs: a sync into an empty store
  /// beside a full one would leave two of the same account. Throws when it may work the next time.
  func broughtBack(for fresh: Profile, again: Bool) async throws -> Profile? {
    guard let old = lost.first(where: { $0.opens && $0.belongs(to: fresh) }) else { return nil }
    let said = LostSaid()
    guard !again, tries[old.id, default: 0] < 2,
      let text = try? String(contentsOf: way(old.id), encoding: .utf8)
    else {
      lostSaid = said
      return nil
    }
    await driver?.written()
    let path = folder.appendingPathComponent("\(old.id).db").path
    let (freshPath, freshKey, user) = (store(fresh).path, fresh.storageKey, fresh.userId)
    let came: CameBack
    do {
      came = try await Task.detached(priority: .userInitiated) {
        guard
          case .bound(let sealed, let copy) = try freshStore(
            path: freshPath, key: freshKey, seed: Self.random32(), userId: user)
        else { return .closed }
        return try comeBackWithLogin(
          path: path, text: text, sealedMasterKey: sealed, sessionKeyCopy: copy, seed: Self.random32())
      }.value
    } catch {
      tries[old.id, default: 0] += 1
      throw error
    }
    guard case .ready(let key) = came else {
      lostSaid = said
      return nil
    }
    return Profile(
      store: old.id, userId: fresh.userId, server: fresh.server, token: fresh.token, email: fresh.email,
      storageKey: key, begun: true)
  }

  /// This log-in didn't open the account's older tasks, until the user has read it.
  public struct LostSaid: Hashable, Sendable {
    public init() {}
  }
  public func lostHeard() { lostSaid = nil }

  /// One of the open account's own: logging out asks whether it goes too.
  public func isMine(_ store: LostStore) -> Bool { kept.map(store.belongs(to:)) ?? false }
  public var lostGoesToo: Bool { lost.contains(where: isMine) }
}
