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
      temporary: folder.appendingPathComponent("t"), kept: folder.appendingPathComponent("k"),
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
    #expect(t.url("x.plain")?.deletingLastPathComponent().lastPathComponent == "t")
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
