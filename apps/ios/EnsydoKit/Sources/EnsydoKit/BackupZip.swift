import Foundation

/// A backup's zip, the shell's half (crates/ensydo-core/src/features/account/backup.rs), as
/// Android's backup/BackupZip.kt and the web's packages/kernel/src/shell/backup.ts: `backup.json`,
/// `records.msgpack`, then each attachment's sealed file as `files/<space>/<id>/<item>`, all
/// stored, never compressed. What the entries hold is the core's to check.
///
/// Reading is strict: the directory ends the file, without a comment or anything after it, the
/// first two entries are those, each is stored, under its cap and matches its CRC. Streams, never
/// a whole file in memory; blocking, so off the main thread.
enum BackupZip {
  static let manifest = "backup.json"
  static let records = "records.msgpack"

  struct NotABackup: Error {}

  /// An attachment: its list, the file's id, its task or comment.
  struct Attached: Hashable, Sendable {
    let space: String
    let id: String
    let item: String
    var name: String { "files/\(space)/\(id)/\(item)" }

    init(space: String, id: String, item: String) {
      (self.space, self.id, self.item) = (space, id, item)
    }

    /// Nil for anything but `files/` and three UUIDs.
    init?(name: String) {
      let parts = name.split(separator: "/", omittingEmptySubsequences: false).map(String.init)
      guard parts.count == 4, parts[0] == "files", parts.dropFirst().allSatisfy(Self.isId) else {
        return nil
      }
      self.init(space: parts[1], id: parts[2], item: parts[3])
    }

    private static func isId(_ s: String) -> Bool {
      let groups = s.split(separator: "-", omittingEmptySubsequences: false)
      return groups.map(\.utf8.count) == [8, 4, 4, 4, 12]
        && groups.joined().utf8.allSatisfy { (48...57).contains($0) || (97...102).contains($0) }
    }
  }

  struct Entry: Hashable, Sendable {
    let name: String
    let size: Int64
    let crc: UInt32
    /// Where its local header starts.
    let at: Int64
  }

  /// Zips them into `file`. An attachment that can't be read by now is left out: how many were.
  static func write(
    _ file: URL, manifest: URL, records: URL, files: [(Attached, URL)] = [], at time: Date,
    zone: TimeZone = .current
  ) throws -> Int {
    guard FileManager.default.createFile(atPath: file.path, contents: nil, attributes: nil) else {
      throw LocalFileError()
    }
    let out = try FileHandle(forWritingTo: file)
    defer { try? out.close() }
    var entries: [Entry] = []
    var at: Int64 = 0
    var missing = 0
    let stamp = dosTime(time, zone)

    func put(_ name: String, _ from: URL, _ size: Int64, _ crc: UInt32) throws {
      let entry = Entry(name: name, size: size, crc: crc, at: at)
      // Neither this nor the other apps' readers take a zip64.
      guard at + size < Int64(UInt32.max), entries.count < Int(UInt16.max) - 1 else {
        throw LocalFileError()
      }
      let head = bytes(localSignature, 4) + fields(entry, stamp) + Data(name.utf8)
      try out.write(contentsOf: head)
      var copied: Int64 = 0
      var again = CRC()
      try pieces(of: from) {
        copied += Int64($0.count)
        again.add($0)
        try out.write(contentsOf: $0)
      }
      // Changed while it was read.
      guard copied == size, again.value == crc else { throw LocalFileError() }
      at += Int64(head.count) + size
      entries.append(entry)
    }

    for (name, from) in [(Self.manifest, manifest), (Self.records, records)] {
      let (size, crc) = try measure(from)
      try put(name, from, size, crc)
    }
    for (attached, from) in files {
      // Read once before its entry starts: one that can't be isn't begun.
      guard let (size, crc) = try? measure(from) else {
        missing += 1
        continue
      }
      try put(attached.name, from, size, crc)
    }

    var directory = Data()
    for e in entries {
      directory += bytes(centralSignature, 4) + bytes(10, 2) + fields(e, stamp)
      // No comment, first disk, no attributes.
      directory += Data(count: 10) + bytes(UInt32(e.at), 4) + Data(e.name.utf8)
    }
    guard at + Int64(directory.count) < Int64(UInt32.max) else { throw LocalFileError() }
    let count = UInt32(entries.count)
    directory +=
      bytes(endSignature, 4) + Data(count: 4) + bytes(count, 2) + bytes(count, 2)
      + bytes(UInt32(directory.count), 4) + bytes(UInt32(at), 4) + Data(count: 2)
    try out.write(contentsOf: directory)
    try out.synchronize()
    return missing
  }

  /// What a backup holds, in its order; the first two are the manifest and the records.
  static func entries(of file: URL) throws -> [Entry] {
    let handle = try FileHandle(forReadingFrom: file)
    defer { try? handle.close() }
    let length = Int64(try handle.seekToEnd())
    guard length >= 22 else { throw NotABackup() }
    let end = try read(handle, at: length - 22, 22)
    let (count, size, start) = (Int(u16(end, 10)), Int64(u32(end, 12)), Int64(u32(end, 16)))
    // It ends the file, has no comment, and the directory ends where it starts.
    guard u32(end, 0) == endSignature, u32(end, 4) == 0, u16(end, 8) == count, u16(end, 20) == 0,
      count >= 2, start + size == length - 22, size <= 64 << 20
    else { throw NotABackup() }
    let directory = try read(handle, at: start, Int(size))

    var entries: [Entry] = []
    var at = 0
    for _ in 0..<count {
      guard at + 46 <= directory.count, u32(directory, at) == centralSignature else {
        throw NotABackup()
      }
      let (names, extras) = (Int(u16(directory, at + 28)), Int(u16(directory, at + 30)))
      let next = at + 46 + names + extras + Int(u16(directory, at + 32))
      guard next <= directory.count,
        let name = String(data: directory[(at + 46)..<(at + 46 + names)], encoding: .utf8)
      else { throw NotABackup() }
      let e = Entry(
        name: name, size: Int64(u32(directory, at + 24)), crc: u32(directory, at + 16),
        at: Int64(u32(directory, at + 42)))
      // Neither encrypted nor compressed.
      guard u16(directory, at + 8) & 1 == 0, u16(directory, at + 10) == 0,
        Int64(u32(directory, at + 20)) == e.size, e.size <= cap(name), e.at + e.size <= start
      else { throw NotABackup() }
      entries.append(e)
      at = next
    }
    guard at == directory.count, entries[0].name == manifest, entries[0].at == 0,
      entries[1].name == records
    else { throw NotABackup() }
    return entries
  }

  /// Takes one out into `to`; nothing is left there when it's damaged.
  static func extract(_ entry: Entry, of file: URL, to: URL) throws {
    let handle = try FileHandle(forReadingFrom: file)
    defer { try? handle.close() }
    let head = try read(handle, at: entry.at, 30)
    guard u32(head, 0) == localSignature else { throw NotABackup() }
    try handle.seek(
      toOffset: UInt64(entry.at + 30) + UInt64(u16(head, 26)) + UInt64(u16(head, 28)))
    try FileManager.default.createDirectory(
      at: to.deletingLastPathComponent(), withIntermediateDirectories: true)
    try Data().write(to: to, options: Transfers.protection)
    do {
      let out = try FileHandle(forWritingTo: to)
      defer { try? out.close() }
      var left = entry.size
      var crc = CRC()
      while left > 0 {
        try piece {
          guard let part = try handle.read(upToCount: Int(min(left, Int64(chunk)))), !part.isEmpty
          else { throw NotABackup() }
          left -= Int64(part.count)
          crc.add(part)
          try out.write(contentsOf: part)
        }
      }
      guard crc.value == entry.crc else { throw NotABackup() }
    } catch {
      try? FileManager.default.removeItem(at: to)
      throw error
    }
  }

  // MARK: Bytes

  private static let localSignature: UInt32 = 0x0403_4b50
  private static let centralSignature: UInt32 = 0x0201_4b50
  private static let endSignature: UInt32 = 0x0605_4b50
  private static let chunk = 256 * 1024

  /// The kernel's caps, so that a file which is no backup can't fill the disk.
  private static func cap(_ name: String) -> Int64 {
    switch name {
    case manifest: 1 << 20
    case records: 2 << 30
    default: 1 << 30
    }
  }

  /// What a local header and the directory say alike: version, flags, stored, time, CRC, sizes,
  /// the name's length, nothing extra.
  private static func fields(_ e: Entry, _ stamp: UInt32) -> Data {
    let size = bytes(UInt32(e.size), 4)
    return bytes(10, 2) + Data(count: 4) + bytes(stamp, 4) + bytes(e.crc, 4) + size + size
      + bytes(UInt32(e.name.utf8.count), 2) + Data(count: 2)
  }

  /// Time and date as a zip has them, by the clock on the wall.
  private static func dosTime(_ time: Date, _ zone: TimeZone) -> UInt32 {
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = zone
    let c = calendar.dateComponents([.year, .month, .day, .hour, .minute, .second], from: time)
    let year = min(max((c.year ?? 1980) - 1980, 0), 127)
    let (month, date) = (c.month ?? 1, c.day ?? 1)
    let day = UInt32(year << 9 | month << 5 | date)
    let (hour, minute, second) = (c.hour ?? 0, c.minute ?? 0, c.second ?? 0)
    let clock = UInt32(hour << 11 | minute << 5 | second / 2)
    return day << 16 | clock
  }

  private static func bytes(_ value: UInt32, _ count: Int) -> Data {
    Data((0..<count).map { UInt8(truncatingIfNeeded: value >> (8 * UInt32($0))) })
  }

  private static func u16(_ d: Data, _ at: Int) -> UInt32 {
    UInt32(d[d.startIndex + at]) | UInt32(d[d.startIndex + at + 1]) << 8
  }

  private static func u32(_ d: Data, _ at: Int) -> UInt32 { u16(d, at) | u16(d, at + 2) << 16 }

  private static func read(_ handle: FileHandle, at: Int64, _ count: Int) throws -> Data {
    guard at >= 0 else { throw NotABackup() }
    try handle.seek(toOffset: UInt64(at))
    let data = try handle.read(upToCount: count) ?? Data()
    guard data.count == count else { throw NotABackup() }
    return data
  }

  private static func measure(_ file: URL) throws -> (Int64, UInt32) {
    var size: Int64 = 0
    var crc = CRC()
    try pieces(of: file) {
      size += Int64($0.count)
      crc.add($0)
    }
    return (size, crc.value)
  }

  private static func pieces(of file: URL, _ take: (Data) throws -> Void) throws {
    let handle = try FileHandle(forReadingFrom: file)
    defer { try? handle.close() }
    var more = true
    while more {
      try piece {
        guard let part = try handle.read(upToCount: chunk), !part.isEmpty else {
          more = false
          return
        }
        try take(part)
      }
    }
  }

  /// Each piece's memory is let go before the next: a loop on one thread would keep them all.
  private static func piece(_ work: () throws -> Void) throws {
    #if canImport(ObjectiveC)
      try autoreleasepool(invoking: work)
    #else
      try work()
    #endif
  }
}

/// The zip format's checksum. It finds damage, not tampering: that's what the entries' own
/// encryption is for.
struct CRC {
  private var state: UInt32 = .max
  var value: UInt32 { ~state }

  mutating func add(_ data: Data) {
    var s = state
    data.withUnsafeBytes { bytes in
      Self.table.withUnsafeBufferPointer { table in
        for b in bytes { s = table[Int(UInt8(truncatingIfNeeded: s) ^ b)] ^ (s >> 8) }
      }
    }
    state = s
  }

  private static let table: [UInt32] = (0..<256).map { n in
    (0..<8).reduce(UInt32(n)) { c, _ in c & 1 == 1 ? 0xedb8_8320 ^ (c >> 1) : c >> 1 }
  }
}
