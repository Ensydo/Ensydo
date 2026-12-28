import Foundation

/// A backup just made, in the app's own folder until the user has put it somewhere.
public struct MadeBackup: Hashable, Sendable {
  /// `ensydo-backup-2026-10-22-0815.zip`
  public let file: URL
  public let bytes: Int64
  /// Records left out because they couldn't be read.
  public let skipped: Int

  /// It was moved away, or isn't wanted.
  public func discard() {
    try? FileManager.default.removeItem(at: file.deletingLastPathComponent())
  }
}

/// A backup file the user picked, copied: it can be read again for another try at the key.
public struct PickedBackup: Hashable, Sendable {
  let zip: URL
  /// When it was made, if it says so.
  public let made: Date?
  /// The attachments in it, which aren't restored on iOS yet.
  public let files: Int

  /// Copies and reads a picked file; `not_a_backup` for anything else.
  public static func take(_ picked: URL) async -> Result<Self, AccountError> {
    await Task.detached(priority: .userInitiated) {
      #if canImport(Darwin)
        let mine = picked.startAccessingSecurityScopedResource()
        defer { if mine { picked.stopAccessingSecurityScopedResource() } }
      #endif
      let folder = FileManager.default.temporaryDirectory
        .appendingPathComponent("restore-\(UUID().uuidString)")
      do {
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let zip = folder.appendingPathComponent("backup.zip")
        try FileManager.default.copyItem(at: picked, to: zip)
        let parts = BackupParts(in: folder)
        defer { parts.discard() }
        let files = try BackupZip.read(zip, manifest: parts.manifest, records: parts.records)
        // Only to say which backup it is: the core reads it for real.
        let manifest = try? JSON(
          text: String(decoding: Data(contentsOf: parts.manifest), as: UTF8.self))
        let made = manifest?["createdAt"]?.string.flatMap {
          try? Date($0, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true))
        }
        return .success(Self(zip: zip, made: made, files: files))
      } catch {
        try? FileManager.default.removeItem(at: folder)
        return .failure(AccountError(error is BackupZip.NotABackup ? "not_a_backup" : "failed"))
      }
    }.value
  }

  public func discard() {
    try? FileManager.default.removeItem(at: zip.deletingLastPathComponent())
  }

  func unpack(into folder: URL) async throws -> BackupParts {
    let zip = zip
    return try await Task.detached(priority: .userInitiated) {
      let parts = BackupParts(in: folder)
      do {
        try BackupZip.read(zip, manifest: parts.manifest, records: parts.records)
      } catch {
        parts.discard()
        throw error
      }
      return parts
    }.value
  }
}

/// What a restore did.
public struct RestoredBackup: Hashable, Sendable {
  /// New here, or newer than here.
  public var restored = 0
  /// Those the user had deleted for good.
  public var inDrafts = 0
  /// Unreadable, or in a list the user can't edit.
  public var skipped = 0
}

/// The two files the core writes a backup's data into and reads it from, by their bare names.
struct BackupParts: Sendable {
  let manifest: URL
  let records: URL

  init(in folder: URL) {
    let name = UUID().uuidString.lowercased()
    manifest = folder.appendingPathComponent("\(name).manifest")
    records = folder.appendingPathComponent("\(name).records")
  }

  var fields: [String: JSON] {
    [
      "manifest": .string(manifest.lastPathComponent),
      "records": .string(records.lastPathComponent),
    ]
  }

  func discard() {
    for file in [manifest, records] { try? FileManager.default.removeItem(at: file) }
  }
}

/// Encrypted backups: a file the user keeps, which only the recovery key opens.
extension Session {
  /// Whether a backup can be made at once: an account has its recovery key; without one it's made
  /// and noted first (`makeLocalRecoveryKey`, `saveRecoveryKey`). Nil when the core didn't say.
  // @feature:backup.local-setup
  public func hasRecoveryKey() async -> Bool? {
    if server != nil { return true }
    return try? await account("backupState").get()["recoveryKnown"]?.bool
  }

  // @feature:backup.download
  public func makeBackup() async -> Result<MadeBackup, AccountError> {
    guard phase == .open, let passing else { return .failure(AccountError("busy")) }
    let parts = BackupParts(in: passing)
    defer { parts.discard() }
    let time = date
    let skipped: Int
    switch await account(
      "writeBackup", parts.fields.merging(["local": .bool(server == nil)]) { $1 })
    {
    case .failure(let error): return .failure(error)
    case .success(let result): skipped = result["skipped"]?.int.map(Int.init) ?? 0
    }
    return await Task.detached(priority: .userInitiated) {
      let folder = passing.appendingPathComponent(UUID().uuidString)
      let file = folder.appendingPathComponent(Self.backupName(time))
      do {
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try BackupZip.write(file, manifest: parts.manifest, records: parts.records, at: time)
        let size = try FileManager.default.attributesOfItem(atPath: file.path)[.size] as? NSNumber
        return .success(MadeBackup(file: file, bytes: size?.int64Value ?? 0, skipped: skipped))
      } catch {
        try? FileManager.default.removeItem(at: folder)
        return .failure(AccountError("failed"))
      }
    }.value
  }

  /// `ensydo-backup-2026-10-22-0815.zip`, as the other apps name it.
  nonisolated static func backupName(_ time: Date, in zone: TimeZone = .current) -> String {
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = zone
    let c = calendar.dateComponents([.year, .month, .day, .hour, .minute], from: time)
    let two = { (n: Int?) in String(format: "%02d", n ?? 0) }
    return
      "ensydo-backup-\(c.year ?? 0)-\(two(c.month))-\(two(c.day))-\(two(c.hour))\(two(c.minute)).zip"
  }

  /// Puts a backup's data back: into the open profile, where the newer change wins, or into a new
  /// one without an account.
  // @feature:backup.restore
  public func restore(_ backup: PickedBackup, recoveryKey typed: String) async
    -> Result<RestoredBackup, AccountError>
  {
    let key = typed.trimmingCharacters(in: .whitespacesAndNewlines)
    if phase == .welcome { return await startLocal(from: backup, recoveryKey: key) }
    guard phase == .open, let passing else { return .failure(AccountError("busy")) }
    do {
      let parts = try await backup.unpack(into: passing)
      defer { parts.discard() }
      let end = await merge(parts, recoveryKey: key, sync: server != nil)
      if case .success = end, server != nil { await sync() }
      return end
    } catch {
      return .failure(AccountError(error is BackupZip.NotABackup ? "not_a_backup" : "failed"))
    }
  }

  func merge(_ parts: BackupParts, recoveryKey: String, sync: Bool) async
    -> Result<RestoredBackup, AccountError>
  {
    let fields = parts.fields.merging(["recoveryKey": .string(recoveryKey), "sync": .bool(sync)]) {
      $1
    }
    return await account("restoreBackup", fields).map { result in
      let count = { (name: String) in result[name]?.int.map(Int.init) ?? 0 }
      return RestoredBackup(
        restored: count("restored"), inDrafts: count("inDrafts"), skipped: count("skipped"))
    }
  }
}
