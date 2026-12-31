import Foundation

/// A backup made: a zip of the app's own, there until it's let go (`Session.drop`).
public struct MadeBackup: Hashable, Sendable {
  public let url: URL
  public let bytes: Int64
  /// Records left out: they couldn't be read.
  public let skipped: Int
  /// Attachments left out: they couldn't be fetched.
  public let missing: Int
}

/// A backup file the user picked: the app's own copy, there until it's let go (`Session.drop`).
public struct PickedBackup: Hashable, Sendable {
  let url: URL
  let entries: [BackupZip.Entry]
  /// When it was made, by its own account.
  public let created: Date?
}

/// What a restore did.
public struct Restored: Hashable, Sendable {
  /// New here, or newer than here.
  public var restored = 0
  /// Deleted for good on the server: kept in Drafts instead.
  public var inDrafts = 0
  public var unchanged = 0
  public var skipped = 0
  /// Attachments that couldn't be taken over or uploaded: restoring again tries them again.
  public var filesFailed = 0
}

/// A file with everything in it, unencrypted, to save where the user wants it (`Session.drop`).
public struct Export: Hashable, Sendable {
  public let url: URL
}

/// Backups and the export: the core writes and reads them, here are the zip and the user's files.
extension Session {
  /// Whether a local profile's recovery key is known, without which it can't be backed up; an
  /// account's always is. Nil when the core doesn't say.
  public func recoveryKnown() async -> Bool? {
    guard phase == .open else { return nil }
    if server != nil { return true }
    guard case .success(let state) = await account("backupState") else { return nil }
    return state["recoveryKnown"]?.bool
  }

  /// Makes an encrypted backup of everything, ready to be saved. `withFiles`: the attachments too,
  /// those not on this device fetched from the server.
  // @feature:backup.download
  // @feature:backup.include-attachments
  public func makeBackup(withFiles: Bool) async -> Result<MadeBackup, AccountError> {
    guard phase == .open, let transfers else { return .failure(AccountError("closed")) }
    let id = UUID().uuidString.lowercased()
    let (manifest, records) = ("backup-\(id).json", "backup-\(id).msgpack")
    guard let head = transfers.url(manifest), let body = transfers.url(records) else {
      return .failure(AccountError("failed"))
    }
    defer { for url in [head, body] { try? FileManager.default.removeItem(at: url) } }
    let written = await account(
      "writeBackup",
      [
        "local": .bool(server == nil), "manifest": .string(manifest), "records": .string(records),
      ])
    let skipped: Int
    switch written {
    case .success(let end): skipped = end["skipped"]?.int.map(Int.init) ?? 0
    case .failure(let error): return .failure(error)
    }
    var attached: [(BackupZip.Attached, URL)] = []
    var missing = 0
    if withFiles {
      let end = await files.run(
        id, ["event": "backupFiles", "now": now, "fetch": .bool(server != nil)])
      // Without them it would look whole and not be.
      guard end["outcome"] == "backupFiles" else {
        return .failure(AccountError(end["code"]?.string ?? "failed"))
      }
      missing = end["missing"]?.int.map(Int.init) ?? 0
      for f in end["files"]?.array ?? [] {
        guard let space = f["space"]?.string, let file = f["id"]?.string, let item = f["item"]?.string,
          let url = f["file"]?.string.flatMap(transfers.url)
        else {
          missing += 1
          continue
        }
        attached.append((.init(space: space, id: file, item: item), url))
      }
    }
    let to = files.folder.appendingPathComponent(id)
      .appendingPathComponent(Self.backupName(clock()))
    do {
      let (time, attached) = (clock(), attached)
      let left = try await Task.detached(priority: .userInitiated) {
        try FileManager.default.createDirectory(
          at: to.deletingLastPathComponent(), withIntermediateDirectories: true)
        let left = try BackupZip.write(to, manifest: head, records: body, files: attached, at: time)
        // Read back before it's called a backup.
        _ = try BackupZip.entries(of: to)
        return left
      }.value
      let facts = try FileManager.default.attributesOfItem(atPath: to.path)
      return .success(
        MadeBackup(
          url: to, bytes: (facts[.size] as? NSNumber)?.int64Value ?? 0, skipped: skipped,
          missing: missing + left))
    } catch {
      try? FileManager.default.removeItem(at: to.deletingLastPathComponent())
      return .failure(AccountError("file_io"))
    }
  }

  /// `ensydo-backup-2026-10-22-0815.zip`, by the clock on the wall.
  static func backupName(_ now: Date, zone: TimeZone = .current) -> String {
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = zone
    let c = calendar.dateComponents([.year, .month, .day, .hour, .minute], from: now)
    func two(_ n: Int?) -> String { (n ?? 0) < 10 ? "0\(n ?? 0)" : "\(n ?? 0)" }
    return "ensydo-backup-\(c.year ?? 0)-\(two(c.month))-\(two(c.day))-\(two(c.hour))\(two(c.minute)).zip"
  }

  // MARK: Restoring

  /// Where picked backups are read from: a restore may begin before there's a profile.
  var restoring: URL { folder.appendingPathComponent("restore") }

  /// Copies a file the user picked, which may be gone or closed to the app later, and looks whether
  /// it's a backup.
  public func pick(backup url: URL) async -> Result<PickedBackup, AccountError> {
    let folder = restoring
    return await Task.detached(priority: .userInitiated) {
      #if !os(Linux)
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
      #endif
      // One at a time; also what an earlier run of the app left.
      try? FileManager.default.removeItem(at: folder)
      let copy = folder.appendingPathComponent(UUID().uuidString + ".zip")
      let head = folder.appendingPathComponent("head.json")
      do {
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try FileManager.default.copyItem(at: url, to: copy)
        let entries = try BackupZip.entries(of: copy)
        try BackupZip.extract(entries[0], of: copy, to: head)
        defer { try? FileManager.default.removeItem(at: head) }
        let manifest = try? JSON(text: String(decoding: Data(contentsOf: head), as: UTF8.self))
        let created = manifest?["createdAt"]?.string.flatMap {
          try? Date($0, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true))
        }
        return .success(PickedBackup(url: copy, entries: entries, created: created))
      } catch {
        try? FileManager.default.removeItem(at: folder)
        return .failure(AccountError(error is BackupZip.NotABackup ? "not_a_backup" : "file_io"))
      }
    }.value
  }

  public func drop(_ backup: PickedBackup) {
    try? FileManager.default.removeItem(at: backup.url)
    // The folder too, unless another one was picked meanwhile.
    rmdir(backup.url.deletingLastPathComponent().path)
  }
  public func drop(_ backup: MadeBackup) {
    try? FileManager.default.removeItem(at: backup.url.deletingLastPathComponent())
  }
  public func drop(_ export: Export) {
    try? FileManager.default.removeItem(at: export.url.deletingLastPathComponent())
  }

  /// Adds what's in a backup to the open profile. Nothing here is replaced: the newer change wins.
  // @feature:backup.restore
  public func restore(_ backup: PickedBackup, recoveryKey: String) async
    -> Result<Restored, AccountError>
  {
    guard phase == .open else { return .failure(AccountError("closed")) }
    defer { keepWay() }
    do {
      let head = try await unpack(backup)
      return .success(
        try await merge(backup, head, recoveryKey: recoveryKey, account: server != nil))
    } catch let error as AccountError {
      return .failure(error)
    } catch {
      return .failure(AccountError(error is BackupZip.NotABackup ? "not_a_backup" : "file_io"))
    }
  }

  /// A backup's manifest and records, as the core's own names for them.
  struct Unpacked: Sendable {
    let manifest: String
    let records: String
  }

  func unpack(_ backup: PickedBackup) async throws -> Unpacked {
    let id = UUID().uuidString.lowercased()
    let head = Unpacked(manifest: "restore-\(id).json", records: "restore-\(id).msgpack")
    guard let transfers, let manifest = transfers.url(head.manifest),
      let records = transfers.url(head.records)
    else { throw AccountError("closed") }
    try await Task.detached(priority: .userInitiated) {
      try BackupZip.extract(backup.entries[0], of: backup.url, to: manifest)
      do { try BackupZip.extract(backup.entries[1], of: backup.url, to: records) } catch {
        try? FileManager.default.removeItem(at: manifest)
        throw error
      }
    }.value
    return head
  }

  /// The records first, then each attachment to the task it belongs to here.
  func merge(_ backup: PickedBackup, _ head: Unpacked, recoveryKey: String, account: Bool)
    async throws -> Restored
  {
    guard let transfers else { throw AccountError("closed") }
    defer {
      for name in [head.manifest, head.records] {
        if let url = transfers.url(name) { try? FileManager.default.removeItem(at: url) }
      }
    }
    let end = try await self.account(
      "restoreBackup",
      [
        "manifest": .string(head.manifest), "records": .string(head.records),
        "recoveryKey": .string(recoveryKey), "sync": .bool(account),
      ]).get()
    func count(_ name: String) -> Int { end[name]?.int.map(Int.init) ?? 0 }
    var done = Restored(
      restored: count("restored"), inDrafts: count("inDrafts"), unchanged: count("unchanged"),
      skipped: count("skipped"))
    let (spaces, items) = (end["spaces"] ?? [:], end["items"] ?? [:])
    // The server takes a file only for a task it has.
    var upload = account
    if account, backup.entries.count > 2 { upload = await sync() }
    for entry in backup.entries.dropFirst(2) {
      // Not one of ours: a newer app's.
      guard let attached = BackupZip.Attached(name: entry.name) else { continue }
      let transfer = UUID().uuidString.lowercased()
      guard let sealed = transfers.url(transfer + ".sealed") else { continue }
      let out = await Task.detached(priority: .userInitiated) {
        (try? BackupZip.extract(entry, of: backup.url, to: sealed)) != nil
      }.value
      guard out else {
        done.filesFailed += 1
        continue
      }
      let result = await files.run(
        transfer,
        [
          "event": "restoreBackupFile", "now": now, "space": .string(attached.space),
          "id": .string(attached.id), "item": .string(attached.item), "upload": .bool(upload),
          "spaces": spaces, "items": items,
        ])
      if result["outcome"] == "backupFileRestored" {
        // Kept here, but not on the server.
        if account, result["kept"]?.bool == true, result["uploaded"]?.bool != true {
          done.filesFailed += 1
        }
      } else {
        done.filesFailed += 1
        // The rest are only kept here: each would wait for the server as long as this one did.
        if result["code"] == "unreachable" { upload = false }
        try? FileManager.default.removeItem(at: sealed)
      }
    }
    return done
  }

  // MARK: Exporting

  /// Everything as a JSON file, unencrypted, made on this device.
  // @feature:backup.export-json
  public func exportAll() async -> Export? {
    await export(["event": "exportAll"], as: "json")
  }

  /// One list, with every task and what's finished in it, as "json" or "csv".
  // @feature:lists.export
  public func exportList(_ id: String, as kind: String) async -> Export? {
    await export(["event": "export", "id": .string(id), "kind": .string(kind)], as: kind)
  }

  private func export(_ event: [String: JSON], as kind: String) async -> Export? {
    let end = await run(
      .object(event.merging(["feature": "lists", "now": now]) { mine, _ in mine }), call: "lists",
      fits: { $0["export"]?.string == kind })
    guard case .done(let call, nil) = end, let file = call["exported"]?.present,
      let name = file["name"]?.string, let text = file["text"]?.string
    else { return nil }
    let to = files.folder.appendingPathComponent(UUID().uuidString)
      .appendingPathComponent(Files.bare(name))
    return await Task.detached(priority: .userInitiated) {
      do {
        try FileManager.default.createDirectory(
          at: to.deletingLastPathComponent(), withIntermediateDirectories: true)
        try Data(text.utf8).write(to: to, options: Transfers.protection)
        return Export(url: to)
      } catch {
        try? FileManager.default.removeItem(at: to.deletingLastPathComponent())
        return nil
      }
    }.value
  }
}
