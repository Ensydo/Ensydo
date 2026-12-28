import Foundation
import Observation

/// The folder the daily backups go to, as Android's backup/BackupFolder.kt: picked once in Files,
/// so it can be in iCloud Drive or another app's place, not the app's own, which goes with the app.
/// Each backup is a new `ensydo-backup-<date>-<time>.zip` there; once it's written, the earlier ones
/// this profile made go but the one before it and the newest complete one. Files it didn't make
/// (another phone's, a download saved there) are never touched. What's known of the folder lies
/// beside the profile's store and goes with it; the backups stay.
// @feature:backup.auto-folder
@MainActor
@Observable
public final class BackupFolder {
  /// The last backup written there.
  public struct Last: Codable, Hashable, Sendable {
    public let at: Date
    public let bytes: Int64
    /// Records, and attachments, that aren't in it.
    public let skipped: Int
    public let missing: Int
  }

  /// A backup made there, by its file's name. Not `written`: it was cut off. `complete`: nothing is
  /// missing in it. `files`: attachments were to be in it.
  struct Made: Codable, Hashable, Sendable {
    let name: String
    var written = false
    var complete = false
    var files: Bool
  }

  /// A field added later must be optional.
  private struct Kept: Codable {
    /// Whose backups these are: a store may get another user.
    var owner: String
    var mark: Data
    var name: String
    var made: [Made] = []
    var last: Last?
    /// The user was told that it's gone.
    var toldLost: Bool?
  }

  /// The folder's name; nil: none is picked.
  public var name: String? { kept?.name }
  public var last: Last? { kept?.last }
  /// Deleted, or closed to the app: it gets no backups until one is picked again or it's back.
  public private(set) var lost = false
  /// The last try didn't work.
  public private(set) var failed = false
  public private(set) var running = false

  private var kept: Kept?
  @ObservationIgnored private var file: URL?
  @ObservationIgnored private var owner = ""
  /// Counts the profiles and folders: a backup under way notes nothing in the next one's.
  @ObservationIgnored private var turn = 0
  /// The last try by itself, so that one that fails isn't made again at every sync.
  @ObservationIgnored private var tried: Date?
  /// Tries in a row that didn't find the folder.
  @ObservationIgnored private var misses = 0

  static let every: TimeInterval = 24 * 60 * 60
  static let again: TimeInterval = 60 * 60

  func begin(_ file: URL, owner: String) {
    end()
    (self.file, self.owner) = (file, owner)
    kept = (try? Data(contentsOf: file)).flatMap { try? JSONDecoder().decode(Kept.self, from: $0) }
    if kept?.owner != owner { kept = nil }
  }

  func end() {
    turn += 1
    (file, kept, tried, lost, failed, running) = (nil, nil, nil, false, false, false)
    misses = 0
  }

  /// The folder just picked is the one from now on; false when it can't be kept. The one it was
  /// already keeps its backups' names; another one's aren't this one's to delete.
  func choose(_ url: URL) async -> Bool {
    let (at, before) = (turn, kept?.mark)
    let new = await Task.detached { () -> (mark: Data, same: Bool)? in
      guard let mark = Self.mark(url) else { return nil }
      let old = before.flatMap(Self.folder)?.url.standardizedFileURL.path
      return (mark, old == url.standardizedFileURL.path)
    }.value
    guard at == turn, !running, let new else { return false }
    var next = Kept(owner: owner, mark: new.mark, name: url.lastPathComponent)
    if new.same, let kept { (next.made, next.last) = (kept.made, kept.last) }
    turn += 1
    kept = next
    guard save() else {
      kept = nil
      return false
    }
    (lost, failed, tried, misses) = (false, false, nil, 0)
    return true
  }

  /// No more backups there; those made stay. Also while one is under way: another app that keeps the
  /// folder may never answer.
  func stop() {
    turn += 1
    (kept, tried, lost, failed, running) = (nil, nil, false, false, false)
    misses = 0
    if let file { try? FileManager.default.removeItem(at: file) }
  }

  /// One is picked and its last backup is a day old, or there's none.
  func due(_ now: Date) -> Bool {
    guard let kept, !running else { return false }
    if let tried, now >= tried, now < tried + Self.again { return false }
    guard let last = kept.last else { return true }
    return now >= last.at + Self.every || now < last.at
  }

  /// Whether the folder is there; a bookmark that went stale is made anew.
  public func look() async -> Bool {
    guard let mark = kept?.mark else { return false }
    let at = turn
    let found = await Task.detached { () -> (there: Bool, mark: Data?) in
      guard let folder = Self.folder(mark), Self.within(folder.url, Self.isThere) else {
        return (false, nil)
      }
      return (true, folder.stale ? Self.mark(folder.url) : nil)
    }.value
    guard at == turn else { return false }
    lost = !found.there
    if let new = found.mark { kept?.mark = new }
    // Back again: a later loss is told again.
    if found.there, kept?.toldLost == true { kept?.toldLost = nil }
    if found.mark != nil || found.there { save() }
    return found.there
  }

  /// Whether the user still has to be told that the folder is gone: once, and only when a second try
  /// didn't find it either, as a cloud's app may just not be ready.
  func tellLost() -> Bool {
    guard lost, misses > 1, kept != nil, kept?.toldLost != true else { return false }
    kept?.toldLost = true
    save()
    return true
  }

  /// Makes a backup with `make` and puts it into the folder.
  func write(
    _ now: Date, files: Bool, make: () async -> Result<MadeBackup, AccountError>,
    drop: (MadeBackup) -> Void
  ) async -> Bool {
    guard kept != nil, !running else { return false }
    running = true
    tried = now
    let at = turn
    defer { if at == turn { running = false } }
    guard await look() else {
      if at == turn { misses += 1 }
      return false
    }
    misses = 0
    guard case .success(let backup) = await make() else {
      if at == turn { failed = true }
      return false
    }
    defer { drop(backup) }
    guard at == turn, let mark = kept?.mark else { return false }
    // Its name is written down before the file is there: one cut off is deleted later.
    let name = await Task.detached { Self.free(backup.url.lastPathComponent, mark) }.value
    guard at == turn else { return false }
    guard let name else {
      failed = true
      return false
    }
    kept?.made.append(Made(name: name, files: files))
    guard save() else {
      kept?.made.removeLast()
      failed = true
      return false
    }
    let well = await Task.detached(priority: .utility) { Self.put(backup, name, mark) }.value
    // Closed or let go meanwhile: a whole file stays where it went.
    guard at == turn else { return well == .written }
    guard well == .written else {
      // A part that couldn't be deleted goes once the next backup is there.
      if well == .nothing { kept?.made.removeAll { $0.name == name } }
      save()
      failed = true
      return false
    }
    if let i = kept?.made.firstIndex(where: { $0.name == name }) {
      kept?.made[i].written = true
      kept?.made[i].complete = backup.skipped == 0 && backup.missing == 0
    }
    kept?.last = Last(at: now, bytes: backup.bytes, skipped: backup.skipped, missing: backup.missing)
    failed = false
    // Only once it's written down that the new one is there.
    guard save() else { return true }
    let old = Self.toDrop(kept?.made ?? [], newest: name)
    let gone = await Task.detached(priority: .utility) { Self.delete(old, mark) }.value
    guard at == turn else { return true }
    kept?.made.removeAll { gone.contains($0.name) }
    save()
    return true
  }

  @discardableResult
  private func save() -> Bool {
    guard let file, let kept else { return false }
    do {
      try JSONEncoder().encode(kept).write(to: file, options: .atomic)
      return true
    } catch { return false }
  }

  /// Which of `made`, in the order they were made, go once `newest` is written: all but it, the
  /// finished one before it, the newest complete one (one with something missing never pushes it
  /// out) and the newest complete one that has the attachments. One that was cut off goes.
  nonisolated static func toDrop(_ made: [Made], newest: String) -> [String] {
    let written = made.filter(\.written).reversed()
    let keep: Set<String?> = [
      newest,
      written.first { $0.name != newest }?.name,
      written.first(where: \.complete)?.name,
      written.first { $0.complete && $0.files }?.name,
    ]
    return made.map(\.name).filter { !keep.contains($0) }
  }

  // MARK: The files, off the main thread

  /// What finds the folder again after a restart; its access goes along.
  nonisolated private static func mark(_ url: URL) -> Data? {
    within(url) { isThere($0) ? bookmark($0) : nil }
  }

  nonisolated private static func bookmark(_ url: URL) -> Data? {
    #if os(Linux)
      Data(url.path.utf8)
    #else
      try? url.bookmarkData()
    #endif
  }

  nonisolated private static func folder(_ mark: Data) -> (url: URL, stale: Bool)? {
    #if os(Linux)
      return (URL(fileURLWithPath: String(decoding: mark, as: UTF8.self), isDirectory: true), false)
    #else
      var stale = false
      guard let url = try? URL(resolvingBookmarkData: mark, bookmarkDataIsStale: &stale) else {
        return nil
      }
      return (url, stale)
    #endif
  }

  nonisolated private static func within<T>(_ url: URL, _ work: (URL) -> T) -> T {
    #if os(Linux)
      return work(url)
    #else
      let scoped = url.startAccessingSecurityScopedResource()
      defer { if scoped { url.stopAccessingSecurityScopedResource() } }
      return work(url)
    #endif
  }

  /// A folder that's in Files' Recently Deleted is still found, and would be emptied with it.
  nonisolated private static func isThere(_ url: URL) -> Bool {
    var folder: ObjCBool = false
    return FileManager.default.fileExists(atPath: url.path, isDirectory: &folder)
      && folder.boolValue && !url.pathComponents.contains(".Trash")
  }

  /// `name`, or with a number where another file has it already.
  nonisolated private static func free(_ name: String, _ mark: Data) -> String? {
    guard let folder = folder(mark) else { return nil }
    let bare = name.hasSuffix(".zip") ? String(name.dropLast(4)) : name
    return within(folder.url) { url in
      ([name] + (2...99).map { "\(bare)-\($0).zip" }).first {
        !FileManager.default.fileExists(atPath: url.appendingPathComponent($0).path)
      }
    }
  }

  /// What's there after a try: all of it, nothing of it, or a part that couldn't be deleted.
  enum Put { case written, nothing, part }

  nonisolated static func put(_ backup: MadeBackup, _ name: String, _ mark: Data) -> Put {
    guard let folder = folder(mark) else { return .nothing }
    return within(folder.url) { url in
      let to = url.appendingPathComponent(name)
      var part = false
      let well = coordinated(to, deleting: false) { to in
        // Never over a file that came meanwhile.
        do { try FileManager.default.copyItem(at: backup.url, to: to) } catch CocoaError.fileWriteFileExists {
          return false
        } catch {
          part = !cleared(to)
          return false
        }
        let bytes = (try? FileManager.default.attributesOfItem(atPath: to.path))?[.size] as? NSNumber
        if bytes?.int64Value == backup.bytes { return true }
        part = !cleared(to)
        return false
      }
      return well ? .written : part ? .part : .nothing
    }
  }

  /// Nothing is there any more; a folder out of reach can't tell.
  nonisolated private static func cleared(_ file: URL) -> Bool {
    if (try? FileManager.default.removeItem(at: file)) != nil { return true }
    return isThere(file.deletingLastPathComponent())
      && !FileManager.default.fileExists(atPath: file.path)
  }

  /// The names that aren't there any more.
  nonisolated private static func delete(_ names: [String], _ mark: Data) -> Set<String> {
    guard !names.isEmpty, let folder = folder(mark) else { return [] }
    return within(folder.url) { url in
      // Out of reach isn't gone.
      guard isThere(url) else { return [] }
      return Set(
        names.filter { name in
          let file = url.appendingPathComponent(name)
          // iCloud may keep only a stand-in here for a file that isn't on the phone.
          let standIn = url.appendingPathComponent(".\(name).icloud")
          guard
            [file, standIn].contains(where: { FileManager.default.fileExists(atPath: $0.path) })
          else { return true }
          return coordinated(file, deleting: true) {
            (try? FileManager.default.removeItem(at: $0)) != nil
          }
        })
    }
  }

  /// With whoever keeps the folder in sync.
  nonisolated private static func coordinated(
    _ url: URL, deleting: Bool, _ work: (URL) -> Bool
  ) -> Bool {
    #if os(Linux)
      return work(url)
    #else
      var well = false
      var error: NSError?
      NSFileCoordinator().coordinate(
        writingItemAt: url, options: deleting ? .forDeleting : [], error: &error
      ) { well = work($0) }
      return well && error == nil
    #endif
  }
}

extension Session {
  /// The setting "Include attachments", kept on the device by the app.
  public static let backupFiles = "backup files"
  private var withFiles: Bool {
    UserDefaults.standard.object(forKey: Self.backupFiles) as? Bool ?? true
  }

  /// Backups go to this folder from now on, the first one at once. False: it can't be used.
  public func chooseBackupFolder(_ url: URL) async -> Bool {
    guard phase == .open, await backups.choose(url) else { return false }
    Task { await backUpNow() }
    return true
  }

  public func stopBackups() { backups.stop() }

  @discardableResult
  public func backUpNow() async -> Bool {
    guard phase == .open else { return false }
    onBackup?(true)
    defer { onBackup?(false) }
    let files = withFiles
    let well = await backups.write(clock(), files: files) { await makeBackup(withFiles: files) } drop: {
      drop($0)
    }
    if well { first.backedUp() }
    return well
  }

  /// The day's backup, while the app is on screen and all the profile has is here.
  func backUpIfDue() {
    guard phase == .open, onScreen, first.ready, backups.due(clock()) else { return }
    Task {
      // A profile's backups open with its recovery key: none before it's noted.
      guard await recoveryKnown() == true, backups.due(clock()) else { return }
      if await !backUpNow(), backups.tellLost() { problem = "backup_folder" }
    }
  }
}
