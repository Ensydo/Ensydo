import Foundation
import Synchronization
import Testing

@testable import EnsydoKit

/// The daily backups into a folder: when, which files go, and what's never touched.
// @feature:backup.auto-folder
@MainActor
struct BackupFolderTests {
  private final class Time: Sendable {
    let at = Mutex(Date(timeIntervalSince1970: 1_798_444_800))
    var now: Date { at.withLock { $0 } }
    func on(_ hours: Double) { at.withLock { $0 += hours * 3600 } }
  }

  private let time = Time()
  private let keys = MemoryKeys()
  private let home = FileManager.default.temporaryDirectory.appendingPathComponent(
    UUID().uuidString)
  private var folder: URL { home.appendingPathComponent("Backups") }

  init() throws {
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
  }

  private func session() async -> Session {
    let s = Session(
      keys: keys, folder: home.appendingPathComponent("app"), clock: { [time] in time.now })
    await s.start()
    return s
  }

  /// A profile without an account, its recovery key noted.
  private func local() async throws -> Session {
    let s = await session()
    await s.startLocal()
    try #require(s.phase == .open)
    #expect(await s.saveRecoveryKey(typed: try s.makeLocalRecoveryKey().get()) == nil)
    return s
  }

  private var there: [String] {
    (try? FileManager.default.contentsOfDirectory(atPath: folder.path).sorted()) ?? []
  }

  private func until(_ sourceLocation: SourceLocation = #_sourceLocation, _ met: () -> Bool)
    async throws
  {
    for _ in 0..<1000 {
      if met() { return }
      try await Task.sleep(for: .milliseconds(10))
    }
    Issue.record("never got there", sourceLocation: sourceLocation)
  }

  private func made(_ name: String, _ written: Bool = true, _ complete: Bool = true, files: Bool = true)
    -> BackupFolder.Made
  {
    .init(name: name, written: written, complete: complete, files: files)
  }

  @Test func whatGoes() {
    let drop = { (made: [BackupFolder.Made], newest: String) in
      BackupFolder.toDrop(made, newest: newest)
    }
    #expect(drop([made("a")], "a") == [])
    #expect(drop([made("a"), made("b")], "b") == [])
    #expect(drop([made("a"), made("b"), made("c")], "c") == ["a"])
    // One that was cut off isn't the one before.
    #expect(drop([made("a"), made("b", false), made("c")], "c") == ["b"])
    // The newest whole one stays, however many with gaps come after it.
    #expect(
      drop([made("a"), made("b", true, false), made("c", true, false), made("d", true, false)], "d")
        == ["b"])
    // And the newest one that has the attachments.
    #expect(drop([made("a"), made("b", files: false), made("c", files: false)], "c") == [])
  }

  @Test func theFirstComesAtOnceAndTheLastTwoStay() async throws {
    let s = try await local()
    // A file of the user's, and another phone's backup.
    let others = ["ensydo-backup-2020-01-01-0000.zip", "photo.jpg"]
    for name in others { try Data("x".utf8).write(to: folder.appendingPathComponent(name)) }
    #expect(await s.chooseBackupFolder(folder))
    #expect(s.backups.name == "Backups")
    try await until { s.backups.last != nil && !s.backups.running }
    #expect(there.count == 3)
    #expect(s.backups.last?.missing == 0)
    let first = try #require(there.first { !others.contains($0) })
    // In the same minute: beside it, not over it.
    #expect(await s.backUpNow())
    #expect(there.contains(first.replacingOccurrences(of: ".zip", with: "-2.zip")))
    time.on(1)
    #expect(await s.backUpNow())
    #expect(there.count == 4)
    #expect(!there.contains(first))
    #expect(others.allSatisfy(there.contains))
    // It's one that can be read.
    let newest = try #require(there.last { $0.hasPrefix("ensydo") })
    let picked = try await s.pick(backup: folder.appendingPathComponent(newest)).get()
    s.drop(picked)
  }

  @Test func onceADayWhileTheAppIsOnScreen() async throws {
    var s = try await local()
    #expect(await s.chooseBackupFolder(folder))
    try await until { s.backups.last != nil && !s.backups.running }
    time.on(23)
    #expect(!s.backups.due(time.now))
    s.close()
    // Known again after a restart.
    s = await session()
    #expect(s.backups.name == "Backups")
    #expect(s.backups.last != nil)
    time.on(2)
    #expect(s.backups.due(time.now))
    #expect(there.count == 1)
    s.visible(true)
    try await until { there.count == 2 && !s.backups.running }
    #expect(!s.backups.due(time.now))
    // A clock that was wrong doesn't hold it up for years.
    time.on(-1000)
    #expect(s.backups.due(time.now))
  }

  @Test func aFolderThatIsGoneIsToldOnce() async throws {
    let s = try await local()
    #expect(await s.chooseBackupFolder(folder))
    try await until { s.backups.last != nil && !s.backups.running }
    let aside = home.appendingPathComponent("aside")
    try FileManager.default.moveItem(at: folder, to: aside)
    time.on(25)
    s.visible(true)
    try await until { s.backups.lost && !s.backups.running }
    // A cloud's app may just not have been ready: told at the second try.
    #expect(s.problem == nil)
    time.on(2)
    s.visible(true)
    try await until { s.problem != nil }
    #expect(s.problem == "backup_folder")
    #expect(s.backups.lost)
    #expect(!s.backups.running)
    s.problem = nil
    // Not at every sync: again in an hour, and quietly.
    #expect(!s.backups.due(time.now))
    time.on(2)
    #expect(s.backups.due(time.now))
    #expect(await !s.backUpNow())
    #expect(!s.backups.tellLost())
    // Back where it was, it goes on.
    try FileManager.default.moveItem(at: aside, to: folder)
    #expect(await s.backUpNow())
    #expect(!s.backups.lost)
    #expect(there.count == 2)
  }

  @Test func anotherFoldersBackupsStayThere() async throws {
    let s = try await local()
    #expect(await s.chooseBackupFolder(folder))
    try await until { s.backups.last != nil && !s.backups.running }
    let next = home.appendingPathComponent("Next")
    try FileManager.default.createDirectory(at: next, withIntermediateDirectories: true)
    #expect(await s.chooseBackupFolder(next))
    try await until { s.backups.last != nil && !s.backups.running }
    for _ in 0..<3 {
      time.on(1)
      #expect(await s.backUpNow())
    }
    #expect(there.count == 1)
    #expect(try FileManager.default.contentsOfDirectory(atPath: next.path).count == 2)
    #expect(await !s.chooseBackupFolder(home.appendingPathComponent("none")))
    #expect(s.backups.name == "Next")
    s.stopBackups()
    #expect(s.backups.name == nil)
    #expect(await !s.backUpNow())
    #expect(try FileManager.default.contentsOfDirectory(atPath: next.path).count == 2)
  }

  @Test func itCanBeStoppedWhileOneIsUnderWay() async throws {
    let s = try await local()
    #expect(await s.chooseBackupFolder(folder))
    try await until { s.backups.last != nil && !s.backups.running }
    time.on(1)
    var stopped = false
    let well = await s.backups.write(time.now, files: false) {
      s.stopBackups()
      stopped = !s.backups.running && s.backups.name == nil
      return await s.makeBackup(withFiles: false)
    } drop: { s.drop($0) }
    #expect(stopped)
    #expect(!well)
    #expect(there.count == 1)
    #expect(!s.backups.running)
  }

  @Test func aPartIsNeverLeftAndAnotherFileNeverWrittenOver() async throws {
    let s = try await local()
    let made = try await s.makeBackup(withFiles: false).get()
    let mark = Data(folder.path.utf8)
    // Fewer bytes than it should have: taken away again.
    let more = MadeBackup(
      url: made.url, bytes: made.bytes + 1, skipped: made.skipped, missing: made.missing)
    #expect(BackupFolder.put(more, "a.zip", mark) == .nothing)
    #expect(there.isEmpty)
    let theirs = folder.appendingPathComponent("a.zip")
    try Data("theirs".utf8).write(to: theirs)
    #expect(BackupFolder.put(made, "a.zip", mark) == .nothing)
    #expect(try Data(contentsOf: theirs) == Data("theirs".utf8))
    #expect(BackupFolder.put(made, "b.zip", mark) == .written)
    s.drop(made)
  }

  @Test func noneBeforeTheRecoveryKeyIsNoted() async throws {
    let s = await session()
    await s.startLocal()
    #expect(await s.chooseBackupFolder(folder))
    try await until { s.backups.failed }
    #expect(there.isEmpty)
  }

  @Test func whatIsKnownOfItGoesWithTheProfile() async throws {
    let s = try await local()
    #expect(await s.chooseBackupFolder(folder))
    try await until { s.backups.last != nil && !s.backups.running }
    #expect(await s.deleteLocal() == nil)
    #expect(s.backups.name == nil)
    let left = try FileManager.default.contentsOfDirectory(
      atPath: home.appendingPathComponent("app").path)
    #expect(!left.contains { $0.hasSuffix(".backups") })
    // The backups are what's left to the user.
    #expect(there.count == 1)
  }
}
