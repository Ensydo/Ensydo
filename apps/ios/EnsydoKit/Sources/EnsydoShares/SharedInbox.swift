import Foundation

/// What other apps shared, kept until the app opens and makes tasks of it. The share extension only
/// writes here: it has neither the core nor a key, and links nothing but this file's library.
///
/// The folder is in the App Group's container, which holds nothing else:
/// - `open` names the store that's open in the app. Without it there's nowhere to put anything.
/// - `<store>/<item>/` is one share: `item.json`, and its pictures as `0`, `1`, … A name from
///   another app is never part of a path.
/// - `<store>/.<item>/` is one still being written. It gets its name once it's whole.
///
/// What's shared is unreadable while the phone is locked, and in no backup. Nothing of it is logged.
// @feature:capture.share-target
public struct SharedInbox: Sendable {
  public static let mostPictures = 10
  /// All of one share's pictures.
  public static let mostBytes: Int64 = 200 * 1024 * 1024
  /// Shares that wait. One more is refused, never an older one dropped.
  public static let mostItems = 50
  static let mostText = 200_000
  static let mostName = 200

  let root: URL

  #if canImport(Darwin)
    /// The App Group the app and its share extension have in common.
    public static var container: URL? {
      FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: "group.com.ensydo.ios")
    }

    /// Something was shared while the app may be on screen beside the other one.
    public static let arrived = Notification.Name("com.ensydo.ios.shared")
    /// The extension's: says so, and nothing of what it was.
    public static func tell() {
      CFNotificationCenterPostNotification(
        CFNotificationCenterGetDarwinNotifyCenter(), .init(arrived.rawValue as CFString), nil, nil, true)
    }
    /// The app's, once: `arrived` comes to `NotificationCenter.default` from here on.
    public static func listen() {
      CFNotificationCenterAddObserver(
        CFNotificationCenterGetDarwinNotifyCenter(), nil,
        { _, _, _, _, _ in NotificationCenter.default.post(name: SharedInbox.arrived, object: nil) },
        arrived.rawValue as CFString, nil, .deliverImmediately)
    }
  #endif

  /// `container`: the App Group's.
  public init(container: URL) {
    root = container.appendingPathComponent("shared", isDirectory: true)
  }

  private var flag: URL { root.appendingPathComponent("open") }
  private func folder(_ store: String) -> URL {
    root.appendingPathComponent(store, isDirectory: true)
  }

  // MARK: The app's side

  /// `store` is open: shares go to it from here on.
  public func open(_ store: String) throws {
    guard Self.isID(store) else { throw Refusal.failed }
    try Self.make(root)
    try Self.make(folder(store))
    try Data(store.utf8).write(to: flag, options: .atomic)
    Self.keepFromBackups(flag)
  }

  /// No store is open any more.
  public func close() { try? FileManager.default.removeItem(at: flag) }

  /// `store` goes for good, and with it what was shared to it. The name first: a share being written
  /// meanwhile finds no folder at its end, and says so.
  public func forget(_ store: String) {
    if current == store { close() }
    guard Self.isID(store) else { return }
    try? FileManager.default.removeItem(at: folder(store))
  }

  /// Deletes what belongs to no store of `stores`, and what was cut off while it was written.
  public func sweep(keeping stores: Set<String>, now: Date) {
    let files = FileManager.default
    for name in (try? files.contentsOfDirectory(atPath: root.path)) ?? [] where name != "open" {
      if !stores.contains(name) { try? files.removeItem(at: root.appendingPathComponent(name)) }
    }
    for store in stores where Self.isID(store) {
      for name in (try? files.contentsOfDirectory(atPath: folder(store).path)) ?? []
      where name.hasPrefix(".") {
        let part = folder(store).appendingPathComponent(name)
        // One of right now may still be written.
        let made = (try? files.attributesOfItem(atPath: part.path))?[.modificationDate] as? Date
        if now.timeIntervalSince(made ?? .distantPast) > 3600 { try? files.removeItem(at: part) }
      }
    }
  }

  /// What waits for `store`, oldest first. One that can't be read now (the phone is locked) stays
  /// for the next time; one that never can goes.
  public func waiting(for store: String) -> [SharedItem] {
    guard Self.isID(store) else { return [] }
    let names = (try? FileManager.default.contentsOfDirectory(atPath: folder(store).path)) ?? []
    return names.compactMap { name -> SharedItem? in
      guard Self.isID(name) else { return nil }
      let folder = folder(store).appendingPathComponent(name, isDirectory: true)
      let file = folder.appendingPathComponent("item.json")
      guard let size = Self.size(of: file) else {
        // Its folder can't be looked into, or its deletion was cut off.
        if FileManager.default.isReadableFile(atPath: folder.path),
          !FileManager.default.fileExists(atPath: file.path)
        {
          try? FileManager.default.removeItem(at: folder)
        }
        return nil
      }
      guard size <= Int64(Self.mostText * 8) else {
        try? FileManager.default.removeItem(at: folder)
        return nil
      }
      guard let data = try? Data(contentsOf: file) else { return nil }
      guard let note = try? JSONDecoder().decode(SharedItem.Note.self, from: data),
        note.pictures.count <= Self.mostPictures,
        note.title.utf8.count + note.text.utf8.count <= Self.mostText
      else {
        try? FileManager.default.removeItem(at: folder)
        return nil
      }
      return SharedItem(id: name, folder: folder, note: note)
    }.sorted { ($0.at, $0.id) < ($1.at, $1.id) }
  }

  /// Its task and pictures are kept. The note goes first: a deletion cut off isn't taken for a share.
  public func done(_ item: SharedItem) {
    try? FileManager.default.removeItem(at: item.folder.appendingPathComponent("item.json"))
    try? FileManager.default.removeItem(at: item.folder)
  }

  // MARK: The extension's side

  /// Why a share wasn't kept.
  public enum Refusal: Error, Equatable {
    /// No store is open in the app.
    case nowhere
    /// Too many wait already.
    case full
    case tooLarge
    /// Nothing in it that a task can be made of.
    case nothing
    /// It couldn't be written: the phone was locked meanwhile, or is full.
    case failed
  }

  private var current: String? {
    guard let data = try? Data(contentsOf: flag), let id = String(data: data, encoding: .utf8),
      Self.isID(id)
    else { return nil }
    return id
  }

  /// Begins a share. Nothing is kept before `Draft.keep`.
  public func begin() throws -> Draft {
    guard let store = current else { throw Refusal.nowhere }
    let folder = folder(store)
    guard let names = try? FileManager.default.contentsOfDirectory(atPath: folder.path) else {
      throw Refusal.nowhere
    }
    guard names.filter(Self.isID).count < Self.mostItems else { throw Refusal.full }
    let id = UUID().uuidString.lowercased()
    let part = folder.appendingPathComponent("." + id, isDirectory: true)
    do { try Self.make(part, parents: false) } catch { throw Refusal.failed }
    return Draft(id: id, part: part, whole: folder.appendingPathComponent(id, isDirectory: true))
  }

  /// One share being written.
  public struct Draft: Sendable {
    let id: String
    let part: URL
    let whole: URL

    /// Copies the picture at `file` as number `index`; the MIME type its bytes say.
    @discardableResult public func add(_ file: URL, as index: Int) throws -> String {
      guard let from = try? FileHandle(forReadingFrom: file) else { throw Refusal.failed }
      defer { try? from.close() }
      return try add(as: index) { try from.read(upToCount: 256 * 1024) }
    }

    /// One the other app has in memory only.
    @discardableResult public func add(_ data: Data, as index: Int) throws -> String {
      var left: Data? = data
      return try add(as: index) {
        defer { left = nil }
        return left
      }
    }

    private func add(as index: Int, _ next: () throws -> Data?) throws -> String {
      guard index >= 0, index < SharedInbox.mostPictures else { throw Refusal.tooLarge }
      let to = part.appendingPathComponent(String(index))
      do { return try write(next, to: to) } catch {
        // Nothing half there that `keep` would count.
        try? FileManager.default.removeItem(at: to)
        throw error
      }
    }

    private func write(_ next: () throws -> Data?, to: URL) throws -> String {
      guard FileManager.default.createFile(
        atPath: to.path, contents: nil, attributes: SharedInbox.sealed),
        let out = try? FileHandle(forWritingTo: to)
      else { throw Refusal.failed }
      defer { try? out.close() }
      var size: Int64 = 0
      do {
        var more = true
        while more {
          // An extension has little memory: a piece goes before the next one comes.
          more = try SharedInbox.pooled {
            guard let bytes = try next(), !bytes.isEmpty else { return false }
            size += Int64(bytes.count)
            guard size <= SharedInbox.mostBytes else { throw Refusal.tooLarge }
            try out.write(contentsOf: bytes)
            return true
          }
        }
      } catch let refusal as Refusal {
        throw refusal
      } catch { throw Refusal.failed }
      guard let type = PictureType(of: to) else { throw Refusal.nothing }
      return type.mime
    }

    /// Keeps it: whole under its name, or not at all.
    public func keep(title: String, text: String, url: String, pictures: [String], at: Date) throws {
      func bare(_ s: String) -> String { s.trimmingCharacters(in: .whitespacesAndNewlines) }
      let note = SharedItem.Note(
        title: bare(title), text: bare(text), url: SharedItem.link(url) ?? "",
        pictures: pictures.map { String($0.prefix(SharedInbox.mostName)) },
        at: Int64(at.timeIntervalSince1970 * 1000))
      guard !(note.title.isEmpty && note.text.isEmpty && note.url.isEmpty && pictures.isEmpty)
      else { throw Refusal.nothing }
      let sizes = pictures.indices.map { SharedInbox.size(of: part.appendingPathComponent(String($0))) }
      guard !sizes.contains(nil) else { throw Refusal.failed }
      guard note.title.utf8.count + note.text.utf8.count <= SharedInbox.mostText,
        note.url.utf8.count <= SharedInbox.mostText, pictures.count <= SharedInbox.mostPictures,
        sizes.compactMap({ $0 }).reduce(0, +) <= SharedInbox.mostBytes
      else { throw Refusal.tooLarge }
      do {
        let data = try JSONEncoder().encode(note)
        guard FileManager.default.createFile(
          atPath: part.appendingPathComponent("item.json").path, contents: data,
          attributes: SharedInbox.sealed)
        else { throw Refusal.failed }
        try FileManager.default.moveItem(at: part, to: whole)
      } catch { throw Refusal.failed }
      SharedInbox.keepFromBackups(whole)
    }

    public func drop() { try? FileManager.default.removeItem(at: part) }
  }

  // MARK: Files

  private static func pooled<T>(_ work: () throws -> T) rethrows -> T {
    #if canImport(Darwin)
      try autoreleasepool(invoking: work)
    #else
      try work()
    #endif
  }

  /// Given as a file is made, never afterwards.
  static var sealed: [FileAttributeKey: Any]? {
    #if os(iOS)
      [.protectionKey: FileProtectionType.complete]
    #else
      nil
    #endif
  }

  static func make(_ folder: URL, parents: Bool = true) throws {
    try FileManager.default.createDirectory(
      at: folder, withIntermediateDirectories: parents, attributes: sealed)
    keepFromBackups(folder)
  }

  static func keepFromBackups(_ file: URL) {
    var file = file
    var facts = URLResourceValues()
    facts.isExcludedFromBackup = true
    try? file.setResourceValues(facts)
  }

  /// A regular file's: not a folder's, nor what a link leads to.
  static func size(of file: URL) -> Int64? {
    guard let facts = try? FileManager.default.attributesOfItem(atPath: file.path),
      facts[.type] as? FileAttributeType == .typeRegular
    else { return nil }
    return (facts[.size] as? NSNumber)?.int64Value
  }

  /// A lowercase UUID, as stores and items are named: no way out of a folder.
  static func isID(_ name: String) -> Bool {
    UUID(uuidString: name)?.uuidString.lowercased() == name
  }
}

/// One share that waits.
public struct SharedItem: Sendable, Identifiable {
  struct Note: Codable {
    var title: String
    var text: String
    var url: String
    /// Their names, in order.
    var pictures: [String]
    /// In ms.
    var at: Int64
  }

  /// The id its task gets, however often it's taken in.
  public let id: String
  let folder: URL
  let note: Note
  public var title: String { note.title }
  public var text: String { note.text }
  /// `http` or `https`, or empty.
  public var url: String { Self.link(note.url) ?? "" }
  public var at: Int64 { note.at }

  public struct Picture: Sendable {
    public let index: Int
    public let name: String
    /// Where it is, and its MIME type; nil once it was taken over.
    public let there: (file: URL, type: String, size: Int64)?
  }

  /// Its pictures, checked anew: one too large, or that is none, isn't among them.
  public var pictures: [Picture] {
    var room = SharedInbox.mostBytes
    return note.pictures.enumerated().compactMap { index, name in
      let file = folder.appendingPathComponent(String(index))
      let name = name.isEmpty ? "picture" : String(name.prefix(SharedInbox.mostName))
      guard (try? FileManager.default.attributesOfItem(atPath: file.path)) != nil else {
        return Picture(index: index, name: name, there: nil)
      }
      guard let size = SharedInbox.size(of: file), size <= room,
        let type = PictureType(of: file)
      else { return nil }
      room -= size
      return Picture(index: index, name: name, there: (file, type.mime, size))
    }
  }

  /// A web address, and nothing else that a tap would open.
  public static func link(_ text: String) -> String? {
    let text = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard let url = URL(string: text), ["http", "https"].contains(url.scheme?.lowercased() ?? ""),
      url.host()?.isEmpty == false, !text.contains(where: \.isWhitespace)
    else { return nil }
    return text
  }
}

/// What a picture's first bytes say it is; nil for anything else.
struct PictureType {
  let mime: String

  init?(of file: URL) {
    guard let handle = try? FileHandle(forReadingFrom: file) else { return nil }
    defer { try? handle.close() }
    guard let head = try? handle.read(upToCount: 16) else { return nil }
    self.init(head)
  }

  init?(_ head: Data) {
    let b = [UInt8](head)
    func has(_ bytes: [UInt8], at: Int = 0) -> Bool {
      b.count >= at + bytes.count && Array(b[at..<at + bytes.count]) == bytes
    }
    func says(_ text: String, at: Int = 0) -> Bool { has(Array(text.utf8), at: at) }
    if has([0xFF, 0xD8, 0xFF]) {
      mime = "image/jpeg"
    } else if has([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]) {
      mime = "image/png"
    } else if says("GIF87a") || says("GIF89a") {
      mime = "image/gif"
    } else if says("RIFF"), says("WEBP", at: 8) {
      mime = "image/webp"
    } else if has([0x49, 0x49, 0x2A, 0x00]) || has([0x4D, 0x4D, 0x00, 0x2A]) {
      mime = "image/tiff"
    } else if says("ftyp", at: 4), ["heic", "heix", "heim", "heis", "hevc", "hevx", "mif1", "msf1"]
      .contains(where: { says($0, at: 8) })
    {
      mime = "image/heic"
    } else if says("ftyp", at: 4), says("avif", at: 8) || says("avis", at: 8) {
      mime = "image/avif"
    } else {
      return nil
    }
  }
}
