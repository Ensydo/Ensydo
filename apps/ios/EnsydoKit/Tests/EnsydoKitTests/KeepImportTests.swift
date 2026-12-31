import Foundation
import Testing

@testable import EnsydoCore
@testable import EnsydoKit

/// Google Keep's notes out of a Takeout, over the real core, and their pictures on their way up. The
/// notes are made up here, in the format Takeout writes.
// @feature:import.google-keep
@MainActor
struct KeepImportTests {
  private let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
  private let words = KeepWords(list: "Google Keep", archive: "Google Keep archive", picture: "Picture")

  private func session() async -> Session {
    let s = Session(keys: MemoryKeys(), folder: folder.appendingPathComponent("app"))
    await s.start()
    await s.startLocal()
    return s
  }

  private func file(_ name: String, _ data: Data) throws -> URL {
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    let url = folder.appendingPathComponent(name)
    try data.write(to: url)
    return url
  }

  private func wait(_ what: String, _ there: () -> Bool) async throws {
    for _ in 0..<1000 {
      if there() { return }
      try await Task.sleep(for: .milliseconds(10))
    }
    Issue.record("never: \(what)")
  }

  private func lists(_ s: Session) -> [String] {
    (s.browse.shown.model?.areas ?? []).flatMap(\.lists).map(\.name).sorted()
  }

  private static func note(_ title: String, _ at: Int, _ more: String = "") -> String {
    """
    {"color":"DEFAULT","isTrashed":false,"isPinned":false,"isArchived":false,"title":"\(title)",
    "createdTimestampUsec":\(at),"userEditedTimestampUsec":\(at)\(more.isEmpty ? "" : ",")\(more)}
    """
  }

  private static let takeout: [(String, Data)] = [
    ("Takeout/archive_browser.html", Data("<html>".utf8)),
    ("Takeout/Notizen/Door.json", Data(note("Door", 1_600_000_000_000_001, #""textContent":"code 12","labels":[{"name":"Home"}]"#).utf8)),
    ("Takeout/Notizen/Shop.json", Data(
      note("Shop", 1_600_000_000_000_002, #""listContent":[{"text":"Milk","isChecked":true},{"text":"Bread","isChecked":false}]"#).utf8)),
    ("Takeout/Notizen/Fence.json", Data(
      note("Fence", 1_600_000_000_000_003, #""textContent":"red","attachments":[{"filePath":"fence.png","mimetype":"image/png"}]"#).utf8)),
    ("Takeout/Notizen/Gone.json", Data(
      note("Gone", 1_600_000_000_000_004, #""textContent":"x""#)
        .replacingOccurrences(of: #""isTrashed":false"#, with: #""isTrashed":true"#).utf8)),
    ("Takeout/Notizen/fence.png", Data([1, 2, 3])),
  ]

  @Test func aTakeoutsNotesComeInOnce() async throws {
    let s = await session()
    let i = s.importer
    let zip = try file("takeout.zip", Self.zip(Self.takeout))
    await i.openKeep([zip], words)
    let found = try #require(i.keep.found)
    #expect(found.notes == 2 && found.checklists == 1 && found.labels == 1)
    #expect(i.keep.not == [] && !i.keep.reading)
    #expect(found.left.map(\.why) == ["trashed"])
    #expect(found.left.first { $0.why == "trashed" }?.names == ["Gone"])

    await i.importKeep()
    let ended = try #require(i.ended)
    #expect(ended.source == .keep && ended.error == nil)
    #expect((ended.tasks, ended.already, ended.coming, ended.filesFailed) == (3, 0, 1, 0))
    let list = try #require(ended.list)
    #expect(i.running == nil && i.keep.sent && i.keep.found == found)
    #expect(s.problem == nil)
    try await wait("the list") { lists(s).contains("Google Keep") }
    let places = (s.browse.shown.model?.areas ?? []).flatMap(\.lists)
    #expect(places.first { $0.id == list }?.name == "Google Keep")
    // Without a server the picture stays on this phone.
    try await wait("the picture") { !s.files.busy }
    #expect(s.files.uploads.map(\.problem) == [])

    // The second time nothing is added, and nothing is asked twice of one Takeout.
    await i.importKeep()
    #expect(i.ended == ended)
    await i.openKeep([zip], words)
    #expect(i.ended == nil && !i.keep.sent)
    await i.importKeep()
    #expect((i.ended?.tasks, i.ended?.already, i.ended?.coming) == (0, 3, 0))
    #expect(i.ended?.list == list)
    #expect(lists(s).filter { $0 == "Google Keep" }.count == 1)

    // The page went: the Takeout is closed.
    await i.openKeep([zip], words)
    i.closeKeep()
    #expect(i.keep == .init())
    await i.importKeep()
    #expect(i.ended == nil)
    s.close()
  }

  @Test func oneThatWasCutOffIsSaidUntilOneGoesThrough() async throws {
    let s = await session()
    let i = s.importer
    let open = s.files.taken.appendingPathComponent("importing")
    i.lookForCutOff()
    #expect(!i.keepCutOff)
    // One began, and the app was ended.
    try Data().write(to: open)
    i.lookForCutOff()
    #expect(i.keepCutOff)
    let zip = try file("takeout.zip", Self.zip(Self.takeout))
    await i.openKeep([zip], words)
    await i.importKeep()
    #expect(i.ended?.tasks == 3 && !i.keepCutOff)
    i.lookForCutOff()
    #expect(!i.keepCutOff)
    s.close()
  }

  /// The core that brings them in answers as `end` says.
  private func stopped(_ end: Note) async throws -> (Importer, URL) {
    let open = folder.appendingPathComponent("taken/importing")
    let found = #"{"notes":3,"checklists":0,"archived":0,"labels":0,"pictures":0,"files":0,"left":[]}"#
    let i = Importer(
      now: { 0 }, read: { _, _ in Data(found.utf8) },
      start: { _, _ in
        #expect(FileManager.default.fileExists(atPath: open.path))
        return end
      }, bring: { all, _, _ in all.count }, keepOpen: { open }, imported: {})
    await i.openKeep([try file("takeout.zip", Self.zip(Self.takeout))], words)
    await i.importKeep()
    return (i, open)
  }

  @Test func oneThatStopsIsStillSaidLater() async throws {
    let (i, open) = try await stopped(.done(call: ["notes": 1], error: "disk full"))
    #expect(i.ended?.error == "disk full" && i.keepCutOff)
    #expect(FileManager.default.fileExists(atPath: open.path))
    let (_, gone) = try await stopped(.done(call: ["notes": 3], error: nil))
    #expect(!FileManager.default.fileExists(atPath: gone.path))
  }

  @Test func whatIsNoTakeoutIsSaid() async throws {
    let s = await session()
    let i = s.importer
    let zip = Self.zip(Self.takeout)
    let bad = [
      try file("short.zip", Data(zip.dropLast(30))), try file("empty.zip", Self.zip([])),
      try file("none.json", Data("{}".utf8)), try file("nothing.zip", Data()),
      folder.appendingPathComponent("gone.zip"), folder,
    ]
    await i.openKeep(bad, words)
    #expect(i.keep.found == nil && i.keep.not == bad.map(\.lastPathComponent))
    await i.importKeep()
    #expect(i.ended == nil && i.running == nil)

    // Next to a note taken out of its zip only the others are named.
    let door = try file("Door.json", Self.takeout[1].1)
    await i.openKeep([bad[0], door], words)
    #expect(i.keep.found?.count == 1 && i.keep.not == ["short.zip"])
  }

  @Test func onlySoMuchIsUnpacked() throws {
    let zip = try file("takeout.zip", Self.zip(Self.takeout))
    let all = KeepTakeout([zip])
    #expect(all.input(words)["files"]?.array?.count == 4)
    // Past the budget the rest are only named, never read.
    let one = UInt64(Self.takeout[1].1.count) * 2
    let few = KeepTakeout([zip], maxUnpacked: one)
    #expect(few.input(words)["files"]?.array?.count == 1)
    #expect(few.input(words)["entries"]?.array?.count == 5)

    let to = folder.appendingPathComponent("out")
    try all.write("Takeout/Notizen/fence.png", to: to)
    #expect(try Data(contentsOf: to) == Data([1, 2, 3]))
    #expect(throws: (any Error).self) { try all.write("../../etc/passwd", to: to) }
  }

  @Test func anEntryThatHoldsLessThanItSaysIsNotRead() throws {
    let zip = BigZip(try OpenFile(try file("a.zip", Self.zip([("a.txt", Data("abc".utf8))]))))
    let entry = try #require(try zip.files().first)
    #expect(zip.read(entry, max: 3) == Data("abc".utf8))
    #expect(zip.read(entry, max: 2) == nil)
    for size in [UInt64(2), 4] {
      var lying = entry
      lying.size = size
      #expect(zip.read(lying, max: 100) == nil)
    }
    #if !os(Linux)
      // Nothing but deflate's own bytes are unpacked.
      var packed = entry
      packed.deflated = true
      #expect(zip.read(packed, max: 100) == nil)
    #endif
  }

  // MARK: Their pictures

  private func attach(_ n: Int) -> KeepAttach {
    KeepAttach(
      item: "t\(n)", entry: "e\(n)", name: "P\(n).png", kind: "image/png",
      addedAt: "2020-09-13T12:26:4\(n).000Z")
  }

  nonisolated private static func write(_ entry: String, _ to: URL) throws {
    if entry == "e3" {
      // Half of it, then no more.
      try Data([1]).write(to: to)
      throw BigZip.Broken()
    }
    try Data(entry.utf8).write(to: to)
  }

  @Test func picturesGoUpOneAtATimeAndAgainAfterASync() async throws {
    let stand = FilesTests.Stand(folder)
    let files = try #require(stand.files)
    var kept: [Int] = []
    let write: @Sendable (String, URL) throws -> Void = { try KeepImportTests.write($0, $1) }
    #expect(await files.bring([1, 2, 3].map(attach), write) { kept.append($0) } == 1)
    #expect(kept == [1, 2, 3])
    // The one that couldn't be unpacked left nothing.
    #expect(try FileManager.default.contentsOfDirectory(atPath: files.taken.path).count == 4)
    try await wait("the first") { !stand.sent.isEmpty }
    #expect(stand.sent.count == 1 && files.uploads.map(\.item) == ["t1"] && files.behind == 1)
    #expect(stand.sent[0]["addedAt"] == "2020-09-13T12:26:41.000Z" && stand.sent[0]["once"] == true)

    // Brought again while they wait: not twice.
    #expect(await files.bring([1, 2].map(attach), write) { _ in } == 0)
    #expect(files.uploads.count + files.behind == 2)

    // No network: the others don't try either.
    stand.end("attach", ["outcome": "failed", "code": "unreachable"])
    try await wait("the stop") { !files.busy }
    #expect(files.uploads.map(\.problem) == ["unreachable", "interrupted"])
    #expect(stand.sent.count == 1)

    // The app was ended: they're there again, with their own time, and go after a sync.
    let again = FilesTests.Stand(folder)
    let left = try #require(again.files)
    await left.offerLeft()
    #expect(left.uploads.count == 2 && again.sent.isEmpty)
    left.goUpAgain()
    left.goUpAgain()
    for n in 1...2 {
      try await wait("number \(n)") { again.sent.count == n }
      let at = again.sent[n - 1]["addedAt"]?.string
      #expect(at?.hasSuffix(".000Z") == true && again.sent[n - 1]["once"] == true)
      again.end("attach", ["outcome": "attached"])
    }
    try await wait("the end") { left.uploads.isEmpty }
    try await wait("the files' end") {
      (try? FileManager.default.contentsOfDirectory(atPath: left.taken.path))?.isEmpty == true
    }
  }

  @Test func whatTheServerRefusesWaitsForATap() async throws {
    let stand = FilesTests.Stand(folder)
    let files = try #require(stand.files)
    _ = await files.bring([attach(1)], { try KeepImportTests.write($0, $1) }) { _ in }
    try await wait("it") { stand.sent.count == 1 }
    stand.end("attach", ["outcome": "failed", "code": "quota"])
    try await wait("its end") { !files.busy }
    files.goUpAgain()
    #expect(files.uploads.first?.problem == "quota")
    files.retry(try #require(files.uploads.first))
    try await wait("the tap's") { stand.sent.count == 2 }
    #expect(stand.sent[1]["once"] == true && stand.sent[1]["addedAt"] == stand.sent[0]["addedAt"])
    // Any other trouble is tried a few times.
    for n in 3...20 {
      stand.end("attach", ["outcome": "failed", "code": "unreachable"])
      try await wait("its end") { !files.busy }
      files.goUpAgain()
      if files.uploads.first?.problem != nil { break }
      try await wait("try \(n)") { stand.sent.count == n }
    }
    #expect(stand.sent.count == 5)
  }

  @Test func lockedWhileTheyreKeptItIsntBusyForever() async throws {
    let stand = FilesTests.Stand(folder)
    let files = try #require(stand.files)
    var busy: [Bool] = []
    files.onBusy = { busy.append($0) }
    _ = await files.bring([1, 2].map(attach), { try KeepImportTests.write($0, $1) }) { _ in files.forget() }
    #expect(busy.first == true && !files.busy && files.behind == 0 && stand.sent.isEmpty)
  }

  @Test func oneTheServerRefusesDoesntHoldUpTheOthers() async throws {
    let stand = FilesTests.Stand(folder)
    let files = try #require(stand.files)
    _ = await files.bring([1, 2].map(attach), { try KeepImportTests.write($0, $1) }) { _ in }
    try await wait("the first") { stand.sent.count == 1 }
    stand.end("attach", ["outcome": "failed", "code": "too_large"])
    try await wait("the second") { stand.sent.count == 2 }
    stand.end("attach", ["outcome": "attached"])
    try await wait("the end") { !files.busy }
    #expect(files.uploads.map(\.item) == ["t1"] && files.uploads.map(\.problem) == ["too_large"])
  }

  /// A zip of stored entries, as LooseZip's tests make one.
  private static func zip(_ files: [(String, Data)]) -> Data {
    func n(_ v: Int, _ count: Int) -> Data { Data((0..<count).map { UInt8(v >> (8 * $0) & 0xff) }) }
    var (out, directory) = (Data(), Data())
    for (name, body) in files {
      let name = Data(name.utf8)
      let sizes = n(0, 4) + n(body.count, 4) + n(body.count, 4) + n(name.count, 2) + n(0, 2)
      directory += n(0x0201_4b50, 4) + n(20, 2) + n(20, 2) + n(0, 8) + sizes
      directory += n(0, 10) + n(out.count, 4) + name
      out += n(0x0403_4b50, 4) + n(20, 2) + n(0, 8) + sizes + name + body
    }
    let end = n(0x0605_4b50, 4) + n(0, 4) + n(files.count, 2) + n(files.count, 2)
    return out + directory + end + n(directory.count, 4) + n(out.count, 4) + n(0, 2)
  }
}
