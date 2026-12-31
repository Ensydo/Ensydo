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
      let files = zipFiles(list: try bytes(list), size: file.size)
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
        try Self.inflate({ try next(Self.step) }, took)
      #else
        throw Broken()
      #endif
    }
    guard left == 0 else { throw Broken() }
  }

  #if canImport(Compression)
    /// Raw deflate (Apple's `.zlib`), a step at a time. `InputFilter` doesn't say what it does with
    /// data that stops in the middle: here that throws, as does a call that gets nowhere.
    private static func inflate(_ next: () throws -> Data?, _ took: (Data) throws -> Void) throws {
      let out = UnsafeMutablePointer<UInt8>.allocate(capacity: step)
      defer { out.deallocate() }
      let stream = UnsafeMutablePointer<compression_stream>.allocate(capacity: 1)
      defer { stream.deallocate() }
      guard compression_stream_init(stream, COMPRESSION_STREAM_DECODE, COMPRESSION_ZLIB) == COMPRESSION_STATUS_OK
      else { throw Broken() }
      defer { compression_stream_destroy(stream) }

      var over = false
      while true {
        let part = try next()
        let flags = part == nil ? Int32(COMPRESSION_STREAM_FINALIZE.rawValue) : 0
        // What a call leaves of `part` goes into the next one: the bytes stay where they are.
        try (part ?? Data([0])).withUnsafeBytes { (from: UnsafeRawBufferPointer) in
          guard let base = from.bindMemory(to: UInt8.self).baseAddress else { throw Broken() }
          stream.pointee.src_ptr = base
          stream.pointee.src_size = part?.count ?? 0
          while !over {
            let before = stream.pointee.src_size
            stream.pointee.dst_ptr = out
            stream.pointee.dst_size = step
            let status = compression_stream_process(stream, flags)
            let made = step - stream.pointee.dst_size
            if made > 0 { try took(Data(bytes: out, count: made)) }
            switch status {
            case COMPRESSION_STATUS_END: over = true
            case COMPRESSION_STATUS_OK:
              if made == 0, stream.pointee.src_size == before {
                // It wants more: fine unless there is no more.
                guard part != nil, before == 0 else { throw Broken() }
                return
              }
            default: throw Broken()
            }
          }
        }
        if over { return }
      }
    }
  #endif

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
