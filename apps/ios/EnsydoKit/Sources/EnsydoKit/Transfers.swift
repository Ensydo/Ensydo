import EnsydoCore
import Foundation

/// The shell's half of the attachment flows (crates/docs/core-pattern.md, "Attachments"), as
/// Android's core/Transfers.kt: the core's `transfer` requests carried out as it sent them, as
/// streams, never a whole file in memory. No logic: the core decides what to read, seal, send and
/// keep.
///
/// Every name is a bare one: `<transfer>.sealed` and `<transfer>.plain` are the core's
/// temporaries, `<name>.picked` a copy of what the user picked, all in `temporary`; `<name>.taken`
/// what waits to be attached, in `taken`: a photo or scan made here, whose only copy it is, or a
/// file picked for a task; `<id>.kept` the sealed copies in `kept`; `<id>.local` a local profile's sealed attachments in `local`, their only copy.
///
/// Never clear `kept` to save space: once a trial has lapsed and the server deleted its copy, a file
/// there can be the only one (`Session.holdFiles`).
final class Transfers: @unchecked Sendable {
  private let temporary: URL
  private let taken: URL
  private let kept: URL
  private let local: URL
  private let net: any FileNet
  /// How much of a transfer's sealed file went to the server.
  private let sent: @Sendable (_ transfer: String, _ share: Double) -> Void

  /// The plaintext files being read or written, held open from piece to piece: once the phone is
  /// locked they can't be opened, only gone on with (`protection`).
  private let lock = NSLock()
  private var reading: [(file: URL, handle: FileHandle)] = []
  private var writing: [(file: URL, handle: FileHandle)] = []

  init(
    temporary: URL, taken: URL, kept: URL, local: URL, net: any FileNet,
    sent: @escaping @Sendable (String, Double) -> Void
  ) {
    self.temporary = temporary
    self.taken = taken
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
      return Self.done("append") { try append(part, to: file) }
    case "upload":
      guard FileManager.default.isReadableFile(atPath: file.path) else {
        return Self.answer("fileFailed", "upload: no file")
      }
      let transfer = (name as NSString).deletingPathExtension
      return await response {
        try await net.upload(Self.request(op), from: file) { [sent] in sent(transfer, $0) }
      }
    case "download":
      do { try folder(of: file) } catch { return Self.answer("fileFailed", "download") }
      return await response { try await net.download(Self.request(op), to: file) }
    case "discard":
      letGo(file)
      try? FileManager.default.removeItem(at: file)
      return Self.answer("done")
    case "keep":
      // The server has it too: when it can't be kept, a later round tries again.
      if let to = url((op["id"]?.string ?? "") + ".kept"), (try? move(file, to: to)) != nil {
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
        try move(file, to: to)
        sent((name as NSString).deletingPathExtension, 1)
      }
    case "copy":
      guard let to = url(op["to"]?.string ?? "") else { return Self.answer("failed", "copy") }
      return Self.done("copy") {
        try folder(of: to)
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
    let folder =
      switch (name as NSString).pathExtension {
      case "kept": kept
      case "local": local
      case "taken": taken
      default: temporary
      }
    return folder.appendingPathComponent(name)
  }

  private func read(_ file: URL, from offset: Int64, count: Int64) -> Message {
    do {
      let handle = try held(file, \.reading) { try FileHandle(forReadingFrom: file) }
      try handle.seek(toOffset: UInt64(max(0, offset)))
      let part = try handle.read(upToCount: Int(max(0, count))) ?? Data()
      if part.count < count { letGo(file) }
      return Message(
        json: #"{"answer":"chunk","bytes":{"$bytes":[0,\#(part.count)]}}"#, bytes: part)
    } catch {
      letGo(file)
      return Self.answer("failed", "read")
    }
  }

  private func append(_ part: Data, to file: URL) throws {
    let handle = try held(file, \.writing) {
      if !FileManager.default.fileExists(atPath: file.path) {
        try folder(of: file)
        try Data().write(to: file, options: Self.isPlain(file) ? Self.protection : Self.sealedProtection)
      }
      return try FileHandle(forWritingTo: file)
    }
    try handle.seekToEnd()
    try handle.write(contentsOf: part)
  }

  /// A plaintext file's handle, kept for its next piece; a sealed one's is opened anew each time.
  /// A transfer goes piece by piece, so no two use a handle at once.
  private func held(
    _ file: URL, _ all: ReferenceWritableKeyPath<Transfers, [(file: URL, handle: FileHandle)]>,
    _ open: () throws -> FileHandle
  ) throws -> FileHandle {
    guard Self.isPlain(file) else { return try open() }
    if let known = lock.withLock({ self[keyPath: all].first { $0.file == file }?.handle }) { return known }
    let handle = try open()
    lock.withLock {
      self[keyPath: all].append((file, handle))
      // Those of transfers that ended halfway don't add up: they're only opened again.
      if self[keyPath: all].count > 16 { self[keyPath: all].removeFirst() }
    }
    return handle
  }

  /// A transfer ended: a file held open keeps its key and, deleted, its place on the disk.
  func letGo(_ names: [String]) { names.compactMap(url).forEach(letGo) }

  /// Closed with their last use.
  private func letGo(_ file: URL) {
    lock.withLock {
      reading.removeAll { $0.file == file }
      writing.removeAll { $0.file == file }
    }
  }

  private static func isPlain(_ file: URL) -> Bool {
    ["plain", "picked", "taken"].contains(file.pathExtension)
  }

  /// For plaintext: unreadable while the phone is locked, but one that's open goes on.
  static var protection: Data.WritingOptions {
    #if os(iOS)
      .completeFileProtectionUnlessOpen
    #else
      []
    #endif
  }

  /// For what's encrypted already: a transfer goes on behind the lock.
  private static var sealedProtection: Data.WritingOptions {
    #if os(iOS)
      .completeFileProtectionUntilFirstUserAuthentication
    #else
      []
    #endif
  }

  private func folder(of file: URL) throws {
    let folder = file.deletingLastPathComponent()
    // By path: a folder's URL ends in "/" or doesn't, by whether the folder is there.
    if [temporary.path, taken.path].contains(folder.path) { return try Files.plain(folder) }
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
  }

  private func move(_ file: URL, to: URL) throws {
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
