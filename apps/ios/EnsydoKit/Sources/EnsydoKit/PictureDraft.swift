import Foundation

/// Writes a picture with its edits, as that type, where it's told.
public typealias PicturePainter = @Sendable (
  _ picture: URL, _ edits: PictureDoc, _ type: String, _ to: URL
) throws -> Void

/// What a painter throws only when it could read the file and it's no picture: its edits are of no use.
/// Anything else, say no memory for it now, may work the next time.
public struct NotAPicture: Error {
  public init() {}
}

/// A picture's edits while its editor is open, kept on the device from the first one on: the app may
/// be ended at any time, also while the edited picture is written.
// @feature:attachments.edit-picture
@MainActor public final class PictureDraft {
  private let files: Files
  private let disk: KeptEdits
  private let its: Files.Taken
  private let from: URL
  /// Where the edited picture goes; nil: it couldn't be written. `saved`: Save was tapped.
  private let place: (_ made: Picked?, _ saved: Bool) -> Void
  /// One after the other: the last one written is how it is.
  private var last: Task<Void, Never>?
  /// Saved, discarded or left: nothing comes after it.
  private var over = false

  init(
    _ files: Files, of its: Files.Taken, from: URL, place: @escaping (Picked?, Bool) -> Void
  ) {
    (self.files, self.its, self.from, self.place) = (files, its, from, place)
    disk = KeptEdits(files.taken, UUID().uuidString)
  }

  /// As it is after a step; nil: nothing is edited any more.
  public func keep(_ doc: PictureDoc?) {
    guard !over else { return }
    write(doc)
  }

  /// Discarded.
  public func drop() {
    guard !over else { return }
    over = true
    let disk = disk
    then { disk.remove() }
  }

  /// Over at once; the task ends once the edited picture has its place.
  @discardableResult public func save(_ doc: PictureDoc) -> Task<Void, Never> { end(doc, saved: true) }

  /// The editor went without either: its page closed, or the app locked.
  @discardableResult public func left(_ doc: PictureDoc?) -> Task<Void, Never> {
    if let doc { return end(doc, saved: false) }
    drop()
    return Task {}
  }

  private func end(_ doc: PictureDoc, saved: Bool) -> Task<Void, Never> {
    guard !over else { return Task {} }
    over = true
    return Task { await finish(doc, saved: saved) }
  }

  private func write(_ doc: PictureDoc?, saved: Bool = false) {
    let (disk, its, from) = (disk, its, from)
    then {
      guard let doc else { return disk.forget() }
      // A full disk: they're still in the editor, and written with the next step.
      try? disk.keep(.init(its: its, doc: doc, saved: saved), of: from)
    }
  }

  private func finish(_ doc: PictureDoc, saved: Bool) async {
    write(doc, saved: saved)
    await last?.value
    // Locked or signed out: the next one to open the profile finds it.
    guard !files.forgotten else { return }
    let (disk, its, from, paints) = (disk, its, from, files.paints)
    let made = await Task.detached(priority: .userInitiated) {
      try? disk.paint(.init(its: its, doc: doc, saved: saved), of: from, by: paints)
    }.value
    guard !files.forgotten else { return }
    place(made, saved)
  }

  private func then(_ work: @escaping @Sendable () -> Void) {
    let before = last
    last = Task {
      await before?.value
      await Task.detached(priority: .userInitiated, operation: work).value
    }
  }
}

/// The edits on disk, beside the photos taken here: `<name>.original` the picture, `<name>.edits` what's
/// drawn on it. Painted into `<name>.next`, which becomes the `<name>.taken` that's uploaded.
struct KeptEdits: Sendable {
  struct Note: Codable, Sendable {
    let its: Files.Taken
    let doc: PictureDoc
    let saved: Bool

    /// On a new task the original goes only for one that was saved.
    var made: Files.Taken {
      var made = its
      if its.purpose == .newTask, !saved { made.replaces = nil }
      return made
    }
  }

  let name: String
  private let taken: URL

  init(_ taken: URL, _ name: String) { (self.taken, self.name) = (taken, name) }

  private func file(_ ending: String) -> URL { taken.appendingPathComponent("\(name).\(ending)") }
  private func has(_ ending: String) -> Bool { FileManager.default.fileExists(atPath: file(ending).path) }
  private func remove(_ endings: String...) {
    for ending in endings { try? FileManager.default.removeItem(at: file(ending)) }
  }

  func keep(_ note: Note, of picture: URL) throws {
    // Never the profile's folder: a late one mustn't bring back what signing out deleted.
    if !FileManager.default.fileExists(atPath: taken.path) { try Files.plain(taken, deep: false) }
    if !has("original") {
      do {
        try FileManager.default.copyItem(at: picture, to: file("original"))
        try protect("original")
      } catch {
        remove("original")
        throw error
      }
    }
    try JSONEncoder().encode(note).write(to: file("edits"), options: [.atomic, Transfers.protection])
  }

  /// Nothing is edited; the picture stays for the next step.
  func forget() { remove("edits") }
  func remove() { remove("edits", "original", "next", "trying") }

  /// The edited picture, waiting as a photo taken here does; the edits stay when it can't be written.
  func paint(_ note: Note, of picture: URL? = nil, by paints: PicturePainter) throws -> Picked {
    try Self.one.withLock { try painted(note, of: picture, by: paints) }
  }

  /// Locked and unlocked while one is painted, the app finds the same edits again: one at a time.
  private static let one = NSLock()

  private func painted(_ note: Note, of picture: URL?, by paints: PicturePainter) throws -> Picked {
    // Finished meanwhile: its note stays with it.
    guard !has("taken") else { throw CocoaError(.fileWriteFileExists) }
    let its = note.made
    let id = "\(name).taken"
    do {
      remove("next")
      let picture = has("original") ? nil : picture
      try paints(picture ?? file("original"), note.doc, its.type, file("next"))
      try protect("next")
      let facts = try FileManager.default.attributesOfItem(atPath: file("next").path)
      try JSONEncoder().encode(its).write(to: file("taken.json"), options: [.atomic, Transfers.protection])
      // Whole, and known what it's for: from here on it's that picture and not the edits.
      try FileManager.default.moveItem(at: file("next"), to: file("taken"))
      remove()
      let size = (facts[.size] as? NSNumber)?.int64Value ?? 0
      return Picked(id: id, name: its.name, type: its.type, size: size)
    } catch {
      remove("next", "taken.json")
      throw error
    }
  }

  private func protect(_ ending: String) throws {
    #if os(iOS)
      // A copy and iOS's own writer have their own protection, not the one the app writes with.
      try FileManager.default.setAttributes(
        [.protectionKey: FileProtectionType.completeUnlessOpen], ofItemAtPath: file(ending).path)
    #endif
  }

  // MARK: What an earlier run left

  /// The edits that were never painted, the oldest first; what's of no more use goes. Only before
  /// anything is edited.
  static func left(in taken: URL) -> [KeptEdits] {
    let names = (try? FileManager.default.contentsOfDirectory(atPath: taken.path)) ?? []
    let kept = names.map { $0 as NSString }
      .filter { ["edits", "original", "next", "trying"].contains($0.pathExtension) }
    return Set(kept.map(\.deletingPathExtension)).map { KeptEdits(taken, $0) }
      .compactMap { one -> (KeptEdits, Date)? in
        guard one.has("edits"), !one.has("taken") else {
          one.remove()
          return nil
        }
        let facts = try? FileManager.default.attributesOfItem(atPath: one.file("edits").path)
        return (one, facts?[.modificationDate] as? Date ?? .distantPast)
      }
      .sorted { $0.1 < $1.1 }.map(\.0)
  }

  enum Left: Sendable {
    case painted(Picked, Files.Taken)
    /// They stay; for the task to say.
    case failed(Files.Taken)
    case nothing
  }

  /// How often the app may end while one is painted.
  static let tries = 3

  /// Paints one of `left`.
  func paintLeft(by paints: PicturePainter) -> Left {
    guard let data = try? Data(contentsOf: file("edits")) else { return .nothing }
    guard let note = try? JSONDecoder().decode(Note.self, from: data) else {
      remove()
      return .nothing
    }
    // Still there: the app ended while it was painted, that many times.
    let ended = (try? Data(contentsOf: file("trying")))?.count ?? 0
    guard ended <= Self.tries else { return .nothing }
    try? Data(count: ended + 1).write(to: file("trying"), options: .atomic)
    // Painting is what ends it. The edits stay, and it's said once: the picture without them might show
    // what they hide.
    guard ended < Self.tries else {
      remove("next")
      return .failed(note.its)
    }
    defer { remove("trying") }
    do {
      return .painted(try paint(note, by: paints), note.made)
    } catch is NotAPicture {
      remove()
      return .nothing
    } catch {
      return .failed(note.its)
    }
  }
}
