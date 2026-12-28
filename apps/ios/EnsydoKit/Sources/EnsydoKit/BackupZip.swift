import Foundation

/// A backup's zip, the shell's half (crates/ensydo-core/src/features/account/backup.rs), as
/// Android's backup/BackupZip.kt: `backup.json`, then `records.msgpack`, then each attachment's
/// sealed file as `files/<space>/<id>/<item>`, all stored, never compressed. What the entries hold
/// is the core's to check.
///
/// Reading is strict: nothing before the first entry or after the directory, no comment, no zip64,
/// the manifest and the records first, every entry stored and under its cap, its checksum right.
/// Blocks on the disk: not on the main thread.
enum BackupZip {
  static let manifest = "backup.json"
  static let records = "records.msgpack"

  /// Not a backup this app reads.
  struct NotABackup: Error {}

  // The kernel's caps, so a file that isn't a backup can't fill the disk.
  private static let maxManifest: Int64 = 1 << 20
  private static let maxRecords: Int64 = 2 << 30
  private static let maxFile: Int64 = 1 << 30
  private static let piece = 256 * 1024

  private static let localSignature: UInt32 = 0x0403_4b50
  private static let entrySignature: UInt32 = 0x0201_4b50
  private static let endSignature: UInt32 = 0x0605_4b50

  private struct Entry {
    let name: String
    let crc: UInt32
    let size: UInt32
    let offset: UInt32
  }

  // MARK: Writing

  /// Zips the core's two files into `zip`, checked before it's called done: a backup that can't be
  /// read again is found out now.
  static func write(_ zip: URL, manifest: URL, records: URL, at time: Date) throws {
    try? FileManager.default.removeItem(at: zip)
    guard FileManager.default.createFile(atPath: zip.path, contents: nil) else {
      throw CocoaError(.fileWriteUnknown)
    }
    let out = try FileHandle(forWritingTo: zip)
    defer { try? out.close() }
    let stamp = dos(time)
    var directory = Data()
    var offset: Int64 = 0
    for (name, file, cap) in [
      (Self.manifest, manifest, maxManifest), (Self.records, records, maxRecords),
    ] {
      let (crc, size) = try measure(file, cap: cap)
      // From the version needed to the lengths: the same in both headers.
      var facts = Data()
      facts.add16(20)
      facts.add16(0)
      facts.add16(0)
      facts.add32(stamp)
      facts.add32(crc)
      facts.add32(UInt32(size))
      facts.add32(UInt32(size))
      facts.add16(UInt16(name.utf8.count))
      facts.add16(0)

      var local = Data()
      local.add32(localSignature)
      local.append(facts)
      local.append(contentsOf: name.utf8)
      try out.write(contentsOf: local)
      try copy(file, to: out, size: size, crc: crc)

      directory.add32(entrySignature)
      directory.add16(20)
      directory.append(facts)
      directory.append(Data(count: 10))
      directory.add32(UInt32(offset))
      directory.append(contentsOf: name.utf8)
      offset += Int64(local.count) + size
    }
    var end = Data()
    end.add32(endSignature)
    end.add32(0)
    end.add16(2)
    end.add16(2)
    end.add32(UInt32(directory.count))
    end.add32(UInt32(offset))
    end.add16(0)
    try out.write(contentsOf: directory + end)
    try out.synchronize()
    _ = try contents(of: zip)
  }

  private static func measure(_ file: URL, cap: Int64) throws -> (crc: UInt32, size: Int64) {
    let input = try FileHandle(forReadingFrom: file)
    defer { try? input.close() }
    var crc = CRC32()
    var size: Int64 = 0
    while let part = try input.read(upToCount: piece), !part.isEmpty {
      crc.add(part)
      size += Int64(part.count)
      if size > cap { throw NotABackup() }
    }
    return (crc.value, size)
  }

  /// Exactly what was measured: a file that changed meanwhile fails.
  private static func copy(_ file: URL, to out: FileHandle, size: Int64, crc: UInt32) throws {
    let input = try FileHandle(forReadingFrom: file)
    defer { try? input.close() }
    var sum = CRC32()
    var left = size
    while let part = try input.read(upToCount: piece), !part.isEmpty {
      left -= Int64(part.count)
      if left < 0 { throw NotABackup() }
      sum.add(part)
      try out.write(contentsOf: part)
    }
    guard left == 0, sum.value == crc else { throw NotABackup() }
  }

  /// Two seconds exact, on this phone's clock: all a zip knows.
  private static func dos(_ time: Date) -> UInt32 {
    let c = Calendar(identifier: .gregorian)
      .dateComponents([.year, .month, .day, .hour, .minute, .second], from: time)
    let year = min(127, max(0, (c.year ?? 1980) - 1980))
    let day = year << 9 | (c.month ?? 1) << 5 | (c.day ?? 1)
    let clock = (c.hour ?? 0) << 11 | (c.minute ?? 0) << 5 | (c.second ?? 0) / 2
    return UInt32(day) << 16 | UInt32(clock)
  }

  // MARK: Reading

  /// Takes the manifest and the records out of a backup; how many attachments it holds.
  @discardableResult
  static func read(_ zip: URL, manifest: URL, records: URL) throws -> Int {
    let entries = try contents(of: zip)
    let input = try FileHandle(forReadingFrom: zip)
    defer { try? input.close() }
    try extract(entries[0], from: input, to: manifest)
    try extract(entries[1], from: input, to: records)
    return entries.dropFirst(2).filter { $0.name.hasPrefix("files/") }.count
  }

  /// The entries as the directory at the zip's end lists them.
  private static func contents(of zip: URL) throws -> [Entry] {
    let input = try FileHandle(forReadingFrom: zip)
    defer { try? input.close() }
    let length = try input.seekToEnd()
    guard length >= 22 else { throw NotABackup() }
    let end = try input.read(22, at: length - 22)
    let count = end.u16(10)
    let size = UInt64(end.u32(12))
    let start = UInt64(end.u32(16))
    guard end.u32(0) == endSignature, end.u32(4) == 0, end.u16(8) == count, end.u16(20) == 0,
      count >= 2, count != .max, size != .max, start != UInt64(UInt32.max),
      start + size == length - 22,
      // The most an entry of ours takes: 46 bytes and a name of a few UUIDs, with room.
      size <= UInt64(count) * 1024
    else { throw NotABackup() }
    let directory = try input.read(Int(size), at: start)
    var entries: [Entry] = []
    var at = 0
    for _ in 0..<count {
      guard at + 46 <= directory.count, directory.u32(at) == entrySignature else {
        throw NotABackup()
      }
      let name = Int(directory.u16(at + 28))
      let next = at + 46 + name + Int(directory.u16(at + 30)) + Int(directory.u16(at + 32))
      let packed = directory.u32(at + 20)
      let entry = Entry(
        name: String(
          decoding: directory.part(at + 46, min(name, directory.count - at - 46)), as: UTF8.self),
        crc: directory.u32(at + 16), size: directory.u32(at + 24), offset: directory.u32(at + 42))
      let cap =
        switch entry.name {
        case manifest: maxManifest
        case records: maxRecords
        default: maxFile
        }
      // Stored, not encrypted.
      guard next <= directory.count, directory.u16(at + 10) == 0, directory.u16(at + 8) & 1 == 0,
        packed == entry.size, Int64(entry.size) <= cap,
        UInt64(entry.offset) + 30 + UInt64(entry.size) <= start
      else { throw NotABackup() }
      entries.append(entry)
      at = next
    }
    guard at == directory.count, entries[0].name == manifest, entries[0].offset == 0,
      entries[1].name == records
    else { throw NotABackup() }
    return entries
  }

  private static func extract(_ entry: Entry, from zip: FileHandle, to file: URL) throws {
    let head = try zip.read(30, at: UInt64(entry.offset))
    guard head.u32(0) == localSignature else { throw NotABackup() }
    try zip.seek(
      toOffset: UInt64(entry.offset) + 30 + UInt64(head.u16(26)) + UInt64(head.u16(28)))
    try? FileManager.default.removeItem(at: file)
    guard FileManager.default.createFile(atPath: file.path, contents: nil) else {
      throw CocoaError(.fileWriteUnknown)
    }
    let out = try FileHandle(forWritingTo: file)
    defer { try? out.close() }
    var crc = CRC32()
    var left = Int(entry.size)
    while left > 0 {
      guard let part = try zip.read(upToCount: min(piece, left)), !part.isEmpty else {
        throw NotABackup()
      }
      left -= part.count
      crc.add(part)
      try out.write(contentsOf: part)
    }
    guard crc.value == entry.crc else { throw NotABackup() }
  }
}

/// The checksum a zip keeps of each entry.
struct CRC32 {
  private static let table: [UInt32] = (0..<256).map { i in
    (0..<8).reduce(UInt32(i)) { c, _ in c & 1 == 1 ? 0xEDB8_8320 ^ (c >> 1) : c >> 1 }
  }
  private var state: UInt32 = .max
  var value: UInt32 { ~state }

  mutating func add(_ data: Data) {
    var c = state
    Self.table.withUnsafeBufferPointer { table in
      for byte in data { c = table[Int(UInt8(truncatingIfNeeded: c) ^ byte)] ^ (c >> 8) }
    }
    state = c
  }
}

extension FileHandle {
  fileprivate func read(_ count: Int, at offset: UInt64) throws -> Data {
    try seek(toOffset: offset)
    guard let data = try read(upToCount: count), data.count == count else {
      throw BackupZip.NotABackup()
    }
    return data
  }
}

extension Data {
  fileprivate mutating func add16(_ v: UInt16) {
    for i in 0..<2 { append(UInt8(truncatingIfNeeded: v >> (8 * i))) }
  }
  fileprivate mutating func add32(_ v: UInt32) {
    for i in 0..<4 { append(UInt8(truncatingIfNeeded: v >> (8 * i))) }
  }
  fileprivate func part(_ at: Int, _ count: Int) -> Data {
    subdata(in: startIndex + at..<startIndex + at + count)
  }
  fileprivate func u16(_ at: Int) -> UInt16 {
    UInt16(self[startIndex + at]) | UInt16(self[startIndex + at + 1]) << 8
  }
  fileprivate func u32(_ at: Int) -> UInt32 { UInt32(u16(at)) | UInt32(u16(at + 2)) << 16 }
}
