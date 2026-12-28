import Foundation
import Testing

@testable import EnsydoKit

struct BackupZipTests {
  let folder: URL
  init() throws {
    folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
  }

  func file(_ name: String, _ data: Data = Data()) throws -> URL {
    let url = folder.appendingPathComponent(name)
    try data.write(to: url)
    return url
  }

  func zip(_ manifest: Data = Data("{}".utf8), _ records: Data = Data([1, 2, 3])) throws -> Data {
    let zip = folder.appendingPathComponent("made.zip")
    try BackupZip.write(
      zip, manifest: file("m", manifest), records: file("r", records), at: SessionTests.now)
    return try Data(contentsOf: zip)
  }

  func read(_ data: Data) throws -> (files: Int, manifest: Data, records: Data) {
    let (m, r) = (folder.appendingPathComponent("m2"), folder.appendingPathComponent("r2"))
    let files = try BackupZip.read(file("read.zip", data), manifest: m, records: r)
    return (files, try Data(contentsOf: m), try Data(contentsOf: r))
  }

  @Test func whatIsWrittenIsReadBack() throws {
    // More than one piece, and nothing at all.
    let long = Data((0..<600_000).map { UInt8(truncatingIfNeeded: $0 &* 31) })
    let back = try read(zip(Data("{\"a\":1}".utf8), long))
    #expect(back.manifest == Data("{\"a\":1}".utf8))
    #expect(back.records == long)
    #expect(back.files == 0)
    #expect(try read(zip(Data("{}".utf8), Data())).records.isEmpty)
  }

  /// Made by fflate, as the web app makes them: the sizes come after each entry, and there's an
  /// attachment.
  @Test func aBackupOfTheWebAppIsRead() throws {
    let web = """
      UEsDBBQACAAAACBNal0AAAAAAAAAAAAAAAALAAAAYmFja3VwLmpzb257InYiOjF9UEsHCD3n24QHAAAABwAAAFBLAwQU
      AAgAAAAgTWpdAAAAAAAAAAAAAAAADwAAAHJlY29yZHMubXNncGFja2FiY1BLBwjCQSQ1AwAAAAMAAABQSwMEFAAIAAAA
      IE1qXQAAAAAAAAAAAAAAAHQAAABmaWxlcy8xMTExMTExMS0xMTExLTQxMTEtODExMS0xMTExMTExMTExMTEvMjIyMjIy
      MjItMjIyMi00MjIyLTgyMjItMjIyMjIyMjIyMjIyLzMzMzMzMzMzLTMzMzMtNDMzMy04MzMzLTMzMzMzMzMzMzMzM3hQ
      SwcIgxbcjAEAAAABAAAAUEsBAhQAFAAIAAAAIE1qXT3n24QHAAAABwAAAAsAAAAAAAAAAAAAAAAAAAAAAGJhY2t1cC5q
      c29uUEsBAhQAFAAIAAAAIE1qXcJBJDUDAAAAAwAAAA8AAAAAAAAAAAAAAAAAQAAAAHJlY29yZHMubXNncGFja1BLAQIU
      ABQACAAAACBNal2DFtyMAQAAAAEAAAB0AAAAAAAAAAAAAAAAAIAAAABmaWxlcy8xMTExMTExMS0xMTExLTQxMTEtODEx
      MS0xMTExMTExMTExMTEvMjIyMjIyMjItMjIyMi00MjIyLTgyMjItMjIyMjIyMjIyMjIyLzMzMzMzMzMzLTMzMzMtNDMz
      My04MzMzLTMzMzMzMzMzMzMzM1BLBQYAAAAAAwADABgBAAAjAQAAAAA=
      """
    let back = try read(#require(Data(base64Encoded: web, options: .ignoreUnknownCharacters)))
    #expect(back.manifest == Data("{\"v\":1}".utf8))
    #expect(back.records == Data("abc".utf8))
    #expect(back.files == 1)
  }

  @Test func theChecksumIsAZips() {
    var crc = CRC32()
    crc.add(Data("1234".utf8))
    crc.add(Data("56789".utf8))
    #expect(crc.value == 0xCBF4_3926)
  }

  @Test func anythingElseIsNotABackup() throws {
    let good = try zip()
    var changed: [Data] = [
      Data(), Data("PK".utf8), Data(count: 100), good + Data([0]), Data([0]) + good,
      good.dropLast(1),
      good.dropFirst(1),
    ]
    // Each byte of its frame matters: names, methods, sizes, places, checksums.
    let text = { (s: String) in good.range(of: Data(s.utf8))!.lowerBound }
    let records = text("records.msgpack") + 15
    let directory = good.range(of: Data([0x50, 0x4b, 1, 2]))!.lowerBound
    for at in [
      records, directory, directory + 8, directory + 10, directory + 16, directory + 20,
      directory + 24, directory + 42, directory + 46, good.count - 22, good.count - 12,
      good.count - 6, good.count - 1,
    ] {
      var bad = good
      bad[at] ^= 1
      changed.append(bad)
    }
    for (i, bad) in changed.enumerated() {
      #expect(throws: BackupZip.NotABackup.self, "\(i)") { try read(Data(bad)) }
    }
  }

  /// Each byte changed alone never crashes the reader.
  @Test func noBrokenFileStopsTheApp() throws {
    let good = try zip()
    for at in good.indices {
      for value: UInt8 in [0, 0x7f, 0xff] {
        var bad = good
        bad[at] = value
        _ = try? read(bad)
      }
    }
  }

  @Test func aBackupIsNamedByItsTime() {
    let zone = TimeZone(identifier: "Europe/Berlin")!
    #expect(Session.backupName(SessionTests.now, in: zone) == "ensydo-backup-2026-11-10-0941.zip")
  }
}

/// A whole backup against the real core.
@MainActor
struct BackupTests {
  let one = SessionTests()

  private func titles(_ s: Session, _ tests: SessionTests) async throws -> [String] {
    try await tests.screen(s, .today, as: Today.self) { !$0.groups.isEmpty }
      .groups.flatMap(\.rows).map(\.title)
  }

  @Test func aBackupBringsATaskToAnotherPhone() async throws {
    let s = try await one.started()
    _ = try #require(await s.add("Water the plants today", from: .today))
    // Nobody could open one yet.
    #expect(await s.hasRecoveryKey() == false)
    guard case .failure(let none) = await s.makeBackup() else {
      Issue.record("made without a key")
      return
    }
    #expect(none.code == "no_recovery_key")
    let key = try await s.makeLocalRecoveryKey().get()
    #expect(await s.saveRecoveryKey(typed: "wrong") != nil)
    #expect(await s.hasRecoveryKey() == false)
    #expect(await s.saveRecoveryKey(typed: key) == nil)
    #expect(await s.hasRecoveryKey() == true)

    let made = try await s.makeBackup().get()
    #expect(made.skipped == 0)
    #expect(try Data(contentsOf: made.file).count == Int(made.bytes))
    let picked = try await PickedBackup.take(made.file).get()
    #expect(picked.made == SessionTests.now)
    #expect(picked.files == 0)

    let phone = SessionTests()
    let two = phone.session()
    await two.start()
    // A wrong key leaves nothing behind, and the next one works.
    let other = try await SessionTests().started().makeLocalRecoveryKey().get()
    #expect(
      await two.restore(picked, recoveryKey: other) == .failure(AccountError("wrong_recovery_key")))
    #expect(
      await two.restore(picked, recoveryKey: "x")
        == .failure(AccountError("malformed_recovery_key")))
    #expect(two.phase == .welcome)
    #expect(try FileManager.default.contentsOfDirectory(atPath: phone.folder.path).isEmpty)
    #expect(try phone.keys.read("profile") == nil)

    let restored = try await two.restore(picked, recoveryKey: " \(key)\n").get()
    #expect(restored.restored > 0)
    #expect(two.phase == .open)
    #expect(try await titles(two, phone) == ["Water the plants"])
    // The Inbox is the backup's, not an empty one beside it.
    let inbox = try #require(two.browse.shown.model?.inbox)
    let list = try await phone.screen(two, .list(inbox.id), as: ListScreen.self) {
      !$0.parts.isEmpty
    }
    #expect(list.parts.flatMap(\.rows).map(\.task.title) == ["Water the plants"])
    #expect(two.browse.shown.model?.areas.flatMap(\.lists).isEmpty == true)
    #expect(await two.hasRecoveryKey() == true)

    // Again into what's there: nothing twice.
    let again = try await two.restore(picked, recoveryKey: key).get()
    #expect(again.restored == 0)
    #expect(try await titles(two, phone) == ["Water the plants"])

    // Opened again, it's still there, and nothing lies around.
    two.close()
    let later = phone.session()
    await later.start()
    #expect(later.phase == .open)
    #expect(try await titles(later, phone) == ["Water the plants"])
    #expect(try phone.keys.read("unfinished") == nil)
    #expect(
      try FileManager.default.contentsOfDirectory(atPath: #require(later.passing).path).isEmpty)

    made.discard()
    picked.discard()
    #expect(try FileManager.default.contentsOfDirectory(atPath: #require(s.passing).path).isEmpty)
  }

  @Test func aBackupOfOtherKeysIsNotMergedIn() async throws {
    let s = try await one.started()
    let key = try await s.makeLocalRecoveryKey().get()
    #expect(await s.saveRecoveryKey(typed: key) == nil)
    let made = try await s.makeBackup().get()
    let picked = try await PickedBackup.take(made.file).get()
    let two = try await SessionTests().started()
    #expect(await two.restore(picked, recoveryKey: key) == .failure(AccountError("other_keys")))
    #expect(two.phase == .open)
  }

  @Test func aFileThatIsNoBackupIsSaid() async throws {
    let file = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    try Data("hello".utf8).write(to: file)
    #expect(await PickedBackup.take(file) == .failure(AccountError("not_a_backup")))
  }
}
