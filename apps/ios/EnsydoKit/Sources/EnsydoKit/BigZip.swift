import EnsydoCore
import Foundation

#if canImport(Compression)
  import Compression
#endif

/// Someone's zip of any size, read by its list of contents (the web's `zip-entries.ts`): only that
/// list and the files asked for are read, so a Takeout of many gigabytes costs no more than what's
/// needed of it. The core reads and checks the numbers (`takeout.rs`), this the bytes. The zip is
/// untrusted: a file is unpacked up to the size it says, and a name is only a name.
/// Blocking: off the main thread.
final class BigZip: Sendable {
  struct Broken: Error {}
  /// So much is in memory of a file at a time.
  private static let step = 1 << 16

  private let file: OpenFile

  init(_ file: OpenFile) { self.file = file }

  /// Its files, also those that can't be unpacked (`readable`).
  func files() throws -> [ZipFileEntry] {
    let tail = try bytes(zipTail(size: file.size))
    guard let list = zipListPlace(tail: tail, size: file.size),
      let files = zipFiles(list: try bytes(list))
    else { throw Broken() }
    return files
  }

  /// `entry`'s bytes when they're at most `max`; nil when it's bigger or can't be read.
  func read(_ entry: ZipFileEntry, max: UInt64) -> Data? {
    guard entry.readable, entry.size <= max else { return nil }
    var out = Data()
    do { try unpack(entry) { out.append($0) } } catch { return nil }
    return out
  }

  /// Hands over `entry`'s bytes bit by bit, as many as it says and never more; throws when it
  /// holds others.
  func unpack(_ entry: ZipFileEntry, _ take: (Data) throws -> Void) throws {
    guard entry.readable, let head = zipHeadPlace(entry: entry, size: file.size),
      let place = zipDataPlace(entry: entry, head: try bytes(head), size: file.size)
    else { throw Broken() }
    var (at, packed, left) = (place.from, place.length, entry.size)
    /// The next packed bytes; nil at their end.
    func next(_ most: Int) throws -> Data? {
      let count = min(UInt64(clamping: most), packed)
      guard count > 0 else { return nil }
      let part = try file.bytes(from: at, count: Int(count))
      at += count
      packed -= count
      return part
    }
    func took(_ part: Data) throws {
      guard UInt64(part.count) <= left else { throw Broken() }
      left -= UInt64(part.count)
      try take(part)
    }
    if !entry.deflated {
      while let part = try next(Self.step) { try took(part) }
    } else {
      #if canImport(Compression)
        let filter = try InputFilter(.decompress, using: .zlib) { try next($0) }
        while let part = try filter.readData(ofLength: Self.step), !part.isEmpty { try took(part) }
      #else
        throw Broken()
      #endif
    }
    guard left == 0 else { throw Broken() }
  }

  private func bytes(_ place: ZipPlace) throws -> Data {
    guard let count = Int(exactly: place.length) else { throw Broken() }
    return try file.bytes(from: place.from, count: count)
  }
}

/// A file open to read any part of, also one picked elsewhere: closed when nobody has it any more.
final class OpenFile: Sendable {
  struct Unreadable: Error {}
  let name: String
  let size: UInt64
  private let fd: Int32

  init(_ url: URL) throws {
    #if !os(Linux)
      // Only opening it needs the leave; what's open stays readable.
      let scoped = url.startAccessingSecurityScopedResource()
      defer { if scoped { url.stopAccessingSecurityScopedResource() } }
    #endif
    // Not one that waits for someone to write into it.
    let fd = open(url.path, O_RDONLY | O_NONBLOCK | O_CLOEXEC)
    guard fd >= 0 else { throw Unreadable() }
    var facts = stat()
    guard fstat(fd, &facts) == 0, facts.st_mode & S_IFMT == S_IFREG,
      let size = UInt64(exactly: facts.st_size)
    else {
      close(fd)
      throw Unreadable()
    }
    (self.fd, self.size, self.name) = (fd, size, url.lastPathComponent)
  }

  deinit { close(fd) }

  /// Exactly `count` bytes.
  func bytes(from: UInt64, count: Int) throws -> Data {
    guard count >= 0, let end = UInt64(exactly: count).map({ from.addingReportingOverflow($0) }),
      !end.overflow, end.partialValue <= size
    else { throw Unreadable() }
    var out = Data(count: count)
    try out.withUnsafeMutableBytes { to in
      guard let base = to.baseAddress else { return }
      var done = 0
      while done < count {
        let n = pread(fd, base + done, count - done, off_t(from) + off_t(done))
        if n < 0, errno == EINTR { continue }
        guard n > 0 else { throw Unreadable() }
        done += n
      }
    }
    return out
  }
}
