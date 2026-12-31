import EnsydoGlance
import Foundation
import Testing

@testable import EnsydoKit

private let server = ProcessInfo.processInfo.environment["ENSYDO_TEST_SERVER"].flatMap {
  URL(string: $0)
}

/// Backups: the zip by itself, then made, picked and restored by the app's session.
@MainActor
struct BackupTests {
  @MainActor struct Device {
    let keys = MemoryKeys()
    let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    func session() async -> Session {
      let s = Session(keys: keys, folder: folder)
      await s.start()
      return s
    }
  }

  /// The screen once it meets `until`; what it was last if that takes over 10 s.
  private func screen<M: Decodable & Sendable>(
    _ s: Session, _ key: ScreenKey, as _: M.Type, until: (M) -> Bool
  ) async throws -> M {
    let model = ScreenModel<M>(key, s.hub)
    let running = Task { await model.run() }
    defer { running.cancel() }
    for _ in 0..<1000 {
      if let m = model.shown.model, until(m) { return m }
      try await Task.sleep(for: .milliseconds(10))
    }
    // An upload that failed says so here, one still under way has no problem.
    let uploads = s.files.uploads.map { "\($0.file.name): \($0.problem ?? "under way, \($0.share)")" }
    Issue.record("\(key) never got there; uploads: \(uploads); sync: \(s.syncStatus)")
    return try #require(model.shown.model)
  }

  private func inbox(_ s: Session) async throws -> String {
    let browse = try await screen(s, .browse, as: Browse.self) { $0.inbox != nil }
    return try #require(browse.inbox).id
  }

  private func titles(_ s: Session, count: Int) async throws -> [String] {
    let list = try await screen(s, .list(inbox(s)), as: ListScreen.self) {
      $0.parts.flatMap(\.rows).count >= count
    }
    return list.parts.flatMap(\.rows).map(\.task.title).sorted()
  }

  private let words = Data("what the file says".utf8)

  /// A profile without an account that has two tasks, one with a file, and its recovery key.
  private func written(_ device: Device) async throws -> (Session, key: String) {
    let s = await device.session()
    await s.startLocal()
    try #require(s.phase == .open)
    let list = try await inbox(s)
    await s.add("Renew the passport", from: .list(list))
    await s.add("Water the plants", from: .list(list))
    let rows = try await screen(s, .list(list), as: ListScreen.self) {
      $0.parts.flatMap(\.rows).count == 2
    }.parts.flatMap(\.rows)
    let task = try #require(rows.first { $0.task.title == "Renew the passport" }).id
    let file = try #require(await s.files.take(words, name: "form.txt", type: "text/plain"))
    s.files.attach([file], to: task)
    _ = try await screen(s, .task(task), as: TaskCard.self) { !$0.attachments.isEmpty }
    #expect(await s.recoveryKnown() == false)
    #expect(await s.makeBackup(withFiles: true) == .failure(AccountError("no_recovery_key")))
    let key = try await s.makeLocalRecoveryKey().get()
    #expect(await s.saveRecoveryKey(typed: key) == nil)
    #expect(await s.recoveryKnown() == true)
    return (s, key)
  }

  /// What the file of the task says, opened from the task's card.
  private func opened(_ s: Session) async throws -> Data {
    let rows = try await screen(s, .list(inbox(s)), as: ListScreen.self) {
      $0.parts.flatMap(\.rows).contains { $0.task.title == "Renew the passport" }
    }.parts.flatMap(\.rows)
    let task = try #require(rows.first { $0.task.title == "Renew the passport" }).id
    let card = try await screen(s, .task(task), as: TaskCard.self) { !$0.attachments.isEmpty }
    let attached = try #require(card.attachments.first)
    let file = try #require(await s.files.open(attached, of: task))
    defer { s.files.close(file) }
    #expect(file.url.lastPathComponent == "form.txt")
    return try Data(contentsOf: file.url)
  }

  /// A trial that ended: before the server's copy goes, each device fetches the files it lacks.
  // @feature:billing.plan-notices
  @Test(.enabled(if: server != nil)) func theFilesAreHereBeforeTheServersCopyGoes() async throws {
    let server = try #require(server)
    let (email, password) = ("\(UUID().uuidString.lowercased())@example.com", "correct horse battery")
    let one = await Device().session()
    try #require(await one.signUp(server: server, email: email, password: password) == .signedIn)
    let list = try await inbox(one)
    await one.add("Renew the passport", from: .list(list))
    let row = try #require(
      try await screen(one, .list(list), as: ListScreen.self) { !$0.parts.flatMap(\.rows).isEmpty }
        .parts.flatMap(\.rows).first)
    let file = try #require(await one.files.take(words, name: "form.txt", type: "text/plain"))
    one.files.attach([file], to: row.id)
    _ = try await screen(one, .task(row.id), as: TaskCard.self) { !$0.attachments.isEmpty }
    try #require(await one.sync())
    one.close()

    let device = Device()
    var two = await device.session()
    try #require(await two.signIn(server: server, email: email, password: password) == .signedIn)
    try #require(await two.sync())
    two.close()
    /// Started with its account at this address, then told that the server's copy goes.
    func told(_ address: String) async throws -> Session {
      let data = try #require(device.keys.read("profile"))
      var profile = try #require(JSONSerialization.jsonObject(with: data) as? [String: Any])
      profile["server"] = address
      try device.keys.write("profile", JSONSerialization.data(withJSONObject: profile))
      let s = await device.session()
      s.planned(["view": ["notices": [], "deletes": "2027-01-04T00:00:00.000Z"]])
      #expect(s.holding)
      for _ in 0..<1000 where s.holding { try await Task.sleep(for: .milliseconds(10)) }
      return s
    }
    func kept() -> [String] {
      let all = FileManager.default.enumerator(atPath: device.folder.path)?.allObjects ?? []
      return all.compactMap { $0 as? String }.filter { $0.hasSuffix(".kept") }
    }
    #expect(kept().isEmpty)
    // Nothing answers there: tried again later.
    two = try await told("http://127.0.0.1:9")
    #expect(two.filesHeld == nil && !two.holding && kept().isEmpty)
    two.close()

    two = try await told(server.absoluteString)
    #expect(two.filesHeld == "2027-01-04T00:00:00.000Z")
    #expect(kept().count == 1)
    two.close()
    #expect(two.filesHeld == nil)
    // Sealed as the server had it.
    let copy = try #require(kept().first)
    let bytes = try Data(contentsOf: device.folder.appendingPathComponent(copy))
    #expect(!bytes.isEmpty && bytes.range(of: words) == nil)
  }

  // @feature:capture.today-widget
  @Test func theWidgetHasARestoredProfilesTasks() async throws {
    let (one, key) = try await written(Device())
    await one.add("Stretch today", from: .today)
    let made = try await one.makeBackup(withFiles: false).get()
    let shared = MemoryKeys()
    let two = Session(
      keys: MemoryKeys(),
      folder: FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString),
      widget: shared)
    await two.start()
    _ = try await two.startLocal(from: two.pick(backup: made.url).get(), recoveryKey: key).get()
    for _ in 0..<500 {
      if case .tasks(let glance, _) = GlanceBook(shared).shown(), let day = glance.dates.first,
        glance.rows(on: day).map(\.title) == ["Stretch"]
      { return }
      try await Task.sleep(for: .milliseconds(10))
    }
    Issue.record("the widget never got them")
  }

  // @feature:backup.download
  // @feature:backup.include-attachments
  // @feature:backup.local-setup
  // @feature:backup.restore
  @Test func aLocalProfileComesBackFromItsBackup() async throws {
    let (one, key) = try await written(Device())
    let made = try await one.makeBackup(withFiles: true).get()
    #expect(made.skipped == 0 && made.missing == 0 && made.bytes > 0)
    #expect(try #/ensydo-backup-\d{4}-\d\d-\d\d-\d{4}\.zip/#.wholeMatch(in: made.url.lastPathComponent) != nil)
    // Encrypted: nothing of it can be read.
    let raw = try Data(contentsOf: made.url)
    #expect(raw.range(of: Data("passport".utf8)) == nil && raw.range(of: words) == nil)

    let phone = Device()
    let two = await phone.session()
    let picked = try await two.pick(backup: made.url).get()
    let created = try #require(picked.created)
    #expect(abs(created.timeIntervalSinceNow) < 60)
    // A key that isn't its own leaves the start screen, and the file for another try.
    let other = "ABCD-EFGH-JKMN-PQRS-TVWX-YZ01-2345-6789"
    for wrong in ["nonsense", other] {
      guard case .failure = await two.startLocal(from: picked, recoveryKey: wrong) else {
        Issue.record("a wrong key opened it")
        return
      }
      #expect(two.phase == .welcome)
      #expect(phone.keys.read("profile") == nil && phone.keys.read("unfinished") == nil)
    }
    let restored = try await two.startLocal(from: picked, recoveryKey: key).get()
    #expect(two.phase == .open)
    #expect(restored.restored > 0 && restored.skipped == 0 && restored.filesFailed == 0)
    #expect(try await titles(two, count: 2) == ["Renew the passport", "Water the plants"])
    #expect(try await opened(two) == words)
    #expect(await two.recoveryKnown() == true)
    two.drop(picked)
    #expect(!FileManager.default.fileExists(atPath: two.restoring.path))
    one.drop(made)
    #expect(!FileManager.default.fileExists(atPath: made.url.path))
    // It opens again, with one Inbox.
    two.close()
    let again = await phone.session()
    #expect(again.phase == .open)
    #expect(try await titles(again, count: 2) == ["Renew the passport", "Water the plants"])
    #expect(try await opened(again) == words)
    again.close()
    one.close()
  }

  // @feature:backup.restore
  @Test func aBackupMergedInBringsBackWhatsGone() async throws {
    let (s, key) = try await written(Device())
    let made = try await s.makeBackup(withFiles: false).get()
    let picked = try await s.pick(backup: made.url).get()
    let same = try await s.restore(picked, recoveryKey: key).get()
    #expect(same.restored == 0 && same.unchanged > 0)
    await s.add("Newer than the backup", from: .other)
    _ = try await titles(s, count: 3)
    _ = try await s.restore(picked, recoveryKey: key).get()
    #expect(try await titles(s, count: 3).count == 3)
    #expect(await s.restore(picked, recoveryKey: "nonsense") != .success(same))
    // Another profile's keys: said, and nothing changes.
    let other = await Device().session()
    await other.startLocal()
    let there = try await other.pick(backup: made.url).get()
    #expect(await other.restore(there, recoveryKey: key) == .failure(AccountError("other_keys")))
    #expect(other.phase == .open)
    other.close()
    s.close()
  }

  /// Everything a profile has, as its pages show it.
  private struct Held: Equatable {
    /// The Inbox's open tasks.
    var open: [String] = []
    var done: [String] = []
    var trash: [String] = []
    /// Its lists, each with its tasks.
    var lists: [String] = []
  }

  private func held(_ s: Session) async throws -> Held {
    // Read again until two looks in a row agree: a page follows a write a moment later.
    var last: Held?
    for _ in 0..<40 {
      var now = Held()
      now.open = try await titles(s, count: 0)
      now.done = try await screen(s, .completed(wontdo: false, folded: [], limit: nil), as: Completed.self) {
        _ in true
      }.days.flatMap(\.rows).map(\.title).sorted()
      now.trash = (try await screen(s, .trash, as: Bin.self) { _ in true }.tasks ?? []).map(\.title).sorted()
      let browse = try await screen(s, .browse, as: Browse.self) { $0.inbox != nil }
      for list in browse.areas.flatMap(\.lists) {
        let rows = try await screen(s, .list(list.id), as: ListScreen.self) { _ in true }
          .parts.flatMap(\.rows).map(\.task.title).sorted()
        now.lists.append("\(list.name): \(rows.joined(separator: ", "))")
      }
      now.lists.sort()
      if now == last { return now }
      last = now
      try await Task.sleep(for: .milliseconds(250))
    }
    Issue.record("the pages never settled")
    return try #require(last)
  }

  /// A local profile backed up and then used: tasks renamed, done, thrown away, deleted for good and
  /// added, one list deleted for good.
  private func usedSince(_ device: Device) async throws -> (Session, backup: URL, key: String) {
    let (s, key) = try await written(device)
    let list = try await inbox(s)
    var ids: [String: String] = [:]
    for title in ["Call the dentist", "Pay the rent", "Old idea", "Deleted for good"] {
      ids[title] = await s.add(title, from: .list(list))
    }
    let trip = try #require(await s.createList("Trip"))
    await s.add("Book the train", from: .list(trip))
    let home = try #require(await s.createList("Home"))
    await s.add("Fix the lamp", from: .list(home))
    _ = try await titles(s, count: 6)
    let made = try await s.makeBackup(withFiles: true).get()
    // Saved where the user keeps it: the app's own copy goes at its next start.
    let saved = FileManager.default.temporaryDirectory
      .appendingPathComponent(UUID().uuidString + ".zip")
    try FileManager.default.moveItem(at: made.url, to: saved)
    s.drop(made)

    let rows = try await screen(s, .list(list), as: ListScreen.self) { _ in true }
      .parts.flatMap(\.rows).map(\.task)
    s.retitle(try #require(rows.first { $0.title == "Call the dentist" }), "Call the dentist on Monday")
    s.complete([try #require(ids["Pay the rent"])])
    s.trash([try #require(ids["Old idea"]), try #require(ids["Deleted for good"])])
    s.trashList(trip)
    _ = try await screen(s, .trash, as: Bin.self) { $0.lists.count == 1 && $0.tasks?.count == 2 }
    s.purge(task: try #require(ids["Deleted for good"]))
    s.purge(list: trip)
    s.forget(try #require(s.undoable))
    _ = try await screen(s, .trash, as: Bin.self) { $0.lists.isEmpty && $0.tasks?.count == 1 }
    await s.add("Newer than the backup", from: .list(list))
    return (s, saved, key)
  }

  /// What's there once the backup is back in: what changed since stays, what's gone is back.
  private let whole = Held(
    open: [
      "Call the dentist on Monday", "Deleted for good", "Newer than the backup", "Renew the passport",
      "Water the plants",
    ], done: ["Pay the rent"], trash: ["Old idea"], lists: ["Home: Fix the lamp", "Trip: Book the train"])

  // @feature:backup.restore
  @Test func aBackupGoesIntoTasksChangedSinceAndLosesNone() async throws {
    let device = Device()
    let (s, backup, key) = try await usedSince(device)
    #expect(
      try await held(s)
        == Held(
          open: [
            "Call the dentist on Monday", "Newer than the backup", "Renew the passport",
            "Water the plants",
          ], done: ["Pay the rent"], trash: ["Old idea"], lists: ["Home: Fix the lamp"]))
    let picked = try await s.pick(backup: backup).get()
    let first = try await s.restore(picked, recoveryKey: key).get()
    #expect(first.restored > 0 && first.filesFailed == 0)
    #expect(try await held(s) == whole)
    // The same one again: nothing twice.
    let again = try await s.restore(picked, recoveryKey: key).get()
    #expect(again.restored == 0 && again.filesFailed == 0)
    #expect(try await held(s) == whole)
    #expect(try await opened(s) == words)
    s.close()
    // Nor after a start.
    let later = await device.session()
    #expect(try await held(later) == whole)
    #expect(try await opened(later) == words)
    later.close()
  }

  /// The app closes in the middle of a restore: what was there is all there, and the same backup
  /// put in again finishes it. (Where a wait cuts it off is up to the machine; the core's own test,
  /// ensydo-sync-e2e's backup.rs, stops it after each of its writes.)
  // @feature:backup.restore
  @Test(arguments: [0, 2, 5, 10, 20, 40, 80])
  func aRestoreCutOffIsFinishedByTheNext(after ms: Int) async throws {
    let device = Device()
    let (s, backup, key) = try await usedSince(device)
    let before = try await held(s)
    let picked = try await s.pick(backup: backup).get()
    let running = Task { await s.restore(picked, recoveryKey: key) }
    try await Task.sleep(for: .milliseconds(ms))
    s.close()
    _ = await running.value

    let next = await device.session()
    try #require(next.phase == .open)
    let cut = try await held(next)
    #expect(Set(cut.open).isSuperset(of: before.open) && cut.open.count == Set(cut.open).count)
    #expect(cut.done == before.done && cut.trash == before.trash)
    #expect(cut.lists.contains("Home: Fix the lamp") && cut.lists.count <= 2)
    let there = try await next.pick(backup: backup).get()
    let end = try await next.restore(there, recoveryKey: key).get()
    #expect(end.filesFailed == 0)
    #expect(try await held(next) == whole)
    #expect(try await opened(next) == words)
    next.close()
  }

  // @feature:backup.restore
  // @feature:backup.move-server
  @Test(.enabled(if: server != nil), .aFew) func anAccountsBackupComesBackWithoutItsServer() async throws {
    let server = try #require(server)
    let s = await Device().session()
    let email = "\(UUID().uuidString.lowercased())@example.com"
    #expect(await s.signUp(server: server, email: email, password: "correct horse battery") == .signedIn)
    let key = try #require(s.newRecoveryKey)
    s.visible(true)
    let list = try await inbox(s)
    await s.add("Renew the passport", from: .list(list))
    let shown = try await screen(s, .list(list), as: ListScreen.self) {
      !$0.parts.flatMap(\.rows).isEmpty
    }
    let row = try #require(shown.parts.flatMap(\.rows).first)
    #expect(await s.sync())
    let file = try #require(await s.files.take(words, name: "form.txt", type: "text/plain"))
    s.files.attach([file], to: row.id)
    _ = try await screen(s, .task(row.id), as: TaskCard.self) { !$0.attachments.isEmpty }
    #expect(await s.recoveryKnown() == true)
    let made = try await s.makeBackup(withFiles: true).get()
    #expect(made.missing == 0)
    // Into the account it's from: all of it is there, also on the server.
    let picked = try await s.pick(backup: made.url).get()
    let same = try await s.restore(picked, recoveryKey: key).get()
    #expect(same.inDrafts == 0 && same.filesFailed == 0)

    let two = await Device().session()
    let there = try await two.pick(backup: made.url).get()
    let restored = try await two.startLocal(from: there, recoveryKey: key).get()
    #expect(restored.filesFailed == 0)
    #expect(two.server == nil)
    #expect(try await titles(two, count: 1) == ["Renew the passport"])
    #expect(try await opened(two) == words)

    // And on into an account on whichever server: the same steps move it to another one.
    let elsewhere = "\(UUID().uuidString.lowercased())@example.com"
    #expect(await two.startSyncing() == nil)
    #expect(await two.signUp(server: server, email: elsewhere, password: "correct horse battery") == .signedIn)
    for _ in 0..<1000 where two.localWaiting != nil { try await Task.sleep(for: .milliseconds(10)) }
    #expect(two.phase == .open && two.localWaiting == nil)
    let three = await Device().session()
    #expect(await three.signIn(server: server, email: elsewhere, password: "correct horse battery") == .signedIn)
    #expect(try await titles(three, count: 1) == ["Renew the passport"])
    #expect(try await opened(three) == words)
    three.close()
    two.close()
    s.close()
  }

  // @feature:backup.export-json
  @Test func everythingIsExportedAsJSON() async throws {
    let (s, _) = try await written(Device())
    let export = try #require(await s.exportAll())
    #expect(export.url.lastPathComponent.hasPrefix("ensydo-"))
    #expect(export.url.pathExtension == "json")
    let text = try String(contentsOf: export.url, encoding: .utf8)
    #expect(text.contains("Renew the passport") && (try? JSON(text: text)) != nil)
    s.drop(export)
    #expect(!FileManager.default.fileExists(atPath: export.url.path))
    s.close()
  }

  // @feature:lists.export
  @Test func aListIsExportedAsJSONAndCSV() async throws {
    let s = await Device().session()
    await s.startLocal()
    let garden = try #require(await s.createList("Garden"))
    await s.add("Prune the roses", from: .list(garden))
    await s.add("Call the plumber", from: .anytime)
    for kind in ["json", "csv"] {
      let export = try #require(await s.exportList(garden, as: kind))
      #expect(export.url.lastPathComponent.hasPrefix("Garden-"))
      #expect(export.url.pathExtension == kind)
      let text = try String(contentsOf: export.url, encoding: .utf8)
      #expect(text.contains("Prune the roses") && !text.contains("Call the plumber"))
      s.drop(export)
      #expect(!FileManager.default.fileExists(atPath: export.url.path))
    }
    #expect(await s.exportList("gone", as: "csv") == nil)
    s.close()
  }

  // MARK: The zip

  private static let space = "0192a7b0-0000-7000-8000-000000000001"
  private static let id = "0192a7b0-0000-7000-8000-000000000002"

  /// A zip of two entries and a file, in a new folder.
  private func zipped() throws -> (URL, records: Data) {
    let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    func file(_ name: String, _ data: Data) throws -> URL {
      let url = folder.appendingPathComponent(name)
      try data.write(to: url)
      return url
    }
    let zip = folder.appendingPathComponent("backup.zip")
    // More than one piece, and none that repeats.
    let records = Data((0..<700_000).map { UInt8(truncatingIfNeeded: $0 &* 2_654_435_761 >> 13) })
    let attached = BackupZip.Attached(space: Self.space, id: Self.id, item: Self.space)
    let missing = try BackupZip.write(
      zip, manifest: file("m", Data("{}".utf8)), records: file("r", records),
      files: [
        (attached, folder.appendingPathComponent("gone")), (attached, file("a", Data("sealed".utf8))),
      ], at: Date(timeIntervalSince1970: 1_800_000_000), zone: .gmt)
    #expect(missing == 1)
    return (zip, records)
  }

  @Test func theZipIsReadBackWhole() throws {
    let (zip, records) = try zipped()
    let entries = try BackupZip.entries(of: zip)
    #expect(entries.map(\.name) == [
      "backup.json", "records.msgpack", "files/\(Self.space)/\(Self.id)/\(Self.space)",
    ])
    let out = zip.deletingLastPathComponent().appendingPathComponent("out")
    try BackupZip.extract(entries[1], of: zip, to: out)
    #expect(try Data(contentsOf: out) == records)
    try BackupZip.extract(entries[2], of: zip, to: out)
    #expect(try Data(contentsOf: out) == Data("sealed".utf8))
    // The format's own check value.
    var crc = CRC()
    crc.add(Data("123456789".utf8))
    #expect(crc.value == 0xcbf4_3926)
  }

  /// Another program reads it: that's where the other apps' readers and this one agree.
  @Test(.enabled(if: FileManager.default.isExecutableFile(atPath: "/usr/bin/unzip")))
  func unzipTakesIt() throws {
    let (zip, _) = try zipped()
    let unzip = Process()
    unzip.executableURL = URL(fileURLWithPath: "/usr/bin/unzip")
    unzip.arguments = ["-tqq", zip.path]
    try unzip.run()
    unzip.waitUntilExit()
    #expect(unzip.terminationStatus == 0)
  }

  @Test func aDamagedZipIsNoBackup() throws {
    let (zip, _) = try zipped()
    let whole = try Data(contentsOf: zip)
    func entries(_ change: (inout Data) -> Void) throws -> [BackupZip.Entry] {
      var data = whole
      change(&data)
      try data.write(to: zip)
      return try BackupZip.entries(of: zip)
    }
    #expect(throws: BackupZip.NotABackup.self) { try entries { $0.removeLast() } }
    #expect(throws: BackupZip.NotABackup.self) { try entries { $0.append(0) } }
    #expect(throws: BackupZip.NotABackup.self) { try entries { $0 = $0.prefix(20) } }
    #expect(throws: BackupZip.NotABackup.self) { try entries { $0 = Data(count: 1000) } }
    // The directory calls the first entry compressed; then the second another name.
    let directory = try #require(whole.range(of: Data([0x50, 0x4b, 1, 2]))).lowerBound
    #expect(throws: BackupZip.NotABackup.self) { try entries { $0[directory + 10] = 8 } }
    #expect(throws: BackupZip.NotABackup.self) { try entries { $0[directory + 46] = 0x78 } }
    // One byte of the records changed: found when they're taken out, and nothing of it stays.
    let damaged = try entries { $0[5000] ^= 1 }
    let out = zip.deletingLastPathComponent().appendingPathComponent("out")
    #expect(throws: BackupZip.NotABackup.self) {
      try BackupZip.extract(damaged[1], of: zip, to: out)
    }
    #expect(!FileManager.default.fileExists(atPath: out.path))
  }

  @Test func onlyAnAttachmentsNameIsOne() {
    let good = "files/\(Self.space)/\(Self.id)/\(Self.space)"
    #expect(BackupZip.Attached(name: good)?.name == good)
    for bad in [
      "files/../\(Self.id)/\(Self.space)", good + "/x", "/" + good, good.uppercased(), "backup.json",
      "files/\(Self.space)/\(Self.id)/", "files//\(Self.id)/\(Self.space)",
    ] { #expect(BackupZip.Attached(name: bad) == nil) }
  }

  @Test func aBackupIsNamedByTheClock() {
    #expect(
      Session.backupName(Date(timeIntervalSince1970: 1_800_000_000), zone: .gmt)
        == "ensydo-backup-2027-01-15-0800.zip")
  }

  @Test func whatIsNoBackupIsSaid() async throws {
    let device = Device()
    let s = await device.session()
    let file = device.folder.appendingPathComponent("holiday.jpg")
    try FileManager.default.createDirectory(at: device.folder, withIntermediateDirectories: true)
    try Data(count: 5000).write(to: file)
    #expect(await s.pick(backup: file) == .failure(AccountError("not_a_backup")))
    #expect(await s.pick(backup: device.folder.appendingPathComponent("gone"))
      == .failure(AccountError("file_io")))
    #expect(!FileManager.default.fileExists(atPath: s.restoring.path))
    #expect(s.phase == .welcome)
  }
}
