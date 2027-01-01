import EnsydoCore
import Foundation
import Testing

@testable import EnsydoKit

/// Takes what's uploaded and gives it back.
final class FileShelf: FileNet, @unchecked Sendable {
  private let lock = NSLock()
  private var files: [String: Data] = [:]
  private var refusal: (Int, Data)?
  func refuse(_ status: Int, _ body: String) { lock.withLock { refusal = (status, Data(body.utf8)) } }
  func accept() { lock.withLock { refusal = nil } }
  var held: [String: Data] { lock.withLock { files } }

  func upload(_ request: ServerRequest, from file: URL, sent: @escaping @Sendable (Double) -> Void)
    async throws -> (status: Int, body: Data)
  {
    let data = try Data(contentsOf: file)
    if let no = lock.withLock({ refusal }) { return no }
    sent(1)
    lock.withLock { files[request.path] = data }
    return (200, Data("{}".utf8))
  }

  func download(_ request: ServerRequest, to file: URL) async throws -> (status: Int, body: Data) {
    guard let data = lock.withLock({ files[request.path] }) else { return (404, Data("{}".utf8)) }
    try data.write(to: file)
    return (200, Data())
  }
}

struct TransferTests {
  let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
  let shelf = FileShelf()

  func transfers(sent: @escaping @Sendable (String, Double) -> Void = { _, _ in }) -> Transfers {
    Transfers(
      temporary: folder.appendingPathComponent("t"), taken: folder.appendingPathComponent("p"),
      kept: folder.appendingPathComponent("k"),
      local: folder.appendingPathComponent("l"), net: shelf, sent: sent)
  }

  func answer(_ m: Message) throws -> JSON { try JSON(text: m.json) }

  @Test func aFileIsWrittenPieceByPieceAndReadBack() async throws {
    let t = transfers()
    for (from, count) in [(0, 3), (3, 2)] {
      let done = await t.carryOut(
        ["op": "append", "file": "a.sealed", "bytes": ["$bytes": [.int(Int64(from)), .int(Int64(count))]]],
        Data("hello".utf8))
      #expect(try answer(done)["answer"] == "done")
    }
    let part = await t.carryOut(["op": "read", "file": "a.sealed", "offset": 1, "len": 3], Data())
    #expect(part.bytes == Data("ell".utf8))
    let end = await t.carryOut(["op": "read", "file": "a.sealed", "offset": 5, "len": 3], Data())
    #expect(end.bytes.isEmpty)
    #expect(try answer(end)["answer"] == "chunk")
    _ = await t.carryOut(["op": "discard", "file": "a.sealed"], Data())
    let gone = await t.carryOut(["op": "read", "file": "a.sealed", "offset": 0, "len": 3], Data())
    #expect(try answer(gone)["answer"] == "failed")
  }

  @Test func namesStayInTheirFolders() {
    let t = transfers()
    for name in ["", ".", "..", "../a", "a/b", "a\\b", "a\0b"] { #expect(t.url(name) == nil) }
    #expect(t.url("x.kept")?.deletingLastPathComponent().lastPathComponent == "k")
    #expect(t.url("x.local")?.deletingLastPathComponent().lastPathComponent == "l")
    #expect(t.url("x.taken")?.deletingLastPathComponent().lastPathComponent == "p")
    #expect(t.url("x.plain")?.deletingLastPathComponent().lastPathComponent == "t")
  }

  /// Behind the lock a file can't be opened, only gone on with: here it's out of its place instead.
  @Test func plaintextIsHeldOpenUntilItsLastPiece() async throws {
    let t = transfers()
    let file = try #require(t.url("a.plain"))
    let away = folder.appendingPathComponent("away")
    func append(_ word: String) async throws -> JSON? {
      try answer(
        await t.carryOut(
          ["op": "append", "file": "a.plain", "bytes": ["$bytes": [0, 2]]], Data(word.utf8)))["answer"]
    }
    #expect(try await append("he") == "done")
    try FileManager.default.moveItem(at: file, to: away)
    #expect(try await append("ll") == "done")
    #expect(!FileManager.default.fileExists(atPath: file.path))
    try FileManager.default.moveItem(at: away, to: file)

    func read(_ from: Int64) async -> Data {
      await t.carryOut(["op": "read", "file": "a.plain", "offset": .int(from), "len": 3], Data()).bytes
    }
    #expect(await read(0) == Data("hel".utf8))
    try FileManager.default.moveItem(at: file, to: away)
    // The last piece lets it go.
    #expect(await read(3) == Data("l".utf8))
    #expect(await read(0).isEmpty)
  }

  @Test func aTransferThatEndedHoldsNoFileOpen() async throws {
    let t = transfers()
    let file = try #require(t.url("a.plain"))
    let words: JSON = ["op": "append", "file": "a.plain", "bytes": ["$bytes": [0, 3]]]
    let piece: JSON = ["op": "read", "file": "a.plain", "offset": 0, "len": 3]
    _ = await t.carryOut(words, Data("abc".utf8))
    // As long as one piece: nothing says yet that it was the last.
    #expect(await t.carryOut(piece, Data()).bytes == Data("abc".utf8))
    t.letGo(["a.plain"])
    try FileManager.default.removeItem(at: file)
    #expect(try answer(await t.carryOut(piece, Data()))["answer"] == "failed")
    _ = await t.carryOut(words, Data("def".utf8))
    #expect(try Data(contentsOf: file) == Data("def".utf8))
  }

  @Test func bytesOutsideTheCallAreRefused() {
    let all = Data([1, 2, 3])
    #expect((["$bytes": [1, 2]] as JSON).bytes(in: all) == Data([2, 3]))
    for at: JSON in [[2, 2], [-1, 1], [0, -1], [4, 0], [1, .int(.max)]] {
      #expect((["$bytes": at] as JSON).bytes(in: all) == nil)
    }
  }

  @Test func anUploadWithoutItsFileIsThisDevicesFault() async throws {
    let no = await transfers().carryOut(
      ["op": "upload", "file": "a.sealed", "method": "PUT", "path": "/files/a", "headers": []], Data())
    #expect(try answer(no)["answer"] == "fileFailed")
    #expect(shelf.held.isEmpty)
  }

  @Test func whatIsKeptOrStoredLeavesTheTemporaries() async throws {
    let t = transfers()
    for (op, to) in [
      (["op": "keep", "file": "a.sealed", "id": "x"] as JSON, "x.kept"),
      (["op": "store", "file": "a.sealed", "to": "x.local"], "x.local"),
    ] {
      _ = await t.carryOut(
        ["op": "append", "file": "a.sealed", "bytes": ["$bytes": [0, 2]]], Data("hi".utf8))
      let done = await t.carryOut(op, Data())
      #expect(try answer(done)["answer"] == "done")
      #expect(try Data(contentsOf: #require(t.url(to))) == Data("hi".utf8))
      let before = try #require(t.url("a.sealed"))
      #expect(!FileManager.default.fileExists(atPath: before.path))
    }
  }

  @Test func aFilesNameIsMadeSafe() {
    #expect(Files.bare("../a/b.pdf") == ".._a_b.pdf")
    #expect(Files.bare("..") == "file")
    #expect(Files.bare("Rechnung März.pdf") == "Rechnung März.pdf")
    let long = Files.bare(String(repeating: "ü", count: 300) + ".pdf")
    #expect(long.utf8.count < 255)
    #expect(long.hasSuffix(".pdf"))
  }
}

/// The user's files at both ends of the flows, with a stand-in for the core.
@MainActor
struct FilesTests {
  let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)

  @MainActor final class Stand {
    var sent: [[String: JSON]] = []
    var files: Files!
    var last: String { sent.last?["transfer"]?.string ?? "" }

    init(_ folder: URL, _ painted: @escaping PicturePainter = FilesTests.paints) {
      files = Files(
        folder: folder.appendingPathComponent("open"), taken: folder.appendingPathComponent("taken"),
        clock: { Date(timeIntervalSince1970: 0) }
      ) { [unowned self] in
        sent.append($0)
        return true
      }
      files.paints = painted
    }

    /// The core's end of what was sent last with this event.
    func end(_ event: String, _ result: JSON) {
      guard let of = sent.last(where: { $0["event"]?.string == event }) else { return }
      files.ended(["call": .string(event), "transfer": of["transfer"] ?? .null], result)
    }

    func asked(_ event: String) async {
      while !sent.contains(where: { $0["event"]?.string == event }) { await Task.yield() }
    }
  }

  func left() -> [String] {
    (try? FileManager.default.contentsOfDirectory(
      atPath: folder.appendingPathComponent("taken").path)) ?? []
  }

  func gone() async {
    for _ in 0..<200 where !left().isEmpty { try? await Task.sleep(for: .milliseconds(10)) }
  }

  #if !os(Linux)
    /// Linux has no such mark; on the app itself inspect.sh looks at it.
    @Test func plaintextIsInNoBackupOfThePhone() async throws {
      let s = Stand(folder)
      _ = await s.files.take(Data([1]), name: "1", type: "")
      _ = await s.files.take(Data([1]), name: "1", type: "", for: .init(task: "t1", comment: false))
      for folder in [s.files.folder, s.files.taken] {
        #expect(try folder.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup == true)
      }
    }
  #endif

  @Test func aTransfersFilesAreLetGoWithItsEnd() async throws {
    let s = Stand(folder)
    var ended: [[String]] = []
    s.files.onEnded = { ended.append($0) }
    let one = try #require(await s.files.take(Data([1]), name: "1", type: ""))
    s.files.attach([one], to: "t1")
    let transfer = s.last
    s.end("attach", ["outcome": "failed", "code": "unreachable"])
    #expect(ended == [[transfer + ".plain", one.id]])
  }

  // @feature:attachments.camera-scan
  @Test func aPhotoTakenHereStaysUntilItIsAttached() async throws {
    let data = Data("a photo".utf8)
    let first = Stand(folder)
    let photo = try #require(
      await first.files.take(data, name: "Photo.jpg", type: "image/jpeg", for: .init(task: "t1", comment: false)))
    first.files.attach([photo], to: "t1")
    first.end("attach", ["outcome": "failed", "code": "unreachable"])

    // The app ended; what it had open is swept, the photo is offered again.
    Files.sweep(first.files.folder)
    let again = Stand(folder)
    await again.files.offerLeft()
    let upload = try #require(again.files.uploads.first)
    #expect((upload.item, upload.file, upload.problem) == ("t1", photo, "interrupted"))
    #expect(try Data(contentsOf: again.files.taken.appendingPathComponent(photo.id)) == data)

    again.files.retry(upload)
    #expect(again.sent.last?["source"]?.string == photo.id)
    again.end("attach", ["outcome": "attached"])
    #expect(again.files.uploads.isEmpty)
    await gone()
    #expect(left().isEmpty)
  }

  private static let original = try! JSONDecoder().decode(
    Attachment.self,
    from: Data(
      #"{"id":"a1","name":"Fence.webp","type":"image/webp","kind":"image","group":"media","label":"WEBP"}"#.utf8))

  /// A stand-in for the app's own: the picture's words, with how much is drawn on it.
  nonisolated static let paints: PicturePainter = { picture, doc, type, to in
    let was = try String(contentsOf: picture, encoding: .utf8)
    try Data("\(was)+\(doc.marks.count)".utf8).write(to: to)
  }

  nonisolated static func drawn(_ marks: Int) -> PictureDoc {
    var doc = PictureDoc(100, 80)
    doc.marks = (0..<marks).map { PictureMark(.pen, color: 0, size: 3, [Pt(Double($0), 1), Pt(9, 9)]) }
    return doc
  }

  /// The original, opened as its viewer has it.
  private func opened(_ s: Stand) throws -> URL {
    let at = s.files.folder.appendingPathComponent("look/Fence.webp")
    try FileManager.default.createDirectory(at: at.deletingLastPathComponent(), withIntermediateDirectories: true)
    try Data("fence".utf8).write(to: at)
    return at
  }

  /// The next run of the app, which found what this one left.
  private func next(_ painted: @escaping PicturePainter = paints) async -> Stand {
    Files.sweep(folder.appendingPathComponent("open"))
    let again = Stand(folder, painted)
    await again.files.offerLeft()
    await again.files.paintLeft { _, _ in Issue.record("nothing was a new task's") }
    return again
  }

  private func text(_ s: Stand, _ file: Picked) throws -> String {
    try String(contentsOf: s.files.place(file), encoding: .utf8)
  }

  private func endings() -> Set<String> { Set(left().map { ($0 as NSString).pathExtension }) }

  private func has(_ endings: Set<String>) async {
    for _ in 0..<200 where self.endings() != endings { try? await Task.sleep(for: .milliseconds(10)) }
    #expect(self.endings() == endings)
  }

  // @feature:attachments.edit-picture
  @Test func anEditedPictureTakesTheOriginalsPlace() async throws {
    let s = Stand(folder)
    let draft = s.files.draft(of: Self.original, on: "t1", from: try opened(s))
    draft.keep(Self.drawn(1))
    await has(["original", "edits"])
    await draft.save(Self.drawn(2)).value
    let edited = try #require(s.files.uploads.first?.file)
    #expect(try text(s, edited) == "fence+2")
    // What it's written as.
    #expect((edited.name, edited.type) == ("Fence.jpg", "image/jpeg"))
    // Its page went with it.
    await draft.left(Self.drawn(2)).value
    let sent = try #require(s.sent.last)
    #expect(sent["event"] == "replace")
    #expect((sent["item"], sent["id"], sent["source"]) == ("t1", "a1", .string(edited.id)))
    #expect((sent["name"], sent["kind"], sent["size"]) == ("Fence.jpg", "image/jpeg", 7))
    #expect(s.files.uploads.map(\.item) == ["t1"])
    s.end("replace", ["outcome": "replaced", "id": "a2"])
    #expect(s.files.uploads.isEmpty)
    await gone()
    #expect(left().isEmpty)

    s.files.putBack("a1", for: "a2", on: "t1")
    #expect(s.sent.last == ["event": "putBack", "item": "t1", "id": "a2", "old": "a1"])
  }

  // @feature:attachments.edit-picture
  @Test func anEditThatFailedIsTriedAgainAlsoAfterTheAppWasEnded() async throws {
    let first = Stand(folder)
    await first.files.draft(of: Self.original, on: "t1", from: try opened(first)).save(Self.drawn(1)).value
    let edited = try #require(first.files.uploads.first?.file)
    first.end("replace", ["outcome": "failed", "code": "unreachable"])
    first.files.retry(try #require(first.files.uploads.first))
    #expect((first.sent.last?["event"], first.sent.last?["id"]) == ("replace", "a1"))

    let again = Stand(folder)
    await again.files.offerLeft()
    let upload = try #require(again.files.uploads.first)
    #expect((upload.item, upload.file, upload.problem) == ("t1", edited, "interrupted"))
    again.files.retry(upload)
    #expect((again.sent.last?["event"], again.sent.last?["id"]) == ("replace", "a1"))
    // The original went on another device: the edited one stays, as a file of its own.
    again.end("replace", ["outcome": "failed", "code": "not_found"])
    again.files.retry(try #require(again.files.uploads.first))
    #expect((again.sent.last?["event"], again.sent.last?["id"]) == ("attach", nil))
  }

  // @feature:attachments.edit-picture
  @Test func editsStayWhenTheAppIsEndedInTheEditor() async throws {
    let first = Stand(folder)
    let draft = first.files.draft(of: Self.original, on: "t1", from: try opened(first))
    #expect(left().isEmpty)
    draft.keep(Self.drawn(1))
    draft.keep(Self.drawn(3))
    draft.keep(Self.drawn(2))
    // The last step is the one that's kept.
    func kept() -> PictureDoc? {
      left().first { $0.hasSuffix(".edits") }
        .flatMap { try? Data(contentsOf: first.files.taken.appendingPathComponent($0)) }
        .flatMap { try? JSONDecoder().decode(KeptEdits.Note.self, from: $0).doc }
    }
    for _ in 0..<500 where kept() != Self.drawn(2) { try await Task.sleep(for: .milliseconds(10)) }

    // Never saved: offered, and not put in the original's place by itself.
    let again = await next()
    let upload = try #require(again.files.uploads.first)
    #expect((upload.item, upload.problem, upload.replaces) == ("t1", "interrupted", "a1"))
    #expect(try text(again, upload.file) == "fence+2")
    #expect(again.sent.isEmpty)
    #expect(endings() == ["taken", "json"])
    again.files.retry(upload)
    #expect((again.sent.last?["event"], again.sent.last?["id"]) == ("replace", "a1"))
  }

  // @feature:attachments.edit-picture
  @Test func undoneAndDiscardedEditsArentKept() async throws {
    let s = Stand(folder)
    let one = s.files.draft(of: Self.original, on: "t1", from: try opened(s))
    one.keep(Self.drawn(1))
    one.keep(nil)
    await has(["original"])
    one.keep(Self.drawn(1))
    await has(["original", "edits"])
    one.drop()
    await has([])
    one.keep(Self.drawn(1))
    await one.save(Self.drawn(1)).value
    #expect(left().isEmpty)

    // Undone to nothing when the app ended.
    let two = s.files.draft(of: Self.original, on: "t1", from: try opened(s))
    two.keep(Self.drawn(1))
    // The original is there before its edits: an app that ended writes nothing after the next one looked.
    await has(["original", "edits"])
    two.keep(nil)
    await has(["original"])
    let again = await next()
    #expect(again.files.uploads.isEmpty)
    #expect(left().isEmpty)
  }

  // @feature:attachments.edit-picture
  @Test func editsWhosePageWentAreOffered() async throws {
    let s = Stand(folder)
    let draft = s.files.draft(of: Self.original, on: "t1", from: try opened(s))
    draft.keep(Self.drawn(1))
    await draft.left(Self.drawn(1)).value
    #expect(s.files.uploads.map(\.problem) == ["interrupted"])
    #expect(s.sent.isEmpty)
  }

  // @feature:attachments.edit-picture
  @Test func editsInALockedAppWaitForTheNextOne() async throws {
    let s = Stand(folder)
    let draft = s.files.draft(of: Self.original, on: "t1", from: try opened(s))
    draft.keep(Self.drawn(1))
    s.files.forget()
    await draft.left(Self.drawn(1)).value
    #expect(endings() == ["original", "edits"])
    #expect(await next().files.uploads.count == 1)
  }

  /// Signing out deletes the profile's files: a step that's still being written brings none back.
  // @feature:attachments.edit-picture
  @Test func lateEditsDontBringBackADeletedProfilesFiles() async throws {
    let s = Stand(folder)
    let draft = s.files.draft(of: Self.original, on: "t1", from: try opened(s))
    draft.keep(Self.drawn(1))
    await has(["original", "edits"])
    s.files.forget()
    try FileManager.default.removeItem(at: folder)
    draft.keep(Self.drawn(2))
    await draft.left(Self.drawn(2)).value
    #expect(!FileManager.default.fileExists(atPath: folder.path))
  }

  // @feature:attachments.edit-picture
  @Test func anEditThatCantBeWrittenIsTriedAtTheNextStart() async throws {
    let full: PicturePainter = { _, _, _, to in
      try Data([1]).write(to: to)
      throw CocoaError(.fileWriteOutOfSpace)
    }
    let s = Stand(folder, full)
    await s.files.draft(of: Self.original, on: "t1", from: try opened(s)).save(Self.drawn(1)).value
    #expect(s.files.problems == ["t1": "edit_failed"])
    #expect(s.files.uploads.isEmpty)
    #expect(endings() == ["original", "edits"])
    let again = await next()
    #expect(try text(again, try #require(again.files.uploads.first).file) == "fence+1")
    #expect(endings() == ["taken", "json"])
  }

  // @feature:attachments.edit-picture
  @Test func aPictureThatCantBeReadIsLetGo() async throws {
    let s = Stand(folder)
    s.files.draft(of: Self.original, on: "t1", from: try opened(s)).keep(Self.drawn(1))
    await has(["original", "edits"])
    let again = await next { _, _, _, _ in throw NotAPicture() }
    #expect(again.files.uploads.isEmpty)
    #expect(left().isEmpty)
  }

  /// No memory for it at one start: the next has it.
  // @feature:attachments.edit-picture
  @Test func editsThatCantBePaintedNowStay() async throws {
    let s = Stand(folder)
    s.files.draft(of: Self.original, on: "t1", from: try opened(s)).keep(Self.drawn(1))
    await has(["original", "edits"])
    for error in [CocoaError(.fileWriteUnknown), CocoaError(.fileReadCorruptFile)] {
      let short = await next { _, _, _, _ in throw error }
      #expect(short.files.uploads.isEmpty)
      #expect(short.files.problems == ["t1": "edit_failed"])
      #expect(endings() == ["original", "edits"])
    }
    let again = await next()
    #expect(try text(again, try #require(again.files.uploads.first).file) == "fence+1")
  }

  /// Painted twice, by a locked app and by the one opened after it: the finished picture keeps its note.
  // @feature:attachments.edit-picture
  @Test func aFinishedPictureKeepsItsNote() async throws {
    let s = Stand(folder)
    let from = try opened(s)
    let its = Files.Taken(
      name: "Fence.webp", type: "image/webp", purpose: .init(task: "t1", comment: false),
      replaces: Self.original.id)
    let note = KeptEdits.Note(its: its, doc: Self.drawn(1), saved: true)
    let one = KeptEdits(s.files.taken, "edited")
    try one.keep(note, of: from)
    _ = try one.paint(note, by: Self.paints)
    #expect(throws: (any Error).self) { try one.paint(note, of: from, by: Self.paints) }
    #expect(endings() == ["taken", "json"])
    #expect(await next().files.uploads.count == 1)
  }

  /// If painting one ends the app each time, it's no longer tried; the edits stay, and it's said once.
  // @feature:attachments.edit-picture
  @Test func aPictureThatKeepsEndingTheAppIsLeftOut() async throws {
    let s = Stand(folder)
    s.files.draft(of: Self.original, on: "t1", from: try opened(s)).keep(Self.drawn(1))
    await has(["original", "edits"])
    let edits = try #require(left().first { $0.hasSuffix(".edits") })
    let trying = s.files.taken.appendingPathComponent(
      (edits as NSString).deletingPathExtension + ".trying")
    try Data(count: KeptEdits.tries).write(to: trying)
    let painted: PicturePainter = { _, _, _, _ in Issue.record("painted once more") }
    for said in [["t1": "edit_failed"], [:]] {
      let again = await next(painted)
      #expect(again.files.uploads.isEmpty)
      #expect(again.files.problems == said)
      #expect(Set(endings()) == ["original", "edits", "trying"])
    }
    try Data(count: KeptEdits.tries - 1).write(to: trying)
    #expect(await next().files.uploads.count == 1)
    #expect(endings() == ["taken", "json"])
  }

  /// It ended between the two: the picture is there, its edits not gone yet.
  // @feature:attachments.edit-picture
  @Test func aPaintedPictureIsOfferedOnce() async throws {
    let s = Stand(folder)
    await s.files.draft(of: Self.original, on: "t1", from: try opened(s)).save(Self.drawn(1)).value
    let name = (try #require(s.files.uploads.first).file.id as NSString).deletingPathExtension
    for ending in ["edits", "original", "next"] {
      try Data("old".utf8).write(to: s.files.taken.appendingPathComponent("\(name).\(ending)"))
    }
    let again = await next()
    #expect(again.files.uploads.map(\.problem) == ["interrupted"])
    #expect(endings() == ["taken", "json"])
  }

  // @feature:attachments.edit-picture
  @Test func aMarkWithoutPointsIsNone() throws {
    #expect(throws: DecodingError.self) {
      try JSONDecoder().decode(
        PictureMark.self, from: Data(#"{"tool":"pen","color":0,"size":3,"points":[]}"#.utf8))
    }
    let doc = Self.drawn(2)
    #expect(try JSONDecoder().decode(PictureDoc.self, from: JSONEncoder().encode(doc)) == doc)
  }

  /// The system may end the app halfway through an upload (NiD9toj7).
  // @feature:attachments.add
  @Test func aPickedFileIsOfferedAgainAfterTheAppWasEnded() async throws {
    let data = Data("a form".utf8)
    let picked = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".txt")
    try data.write(to: picked)
    let first = Stand(folder)
    let form = try #require(
      await first.files.take(picked, name: "form.txt", for: .init(task: "t1", comment: false)))
    let page = try #require(
      await first.files.take(picked, name: "page.txt", for: .init(task: "t2", comment: true)))
    first.files.attach([form], to: "t1")
    first.files.add([page], toCommentOn: "t2")
    // Gone from where it was picked, too.
    try FileManager.default.removeItem(at: picked)

    // Ended with the upload under way.
    Files.sweep(first.files.folder)
    let again = Stand(folder)
    await again.files.offerLeft()
    #expect(again.files.uploads.count == 1)
    let upload = try #require(again.files.uploads.first)
    #expect((upload.item, upload.file, upload.problem) == ("t1", form, "interrupted"))
    #expect(try Data(contentsOf: again.files.taken.appendingPathComponent(form.id)) == data)
    #expect(again.files.comments["t2"]?.files == [page])

    again.files.retry(upload)
    again.end("attach", ["outcome": "attached"])
    again.files.remove(page, fromCommentOn: "t2")
    await gone()
    #expect(left().isEmpty)
  }

  // @feature:tasks.add-card-picks
  @Test func aNewTasksFileIsFoundOnItOnceItIsAdded() async throws {
    let first = Stand(folder)
    let photo = try #require(
      await first.files.take(Data([1]), name: "Photo.jpg", type: "image/jpeg", for: .newTask))
    let before = Stand(folder)
    #expect(await before.files.offerLeft() == [photo])
    #expect(before.files.uploads.isEmpty)
    await first.files.assign([photo], to: "t9")
    first.files.attach([photo], to: "t9")
    // Ended with the upload under way.
    let again = Stand(folder)
    #expect(await again.files.offerLeft().isEmpty)
    #expect(again.files.uploads.map(\.item) == ["t9"])
    #expect(again.files.uploads.map(\.file) == [photo])
  }

  @Test func aPhotoForACommentWaitsInItAgain() async throws {
    let first = Stand(folder)
    let photo = try #require(
      await first.files.take(Data([1]), name: "Photo.jpg", type: "image/jpeg", for: .init(task: "t1", comment: true)))
    first.files.add([photo], toCommentOn: "t1")
    let again = Stand(folder)
    await again.files.offerLeft()
    #expect(again.files.uploads.isEmpty)
    #expect(again.files.comments["t1"]?.files == [photo])
    again.files.remove(photo, fromCommentOn: "t1")
    await gone()
    #expect(left().isEmpty)
  }

  @Test func aNoteWithoutItsPhotoIsCleared() async throws {
    let s = Stand(folder)
    let photo = try #require(
      await s.files.take(Data([1]), name: "Photo.jpg", type: "image/jpeg", for: .init(task: "t1", comment: false)))
    try FileManager.default.removeItem(at: s.files.taken.appendingPathComponent(photo.id))
    await s.files.offerLeft()
    #expect(s.files.uploads.isEmpty)
    #expect(left().isEmpty)
  }

  // @feature:comments.add
  @Test(.timeLimit(.minutes(1))) func aFilePickedWhileACommentIsSentWaitsForTheNext() async throws {
    let s = Stand(folder)
    var busy: [Bool] = []
    s.files.onBusy = { busy.append($0) }
    let one = try #require(await s.files.take(Data([1]), name: "1", type: ""))
    let two = try #require(await s.files.take(Data([2]), name: "2", type: ""))
    s.files.add([one], toCommentOn: "t1")
    let sending = Task { await s.files.comment(on: "t1", "Hi") }
    await s.asked("comment")
    s.files.add([two], toCommentOn: "t1")
    s.end("comment", ["outcome": "commented"])
    #expect(await sending.value)
    #expect(s.files.comments["t1"] == CommentFiles(files: [two]))
    #expect(busy == [true, false])
  }

  /// A task moved to another list has a new id there.
  // @feature:tasks.move
  @Test(.timeLimit(.minutes(1))) func whatWasPickedUnderATasksEarlierIdsIsItsOwn() async throws {
    let s = Stand(folder)
    func file(_ n: UInt8) async throws -> Picked {
      try #require(await s.files.take(Data([n]), name: "\(n)", type: ""))
    }
    let (one, two, three, other) = (try await file(1), try await file(2), try await file(3), try await file(4))
    s.files.add([one], toCommentOn: "first")
    s.files.add([two], toCommentOn: "second")
    s.files.add([three], toCommentOn: "now")
    s.files.add([other], toCommentOn: "other")
    let former = ["second", "first"]
    #expect(s.files.left(by: former, to: "now"))
    s.files.follow("now", from: former)
    #expect(s.files.comments["now"]?.files == [one, two, three])
    #expect(Set(s.files.comments.keys) == ["now", "other"])
    #expect(!s.files.left(by: former, to: "now"))

    // Picked with the picker opened before the move, while the comment is on its way: it's next.
    let sending = Task { await s.files.comment(on: "now", "Hi") }
    await s.asked("comment")
    let late = try await file(5)
    s.files.add([late], toCommentOn: "second")
    #expect(!s.files.left(by: former, to: "now"))
    s.files.follow("now", from: former)
    #expect(s.files.comments["now"]?.files == [one, two, three])
    s.end("comment", ["outcome": "commented"])
    #expect(await sending.value)
    #expect(s.files.left(by: former, to: "now"))
    s.files.follow("now", from: former)
    #expect(s.files.comments["now"] == CommentFiles(files: [late]))

    // A comment sent under the earlier id stays there until it ended; one that failed says so here.
    s.files.add([one], toCommentOn: "second")
    let failing = Task { await s.files.comment(on: "second", "Ho") }
    while s.sent.last?["taskId"]?.string != "second" { await Task.yield() }
    #expect(!s.files.left(by: former, to: "now"))
    s.end("comment", ["outcome": "failed", "code": "unreachable"])
    #expect(await failing.value == false)
    s.files.follow("now", from: former)
    #expect(s.files.comments["now"] == CommentFiles(files: [one, late], problem: "unreachable"))
  }

  // @feature:tasks.move
  @Test(.timeLimit(.minutes(1))) func aCommentOnItsWayGoesAlongAndEndsThere() async throws {
    let s = Stand(folder)
    let photo = try #require(await s.files.take(Data([1]), name: "Can", type: ""))
    s.files.add([photo], toCommentOn: "first")
    let failing = Task { await s.files.comment(on: "first", "Hi") }
    await s.asked("comment")
    s.files.follow("now", from: ["first"])
    #expect(s.files.comments.keys.sorted() == ["now"])
    #expect(s.files.comments["now"]?.sending == true)
    s.files.cancelComment(on: "now")
    #expect(s.sent.last?["event"] == "cancel")
    s.end("comment", ["outcome": "failed", "code": "unreachable"])
    #expect(await failing.value == false)
    #expect(s.files.comments == ["now": CommentFiles(files: [photo], problem: "unreachable")])
    // Nothing is taken from a task that isn't it.
    s.files.follow("elsewhere", from: [])
    #expect(s.files.comments.keys.sorted() == ["now"])
  }

  /// The app ended after the move: the note beside a file names the id it was picked under.
  // @feature:tasks.move
  @Test func whatAnEarlierRunLeftIsFoundOnAMovedTask() async throws {
    let before = Stand(folder)
    let photo = try #require(
      await before.files.take(Data([1]), name: "Can", type: "", for: .init(task: "first", comment: true)))
    let form = try #require(
      await before.files.take(Data([2]), name: "Form", type: "", for: .init(task: "first", comment: false)))
    let s = Stand(folder)
    await s.files.offerLeft()
    s.files.follow("now", from: ["first"])
    #expect(s.files.comments == ["now": CommentFiles(files: [photo])])
    #expect(s.files.uploads.map(\.item) == ["now"])
    #expect(s.files.uploads.map(\.file) == [form])
  }

  // @feature:tasks.move
  @Test func anUploadThatFailedIsOfferedOnTheTaskWhereItIsNow() async throws {
    let s = Stand(folder)
    let form = try #require(await s.files.take(Data([1]), name: "form", type: ""))
    s.files.attach([form], to: "first")
    s.files.unreadable(for: "first")
    // On its way it shows on the card too, and ends as it began.
    s.files.follow("now", from: ["first"])
    #expect(s.files.uploads.map(\.item) == ["now"])
    #expect(s.files.problems == ["now": "file_io"])
    s.end("attach", ["outcome": "failed", "code": "unreachable"])
    let upload = try #require(s.files.uploads.first)
    #expect(upload.problem == "unreachable")
    s.files.retry(upload)
    #expect(s.sent.last?["item"]?.string == "now")
  }

  // @feature:attachments.viewer
  @Test(.timeLimit(.minutes(1))) func aFileOpenedForNobodyLeavesNothingReadable() async throws {
    let s = Stand(folder)
    let file = try JSONDecoder().decode(
      Attachment.self,
      from: Data(
        #"{"id":"f1","name":"a.txt","type":"text/plain","size":1,"kind":"text","group":"row","label":"TXT","sizeWord":null}"#
          .utf8))
    let opening = Task { await s.files.open(file, of: "t1") }
    await s.asked("open")
    try FileManager.default.createDirectory(at: s.files.folder, withIntermediateDirectories: true)
    try Data("secret".utf8).write(to: s.files.folder.appendingPathComponent("x.plain"))
    // The card closes when the core is done already.
    opening.cancel()
    s.end("open", ["outcome": "opened", "file": "x.plain"])
    #expect(await opening.value == nil)
    #expect(try FileManager.default.contentsOfDirectory(atPath: s.files.folder.path).isEmpty)
    #expect(s.files.opening.isEmpty)
  }
}
