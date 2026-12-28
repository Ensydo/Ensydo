import Foundation

#if canImport(Compression)
  import Compression
#endif

/// Reads what another app's zip holds (Google Takeout): stored or deflated entries, anything around
/// them allowed. Our own backups have a strict reader (`BackupZip`).
enum LooseZip {
  struct Broken: Error {}

  static func isZip(_ data: Data) -> Bool { data.starts(with: [0x50, 0x4b, 3, 4]) }

  /// The entries `wanted` by name, unpacked; those over `max` bytes together are left out.
  static func entries(_ zip: Data, max: Int, wanted: (String) -> Bool) throws -> [(name: String, data: Data)] {
    let bytes = Data(zip)
    // The end record, from the back: a comment of up to 65535 bytes may follow it.
    guard bytes.count >= 22,
      let end = stride(from: bytes.count - 22, through: Swift.max(0, bytes.count - 65557), by: -1)
        .first(where: { u32(bytes, $0) == 0x0605_4b50 })
    else { throw Broken() }
    var at = Int(u32(bytes, end + 16))
    var left = max
    var out: [(String, Data)] = []
    for _ in 0..<Int(u16(bytes, end + 10)) {
      guard at + 46 <= bytes.count, u32(bytes, at) == 0x0201_4b50 else { throw Broken() }
      let names = Int(u16(bytes, at + 28))
      guard at + 46 + names <= bytes.count else { throw Broken() }
      let name = String(decoding: bytes[(at + 46)..<(at + 46 + names)], as: UTF8.self)
      let (flags, method) = (u16(bytes, at + 8), u16(bytes, at + 10))
      let (packed, size) = (Int(u32(bytes, at + 20)), Int(u32(bytes, at + 24)))
      let head = Int(u32(bytes, at + 42))
      at += 46 + names + Int(u16(bytes, at + 30)) + Int(u16(bytes, at + 32))
      guard wanted(name), size <= left else { continue }
      guard flags & 1 == 0, head + 30 <= bytes.count, u32(bytes, head) == 0x0403_4b50 else {
        throw Broken()
      }
      let from = head + 30 + Int(u16(bytes, head + 26)) + Int(u16(bytes, head + 28))
      guard from + packed <= bytes.count else { throw Broken() }
      let part = bytes[from..<(from + packed)]
      let data: Data
      switch method {
      case 0: data = Data(part)
      case 8: data = try inflate(Data(part), size)
      default: throw Broken()
      }
      guard data.count == size else { throw Broken() }
      left -= size
      out.append((name, data))
    }
    return out
  }

  private static func inflate(_ packed: Data, _ size: Int) throws -> Data {
    if size == 0 { return Data() }
    #if canImport(Compression)
      // One byte more than it says: an entry that holds more is noticed, never unpacked whole.
      var out = Data(count: size + 1)
      let count = out.withUnsafeMutableBytes { to in
        packed.withUnsafeBytes { from in
          guard let to = to.bindMemory(to: UInt8.self).baseAddress,
            let from = from.bindMemory(to: UInt8.self).baseAddress
          else { return 0 }
          return compression_decode_buffer(to, size + 1, from, packed.count, nil, COMPRESSION_ZLIB)
        }
      }
      out.count = count
      return out
    #else
      throw Broken()
    #endif
  }

  private static func u16(_ d: Data, _ at: Int) -> UInt32 { UInt32(d[at]) | UInt32(d[at + 1]) << 8 }
  private static func u32(_ d: Data, _ at: Int) -> UInt32 { u16(d, at) | u16(d, at + 2) << 16 }
}
