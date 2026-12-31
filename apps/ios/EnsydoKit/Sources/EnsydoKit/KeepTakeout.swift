import EnsydoCore
import Foundation

/// The words the notes' lists and pictures get, in the user's language.
public struct KeepWords: Sendable {
  let list: String
  let archive: String
  let picture: String
  public init(list: String, archive: String, picture: String) {
    (self.list, self.archive, self.picture) = (list, archive, picture)
  }
}

/// Google Keep's notes from a Google Takeout (keep-takeout.ts): the zip, or several when Google
/// split it, or the notes' JSON files taken out of it. The core reads the notes; this finds them by
/// their content (Takeout translates its folders) and unpacks their pictures, so it holds the zips
/// open for as long as someone has it.
final class KeepTakeout: Sendable {
  private typealias Place = (zip: BigZip, entry: ZipFileEntry)

  /// The largest note file that is read, and the most text of them in all (the kernel's
  /// `MAX_NOTE_FILE`, `MAX_FILES`).
  static let maxNote: UInt64 = 2 << 20
  static let maxNotes: UInt64 = 64 << 20
  /// The most that is unpacked in all to look for notes: a small zip can claim any number of files.
  static let maxUnpacked: UInt64 = 512 << 20
  /// The largest picture or file taken. A server says its own limit when it goes up.
  static let maxFile: UInt64 = 100 << 20

  private let files: [(name: String, text: String)]
  /// By name, in the zips' order.
  private let places: [String: Place]
  private let order: [String]
  /// The names of the picked files that couldn't be read or have no note in them.
  let unread: [String]

  /// Reads the files picked. Blocking.
  init(_ picked: [URL], maxUnpacked: UInt64 = KeepTakeout.maxUnpacked) {
    var files: [(name: String, text: String)] = []
    var places: [String: Place] = [:]
    var order: [String] = []
    var unread: [String] = []
    var (notes, unpacked) = (UInt64(0), UInt64(0))
    /// Whether it was a note, and there was still room for it.
    func take(_ name: String, _ text: String, _ size: UInt64) -> Bool {
      guard size <= Self.maxNotes - notes, isKeepNote(text: text) else { return false }
      notes += size
      files.append((name, text))
      return true
    }
    func read(_ url: URL) throws -> Bool {
      let file = try OpenFile(url)
      guard file.size >= 2, try file.bytes(from: 0, count: 2) == Data([0x50, 0x4b]) else {
        guard Self.isJson(file.name), file.size <= Self.maxNote else { return false }
        let data = try file.bytes(from: 0, count: Int(file.size))
        return take(file.name, String(decoding: data, as: UTF8.self), file.size)
      }
      let zip = BigZip(file)
      for entry in try zip.files() {
        // What's read of the zip counts too: a small note can claim gigabytes of packed bytes.
        let cost = entry.size.addingReportingOverflow(entry.packed)
        if Self.isJson(entry.name), entry.size <= Self.maxNote, !cost.overflow,
          cost.partialValue <= maxUnpacked - unpacked
        {
          unpacked += cost.partialValue
          if let data = zip.read(entry, max: Self.maxNote) {
            let text = String(decoding: data, as: UTF8.self)
            // Another product's file is none of the import's; a note past the limit is named by the core.
            if take(entry.name, text, entry.size) || !isKeepNote(text: text) { continue }
          }
        }
        if places[entry.name] == nil {
          places[entry.name] = (zip, entry)
          order.append(entry.name)
        }
      }
      return true
    }
    for url in picked where (try? read(url)) != true { unread.append(url.lastPathComponent) }
    (self.files, self.places, self.order, self.unread) = (files, places, order, unread)
  }

  /// What the core's `import_keep` reader and `keep` event take.
  func input(_ words: KeepWords) -> JSON {
    [
      "files": .array(files.map { ["name": .string($0.name), "text": .string($0.text)] }),
      "entries": .array(
        order.compactMap { name in
          places[name].map { ["name": .string(name), "size": .int(Int64(clamping: $0.entry.size))] }
        }),
      "words": [
        "list": .string(words.list), "archive": .string(words.archive),
        "picture": .string(words.picture),
      ],
      "maxFileBytes": .int(Int64(Self.maxFile)),
    ]
  }

  /// Unpacks the picture at `entry` into the new file `url`. Blocking.
  func write(_ entry: String, to url: URL) throws {
    guard let place = places[entry], place.entry.size <= Self.maxFile else { throw BigZip.Broken() }
    try Data().write(to: url, options: Transfers.protection)
    let file = try FileHandle(forWritingTo: url)
    defer { try? file.close() }
    try place.zip.unpack(place.entry) { try file.write(contentsOf: $0) }
  }

  private static func isJson(_ name: String) -> Bool { name.lowercased().hasSuffix(".json") }
}
