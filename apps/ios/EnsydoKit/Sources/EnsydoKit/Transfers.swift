import EnsydoCore
import Foundation

/// The shell's half of the attachment flows (crates/docs/core-pattern.md, "Attachments"), as
/// Android's core/Transfers.kt: the core's `transfer` requests carried out as it sent them, as
/// streams, never a whole file in memory. No logic: the core decides what to read, seal, send and
/// keep.
///
/// Every name is a bare one: `<transfer>.sealed` and `<transfer>.plain` are the core's
/// temporaries, `<name>.picked` a copy of what the user picked, all in `temporary`; `<id>.kept`
/// the sealed copies in `kept`, a cache; `<id>.local` a local profile's sealed attachments in
/// `local`, their only copy.
final class Transfers: @unchecked Sendable {
  private let temporary: URL
  private let kept: URL
  private let local: URL
  private let net: any FileNet
  /// How much of a transfer's sealed file went to the server.
  private let sent: @Sendable (_ transfer: String, _ share: Double) -> Void

  init(
    temporary: URL, kept: URL, local: URL, net: any FileNet,
    sent: @escaping @Sendable (String, Double) -> Void
  ) {
    self.temporary = temporary
    self.kept = kept
    self.local = local
    self.net = net
    self.sent = sent
  }

  /// The answer to a `transfer` request; `bytes` are those that came with it. Blocks on the disk:
  /// not on the core's queue or the main one.
  func carryOut(_ op: JSON, _ bytes: Data) async -> Message {
    let name = op["file"]?.string ?? ""
    guard let file = url(name) else { return Self.answer("failed", "bad file name") }
    switch op["op"]?.string {
    case "read":
      return read(file, from: op["offset"]?.int ?? 0, count: op["len"]?.int ?? 0)
    case "append":
      guard let part = op["bytes"]?.bytes(in: bytes) else { return Self.answer("failed", "append") }
      return Self.done("append") { try Self.append(part, to: file) }
    case "upload":
      guard FileManager.default.isReadableFile(atPath: file.path) else {
        return Self.answer("fileFailed", "upload: no file")
      }
      let transfer = (name as NSString).deletingPathExtension
      return await response {
        try await net.upload(Self.request(op), from: file) { [sent] in sent(transfer, $0) }
      }
    case "download":
      do { try Self.folder(of: file) } catch { return Self.answer("fileFailed", "download") }
      return await response { try await net.download(Self.request(op), to: file) }
    case "discard":
      try? FileManager.default.removeItem(at: file)
      return Self.answer("done")
    case "keep":
      // A cache: when it can't be kept, nothing is, and that's fine.
      if let to = url((op["id"]?.string ?? "") + ".kept"), (try? Self.move(file, to: to)) != nil {
        return Self.answer("done")
      }
      try? FileManager.default.removeItem(at: file)
      return Self.answer("done")
    case "store":
      guard let to = url(op["to"]?.string ?? "") else { return Self.answer("failed", "store") }
      return Self.done("store") {
        // The only copy: on the disk before it's called stored.
        let handle = try FileHandle(forWritingTo: file)
        try handle.synchronize()
        try handle.close()
        try Self.move(file, to: to)
        sent((name as NSString).deletingPathExtension, 1)
      }
    case "copy":
      guard let to = url(op["to"]?.string ?? "") else { return Self.answer("failed", "copy") }
      return Self.done("copy") {
        try Self.folder(of: to)
        try? FileManager.default.removeItem(at: to)
        try FileManager.default.copyItem(at: file, to: to)
      }
    default: return Self.answer("failed", "unknown transfer op")
    }
  }

  /// Where a name's file is; nil for one that would lead out of the folders.
  func url(_ name: String) -> URL? {
    guard !name.isEmpty, name != ".", name != "..", !name.contains(where: { "/\\\0".contains($0) })
    else { return nil }
    let folder = name.hasSuffix(".kept") ? kept : name.hasSuffix(".local") ? local : temporary
    return folder.appendingPathComponent(name)
  }

  private func read(_ file: URL, from offset: Int64, count: Int64) -> Message {
    do {
      let handle = try FileHandle(forReadingFrom: file)
      defer { try? handle.close() }
      try handle.seek(toOffset: UInt64(max(0, offset)))
      let part = try handle.read(upToCount: Int(max(0, count))) ?? Data()
      return Message(
        json: #"{"answer":"chunk","bytes":{"$bytes":[0,\#(part.count)]}}"#, bytes: part)
    } catch { return Self.answer("failed", "read") }
  }

  private static func append(_ part: Data, to file: URL) throws {
    if !FileManager.default.fileExists(atPath: file.path) {
      try folder(of: file)
      return try part.write(to: file, options: protection)
    }
    let handle = try FileHandle(forWritingTo: file)
    defer { try? handle.close() }
    try handle.seekToEnd()
    try handle.write(contentsOf: part)
  }

  /// Plaintext may pass through: unreadable while the phone is locked, but one being written goes on.
  static var protection: Data.WritingOptions {
    #if os(iOS)
      .completeFileProtectionUnlessOpen
    #else
      []
    #endif
  }

  private static func folder(of file: URL) throws {
    try FileManager.default.createDirectory(
      at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
  }

  private static func move(_ file: URL, to: URL) throws {
    try folder(of: to)
    try? FileManager.default.removeItem(at: to)
    try FileManager.default.moveItem(at: file, to: to)
  }

  private static func request(_ op: JSON) -> ServerRequest {
    ServerRequest(
      method: op["method"]?.string ?? "GET", path: op["path"]?.string ?? "",
      headers: (op["headers"]?.array ?? []).compactMap { pair in
        guard let p = pair.array, p.count == 2, let name = p[0].string, let value = p[1].string
        else { return nil }
        return (name, value)
      }, body: nil)
  }

  private func response(_ ask: () async throws -> (status: Int, body: Data)) async -> Message {
    do {
      let (status, body) = try await ask()
      return Message(
        json: #"{"answer":"response","status":\#(status),"body":{"$bytes":[0,\#(body.count)]}}"#,
        bytes: body)
    } catch is LocalFileError {
      // This device's fault (a full disk): trying the network again won't help.
      return Self.answer("fileFailed", "file")
    } catch { return Self.answer("failed", "offline") }
  }

  private static func done(_ what: String, _ work: () throws -> Void) -> Message {
    do {
      try work()
      return answer("done")
    } catch { return answer("failed", what) }
  }

  /// The message is for developers and never holds a name.
  private static func answer(_ answer: String, _ message: String? = nil) -> Message {
    var fields: [String: JSON] = ["answer": .string(answer)]
    if let message { fields["message"] = .string(message) }
    return Message(json: JSON.object(fields).text, bytes: Data())
  }
}

/// The network side of a transfer, streamed. Throws when nothing came back, `LocalFileError` when
/// the file on this device was at fault.
protocol FileNet: Sendable {
  /// Sends `file` as the body; `sent` gets the share that went, 0 to 1.
  func upload(_ request: ServerRequest, from file: URL, sent: @escaping @Sendable (Double) -> Void)
    async throws -> (status: Int, body: Data)
  /// Puts a 2xx answer's body into `file`; any other comes back and nothing is written.
  func download(_ request: ServerRequest, to file: URL) async throws -> (status: Int, body: Data)
}

/// A file on this device couldn't be read or written: the network isn't to blame.
struct LocalFileError: Error {}

extension JSON {
  /// The part of a call's bytes a `{"$bytes":[from,count]}` stands for.
  func bytes(in all: Data) -> Data? {
    guard let at = self["$bytes"]?.array, at.count == 2, let from = at[0].int,
      let count = at[1].int, from >= 0, count >= 0, from <= all.count, count <= Int64(all.count) - from
    else { return nil }
    let start = all.startIndex + Int(from)
    return all.subdata(in: start..<start + Int(count))
  }
}
