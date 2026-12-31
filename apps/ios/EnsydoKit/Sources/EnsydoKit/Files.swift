import Foundation
import Observation

/// A file attached to a task or comment, as the core has it (screens/task.rs `Attachment`).
public struct Attachment: Hashable, Sendable, Decodable, Identifiable {
  /// How the card lays it out: a tile with its picture, a page, a player, a row.
  public enum Group: String, Sendable, Decodable { case media, page, audio, row }
  public enum Kind: String, Sendable, Decodable {
    case image, drawing, video, pdf, audio, text, doc, sheet, slides, zip, other
  }
  public struct Size: Hashable, Sendable, Decodable {
    /// `bytes`, `kb`, `mb` or `gb`.
    public let unit: String
    public let n: String
  }
  /// What's still to be read of it for search: its own text, or only the words in its pictures.
  public enum Unread: String, Sendable, Decodable { case text, ocr }
  public let id: String
  public let name: String
  public let type: String
  public let size: Int64?
  public let kind: Kind
  public let group: Group
  /// Its badge: "PDF".
  public let label: String
  public let sizeWord: Size?
  public let unread: Unread?

  /// The same file under another id.
  func renumbered(_ id: String) -> Attachment {
    .init(
      id: id, name: name, type: type, size: size, kind: kind, group: group, label: label,
      sizeWord: sizeWord, unread: unread)
  }
}

/// A file the user picked: the app's own copy, there until it's attached or let go.
public struct Picked: Hashable, Sendable, Identifiable {
  /// What the core reads it as.
  public let id: String
  public let name: String
  /// Its MIME type; empty: the core goes by the name.
  public let type: String
  public let size: Int64
}

/// A file on its way to a task or comment.
public struct Upload: Hashable, Sendable, Identifiable {
  public let id: String
  public internal(set) var item: String
  public let file: Picked
  /// The attachment whose place it takes: an edited picture's original.
  var replaces: String?
  /// When it was added, for one an import brought (`Taken.importedAt`).
  var importedAt: String?
  /// 0 to 1, of what the network has to send.
  public var share = 0.0
  /// Why it failed, the core's code; nil while it's under way. It stays, to be tried again.
  public var problem: String?
}

/// An attachment opened: the plaintext, under its own name, there until it's closed.
public struct OpenedFile: Hashable, Sendable, Identifiable {
  public let id: String
  public let url: URL
}

/// The files picked for a task's next comment, and how sending it goes.
public struct CommentFiles: Hashable, Sendable {
  public var files: [Picked] = []
  /// The transfer it's sent with; nil: not under way.
  public var transfer: String?
  public var share = 0.0
  public var problem: String?
  public var sending: Bool { transfer != nil }

  public init(files: [Picked] = [], transfer: String? = nil, problem: String? = nil) {
    self.files = files
    self.transfer = transfer
    self.problem = problem
  }
}

/// The files on their way and the ones opened, for the views. What a flow does is the core's;
/// here are only the user's files at both ends of it.
@MainActor @Observable public final class Files {
  /// Under way or failed, in the order they started.
  public private(set) var uploads: [Upload] = []
  /// By task.
  public private(set) var comments: [String: CommentFiles] = [:]
  /// The attachments being opened, by id.
  public private(set) var opening: Set<String> = []
  /// Why the last file of a task or comment didn't open, or couldn't be read when picked.
  public private(set) var problems: [String: String] = [:]

  /// Files picked and not sent yet, or that failed to be. A photo taken here is kept anyway.
  public var unsent: Bool {
    (uploads.map(\.file) + comments.values.flatMap(\.files)).contains { !$0.id.hasSuffix(".taken") }
  }

  /// By a replaced attachment, the one that has its place.
  @ObservationIgnored private var successors: [String: String] = [:]
  /// Signed out or locked: what's kept is found by the next.
  @ObservationIgnored private(set) var forgotten = false
  /// The app's own: the kit has nothing to paint with.
  @ObservationIgnored var paints: PicturePainter = { _, _, _, _ in throw LocalFileError() }
  /// Edits an earlier run left, to be painted once the app shows.
  @ObservationIgnored private var unpainted: [KeptEdits] = []
  @ObservationIgnored private var waiting: [String: CheckedContinuation<JSON, Never>] = [:]
  /// Told when the first upload begins and when the last one ended: the app asks iOS for time to
  /// finish once it's left.
  @ObservationIgnored var onBusy: (@MainActor (Bool) -> Void)?
  @ObservationIgnored private(set) var busy = false
  /// What an import brought, on its way up one at a time; and how often each went again by itself.
  @ObservationIgnored private var brought: [Upload] = []
  @ObservationIgnored private var goingUp = false
  @ObservationIgnored private var bringing = false
  @ObservationIgnored private var tries: [String: Int] = [:]
  /// Told which plaintext files a transfer that ended had open.
  @ObservationIgnored var onEnded: (@MainActor ([String]) -> Void)?
  /// Sends a `files` event; false when no core takes it.
  @ObservationIgnored private let send: @MainActor ([String: JSON]) -> Bool
  @ObservationIgnored private let clock: () -> Date
  @ObservationIgnored let texts: FileTexts
  /// The temporaries: the picked copies, the core's, and those opened.
  nonisolated let folder: URL
  /// What waits to be attached, each with a note of what it's for (`Taken`): the photos and scans
  /// made here, whose only copy this is, and the files picked. They stay through a restart until
  /// they're attached or let go.
  nonisolated let taken: URL

  init(
    folder: URL, taken: URL, clock: @escaping () -> Date, texts: FileTexts = FileTexts(),
    send: @escaping @MainActor ([String: JSON]) -> Bool
  ) {
    self.texts = texts
    self.folder = folder
    self.taken = taken
    self.clock = clock
    self.send = send
  }

  /// What an earlier run left: nothing reads it any more. Before a core is opened.
  nonisolated static func sweep(_ folder: URL) { try? FileManager.default.removeItem(at: folder) }

  /// A folder for plaintext, there when this returns and in no backup of the phone's, in iCloud or on
  /// a computer: not what's in it either.
  /// `deep`: with those it's in.
  nonisolated static func plain(_ folder: URL, deep: Bool = true) throws {
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: deep)
    var folder = folder
    var facts = URLResourceValues()
    facts.isExcludedFromBackup = true
    try folder.setResourceValues(facts)
  }

  // MARK: Picking

  /// Copies what the user picked, which may be gone or closed to the app by the time it's sent.
  /// With what it's for, the copy stays until it's attached (`offerLeft`).
  nonisolated public func take(
    _ url: URL, name: String? = nil, type: String = "", for purpose: Purpose? = nil
  ) async -> Picked? {
    #if !os(Linux)
      let scoped = url.startAccessingSecurityScopedResource()
      defer { if scoped { url.stopAccessingSecurityScopedResource() } }
    #endif
    let name = name ?? url.lastPathComponent
    guard let made = keep(name, type, { try FileManager.default.copyItem(at: url, to: $0) }) else { return nil }
    guard let purpose else { return made }
    // Moved there once it's whole: half a copy would be offered as the file.
    let copy = folder.appendingPathComponent(made.id)
    let kept = take(over: copy, as: UUID().uuidString, name: name, type: type, for: purpose)
    if kept == nil { try? FileManager.default.removeItem(at: copy) }
    return kept
  }

  /// What a file taken here is for.
  public struct Purpose: Hashable, Sendable, Codable {
    public let task: String
    /// Its next comment, not the task itself.
    public let comment: Bool
    public init(task: String, comment: Bool) { (self.task, self.comment) = (task, comment) }
    /// A task that isn't added yet: it has no id, as on its card (`NewTask.card`).
    public static let newTask = Purpose(task: "", comment: false)
  }

  /// Next to a file that waits.
  struct Taken: Codable, Sendable {
    let name: String
    let type: String
    let purpose: Purpose
    /// `Upload.replaces`.
    var replaces: String?
    /// For one an import brought: when it was added, the same in every import, so it's on its note once.
    var importedAt: String?
  }

  /// Keeps a photo or scan made here, there until it's attached (`offerLeft`).
  // @feature:attachments.camera-scan
  nonisolated public func take(_ data: Data, name: String, type: String, for purpose: Purpose) async
    -> Picked?
  {
    taken(Taken(name: name, type: type, purpose: purpose)) {
      try data.write(to: $0, options: [.atomic, Transfers.protection])
    }
  }

  nonisolated private func taken(_ what: Taken, _ write: (URL) throws -> Void) -> Picked? {
    let id = UUID().uuidString + ".taken"
    let note = note(id)
    let made = keep(what.name, what.type, as: taken.appendingPathComponent(id)) { file in
      // What it's for comes first: a photo never lies here without it.
      try JSONEncoder().encode(what).write(to: note, options: [.atomic, Transfers.protection])
      try write(file)
    }
    if made == nil { try? FileManager.default.removeItem(at: note) }
    return made
  }

  // MARK: An edited picture

  /// `file` of a task, opened at `from`, to be edited: what's drawn on it is kept until the edited one
  /// has its place. `place`: one of a task that isn't added yet, swapped on its card.
  // @feature:attachments.edit-picture
  public func draft(
    of file: Attachment, on item: String, from: URL, place: ((Picked?, Bool) -> Void)? = nil
  ) -> PictureDraft {
    let to = PictureFormat(of: file.type, file.name)
    let purpose = Purpose(task: item, comment: false)
    let its = Taken(name: to.name, type: to.type, purpose: purpose, replaces: file.id)
    return PictureDraft(self, of: its, from: from) { [weak self] made, saved in
      guard let self else { return }
      problems[item] = nil
      if made == nil { notEdited(item) }
      if let place { return place(made, saved) }
      guard let made else { return }
      if saved {
        replace(file.id, on: item, with: made)
      } else {
        offer(made, for: purpose, replaces: file.id)
      }
    }
  }

  /// Paints what `offerLeft` found edited and not saved to the end. It takes a moment each, so once the
  /// app shows. Told of those for a task that wasn't added, each with what it was made of.
  func paintLeft(_ new: (Picked, _ of: String?) -> Void) async {
    let left = unpainted
    unpainted = []
    for one in left where !forgotten {
      let paints = paints
      let made = await Task.detached(priority: .utility) { one.paintLeft(by: paints) }.value
      guard !forgotten else { return }
      switch made {
      case .painted(let file, let its) where its.purpose == .newTask: new(file, its.replaces)
      case .painted(let file, let its): offer(file, for: its.purpose, replaces: its.replaces)
      case .failed(let its):
        if its.purpose != .newTask { notEdited(its.purpose.task) }
      case .nothing: break
      }
    }
  }

  // MARK: A drawing

  /// Where a picked file lies.
  nonisolated func place(_ file: Picked) -> URL {
    (file.id.hasSuffix(".taken") ? taken : folder).appendingPathComponent(file.id)
  }

  /// Keeps a drawing as it's drawn, as a photo taken here is; in `old` once it's kept there.
  // @feature:attachments.drawing
  func keep(
    drawing: Data, in old: Picked?, name: String, for purpose: Purpose, replaces: String?
  ) async -> Picked? {
    guard !forgotten else { return nil }
    guard let old else {
      return await first(
        drawing, Taken(name: name, type: Drawing.type, purpose: purpose, replaces: replaces))
    }
    return await again(drawing, old)
  }

  nonisolated private func first(_ drawing: Data, _ what: Taken) async -> Picked? {
    taken(what) { try drawing.write(to: $0, options: [.atomic, Transfers.protection]) }
  }

  nonisolated private func again(_ drawing: Data, _ old: Picked) async -> Picked? {
    let at = place(old)
    // Not where it was let go meanwhile.
    guard FileManager.default.fileExists(atPath: at.path),
      (try? drawing.write(to: at, options: [.atomic, Transfers.protection])) != nil
    else { return nil }
    return Picked(id: old.id, name: old.name, type: old.type, size: Int64(drawing.count))
  }

  /// `file` as it is once what's on its way to its place is there. One that didn't get there is
  /// handed over: it's nobody's upload any more. `over`: nobody waits for it any longer.
  func settled(_ file: Attachment, over: () -> Bool) async -> (Attachment, left: Picked?) {
    var file = file
    while let upload = uploads.last(where: { $0.replaces == file.id }), !Task.isCancelled,
      !over()
    {
      if upload.problem != nil {
        uploads.removeAll { $0.id == upload.id }
        return (file, upload.file)
      }
      try? await Task.sleep(for: .milliseconds(100))
      if let id = successors[file.id] { file = file.renumbered(id) }
    }
    return (file, nil)
  }

  /// What's left of one whose editor went: with the task's files, to be tried again.
  func offer(_ file: Picked, for purpose: Purpose, replaces: String?, importedAt: String? = nil) {
    guard !forgotten else { return }
    if purpose.comment {
      comments[purpose.task, default: CommentFiles()].files.append(file)
    } else {
      uploads.append(
        Upload(
          id: UUID().uuidString, item: purpose.task, file: file, replaces: replaces,
          importedAt: importedAt, problem: "interrupted"))
    }
  }

  /// Takes over a file that lies elsewhere in the app's reach, moved and not copied: it's either
  /// there or here, and stays there if anything fails. Kept as a photo taken here is, until it's
  /// attached.
  nonisolated func take(
    over file: URL, as name: String, name shown: String, type: String, for purpose: Purpose,
    importedAt: String? = nil
  ) -> Picked? {
    let id = name + ".taken"
    let (to, note) = (takenPlace(name), note(id))
    do {
      try Self.plain(taken)
      let facts = try FileManager.default.attributesOfItem(atPath: file.path)
      guard facts[.type] as? FileAttributeType == .typeRegular else { throw LocalFileError() }
      #if os(iOS)
        // Here an upload may go on while the phone is locked.
        try FileManager.default.setAttributes(
          [.protectionKey: FileProtectionType.completeUnlessOpen], ofItemAtPath: file.path)
      #endif
      try JSONEncoder().encode(
        Taken(name: shown, type: type, purpose: purpose, importedAt: importedAt))
        .write(to: note, options: [.atomic, Transfers.protection])
      // Last: it's the only one there is, so nothing may fail after it.
      try FileManager.default.moveItem(at: file, to: to)
      return Picked(id: id, name: shown, type: type, size: (facts[.size] as? NSNumber)?.int64Value ?? 0)
    } catch {
      // Unless it lies here already, which its note goes with.
      if !FileManager.default.fileExists(atPath: to.path) { try? FileManager.default.removeItem(at: note) }
      return nil
    }
  }

  nonisolated func takenPlace(_ name: String) -> URL { taken.appendingPathComponent(name + ".taken") }
  nonisolated private func note(_ id: String) -> URL { taken.appendingPathComponent(id + ".json") }

  /// Offers what an earlier run took or copied and didn't get attached: on its task again, or with its next
  /// comment. Before the app shows, so nothing is being taken meanwhile. Gives back those for a task
  /// that wasn't added.
  @discardableResult
  func offerLeft() async -> [Picked] {
    let taken = taken
    unpainted = await Task.detached { KeptEdits.left(in: taken) }.value
    let left: [(Picked, Taken)] = await Task.detached {
      let names = (try? FileManager.default.contentsOfDirectory(atPath: taken.path)) ?? []
      return names.filter { $0.hasSuffix(".json") }.compactMap { name -> (Picked, Taken, Date)? in
        let note = taken.appendingPathComponent(name)
        let id = String(name.dropLast(5))
        let facts = try? FileManager.default.attributesOfItem(
          atPath: taken.appendingPathComponent(id).path)
        let size = (facts?[.size] as? NSNumber)?.int64Value ?? 0
        // The app ended before there was anything in it.
        guard size > 0 else {
          try? FileManager.default.removeItem(at: note)
          return nil
        }
        guard let data = try? Data(contentsOf: note),
          let its = try? JSONDecoder().decode(Taken.self, from: data)
        else { return nil }
        return (
          Picked(id: id, name: its.name, type: its.type, size: size), its,
          facts?[.modificationDate] as? Date ?? .distantPast
        )
      }.sorted { $0.2 < $1.2 }.map { ($0.0, $0.1) }
    }.value
    var new: [Picked] = []
    for (file, its) in left {
      let purpose = its.purpose
      if purpose != .newTask {
        offer(file, for: purpose, replaces: its.replaces, importedAt: its.importedAt)
      } else if let at = new.firstIndex(where: { $0.id == its.replaces }) {
        // The one it was drawn on.
        letGo([new[at]])
        new[at] = file
      } else {
        new.append(file)
      }
    }
    return new
  }

  /// The task they were picked for is there now: from here on they're found again on it.
  func assign(_ files: [Picked], to task: String) async {
    let notes = files.filter { $0.id.hasSuffix(".taken") }.map { ($0, note($0.id)) }
    await Task.detached {
      for (file, note) in notes {
        let its = Taken(name: file.name, type: file.type, purpose: .init(task: task, comment: false))
        // Without it, it's offered with the next new task: not lost.
        try? JSONEncoder().encode(its).write(to: note, options: [.atomic, Transfers.protection])
      }
    }.value
  }

  /// Picked, and not wanted after all.
  public func letGo(_ files: [Picked]) { drop(files) }

  nonisolated public func take(_ data: Data, name: String, type: String) async -> Picked? {
    keep(name, type) { try data.write(to: $0, options: Transfers.protection) }
  }

  nonisolated private func keep(
    _ name: String, _ type: String, as given: URL? = nil, _ write: (URL) throws -> Void
  ) -> Picked? {
    let to = given ?? folder.appendingPathComponent(UUID().uuidString + ".picked")
    let id = to.lastPathComponent
    do {
      try Self.plain(to.deletingLastPathComponent())
      try write(to)
      #if os(iOS)
        // A copy has its own protection, not the one the app writes with.
        try FileManager.default.setAttributes(
          [.protectionKey: FileProtectionType.completeUnlessOpen], ofItemAtPath: to.path)
      #endif
      let facts = try FileManager.default.attributesOfItem(atPath: to.path)
      // A folder (a package such as .pages) isn't one file.
      guard facts[.type] as? FileAttributeType == .typeRegular else { throw LocalFileError() }
      return Picked(id: id, name: name, type: type, size: (facts[.size] as? NSNumber)?.int64Value ?? 0)
    } catch {
      try? FileManager.default.removeItem(at: to)
      return nil
    }
  }

  /// A picked file couldn't be read.
  public func unreadable(for item: String) { problems[item] = "file_io" }
  public func forgetProblem(_ item: String) { problems[item] = nil }

  private func drop(_ files: [Picked]) {
    let urls = files.flatMap {
      $0.id.hasSuffix(".taken")
        ? [taken.appendingPathComponent($0.id), note($0.id)] : [folder.appendingPathComponent($0.id)]
    }
    Task.detached { for url in urls { try? FileManager.default.removeItem(at: url) } }
  }

  // MARK: A task's files

  /// Attaches them, in the order picked whichever arrives first.
  public func attach(_ files: [Picked], to item: String) {
    let now = clock()
    problems[item] = nil
    for (i, file) in files.enumerated() {
      let at = now.addingTimeInterval(Double(i) / 1000)
      start(
        Upload(id: UUID().uuidString, item: item, file: file),
        [
          "event": "attach",
          "addedAt": .string(at.formatted(Date.ISO8601FormatStyle(includingFractionalSeconds: true))),
        ])
    }
    tellBusy()
  }

  /// The pictures and files an import has for its notes: each is first kept on this phone, as a photo
  /// taken here is (`write` unpacks it by its place in the import; `kept` tells how many are), then
  /// they go up behind, one at a time. Gives back how many couldn't be kept. One that waits here from
  /// an import before isn't brought twice.
  // @feature:import.google-keep
  func bring(
    _ all: [KeepAttach], _ write: @escaping @Sendable (_ entry: String, URL) throws -> Void,
    kept: (Int) -> Void
  ) async -> Int {
    var failed = 0
    bringing = true
    tellBusy()
    for (i, one) in all.enumerated() {
      guard !forgotten else { break }
      let here = (uploads + brought).contains { $0.item == one.item && $0.importedAt == one.addedAt }
      if !here {
        let file = await unpacked(one, write)
        // Locked meanwhile: it's offered at the next start.
        guard !forgotten else { break }
        if let file {
          brought.append(
            Upload(id: UUID().uuidString, item: one.item, file: file, importedAt: one.addedAt))
        } else {
          failed += 1
        }
      }
      kept(i + 1)
    }
    bringing = false
    tellBusy()
    Task { await goUp() }
    return failed
  }

  /// Unpacked elsewhere first: half a file would be offered as the picture.
  nonisolated private func unpacked(
    _ one: KeepAttach, _ write: @Sendable (String, URL) throws -> Void
  ) async -> Picked? {
    let name = UUID().uuidString
    let at = folder.appendingPathComponent(name + ".unpacked")
    defer { try? FileManager.default.removeItem(at: at) }
    guard fits(Int64(KeepTakeout.maxFile)), (try? Self.plain(folder)) != nil,
      (try? write(one.entry, at)) != nil
    else { return nil }
    return take(
      over: at, as: name, name: one.name, type: one.kind, for: .init(task: one.item, comment: false),
      importedAt: one.addedAt)
  }

  /// So much is left for the rest of the phone.
  nonisolated private static let room: Int64 = 200 << 20

  /// Whether another file of so many bytes fits.
  nonisolated private func fits(_ bytes: Int64) -> Bool {
    let facts = try? FileManager.default.attributesOfFileSystem(
      forPath: taken.deletingLastPathComponent().path)
    guard let free = (facts?[.systemFreeSize] as? NSNumber)?.int64Value else { return true }
    return free > bytes + Self.room
  }

  /// Sends what an import brought, one at a time. One the server refuses stays behind alone; after any other
  /// trouble the rest wait for the next sync.
  private func goUp() async {
    guard !goingUp else { return }
    goingUp = true
    defer {
      goingUp = false
      tellBusy()
    }
    while !brought.isEmpty, !forgotten {
      let upload = brought.removeFirst()
      uploads.append(upload)
      let end = await run(upload.id, Self.event(upload))
      if end["code"] == "not_open" { change(upload.id) { $0.problem = "not_open" } }
      guard end["outcome"] == "attached" || end["code"] == "cancelled" else {
        tries[upload.file.id, default: 0] += 1
        if let code = end["code"]?.string, Self.refused.contains(code) { continue }
        for one in brought {
          var one = one
          one.problem = "interrupted"
          uploads.append(one)
        }
        brought = []
        break
      }
    }
  }

  /// The server says these however often it's asked.
  private static let refused: Set<String> = ["no_access", "too_large", "quota", "too_many_files"]

  /// How many an import brought that aren't among the `uploads` yet.
  var behind: Int { brought.count }

  /// After a sync: what an import brought and didn't go up goes now. One that failed a few times, or
  /// that the server refused, waits for a tap on its card.
  func goUpAgain() {
    guard !goingUp, !forgotten else { return }
    let again = uploads.filter {
      guard $0.importedAt != nil, let problem = $0.problem else { return false }
      return !Self.refused.contains(problem) && tries[$0.file.id, default: 0] < 5
    }
    guard !again.isEmpty else { return }
    let ids = Set(again.map(\.id))
    uploads.removeAll { ids.contains($0.id) }
    brought += again.map { old in
      Upload(id: UUID().uuidString, item: old.item, file: old.file, importedAt: old.importedAt)
    }
    tellBusy()
    Task { await goUp() }
  }

  /// `once`: brought again, it's there once.
  private static func event(_ upload: Upload) -> [String: JSON] {
    [
      "event": "attach", "addedAt": JSON(upload.importedAt), "once": true,
      "item": .string(upload.item), "source": .string(upload.file.id), "size": .int(upload.file.size),
      "name": .string(upload.file.name), "kind": .string(upload.file.type),
    ]
  }

  /// An edited picture takes the place of attachment `id`, which goes only once this one is there.
  // @feature:attachments.edit-picture
  public func replace(_ id: String, on item: String, with file: Picked) {
    problems[item] = nil
    start(
      Upload(id: UUID().uuidString, item: item, file: file, replaces: id),
      ["event": "replace", "id": .string(id)])
    tellBusy()
  }

  /// The edited picture couldn't be written.
  private func notEdited(_ item: String) { problems[item] = "edit_failed" }

  private func start(_ upload: Upload, _ event: [String: JSON]) {
    let file = upload.file
    uploads.append(upload)
    let taken = send(
      event.merging([
        "item": .string(upload.item), "transfer": .string(upload.id), "source": .string(file.id),
        "size": .int(file.size), "name": .string(file.name), "kind": .string(file.type),
      ]) { $1 })
    if !taken { change(upload.id) { $0.problem = "not_open" } }
  }

  private func tellBusy() {
    let now =
      bringing || goingUp || !brought.isEmpty || uploads.contains { $0.problem == nil }
      || comments.values.contains(where: \.sending)
    guard now != busy else { return }
    busy = now
    onBusy?(now)
  }

  public func retry(_ upload: Upload) {
    guard upload.problem != nil, uploads.contains(where: { $0.id == upload.id }) else { return }
    uploads.removeAll { $0.id == upload.id }
    if upload.importedAt != nil {
      brought.append(
        Upload(id: UUID().uuidString, item: upload.item, file: upload.file, importedAt: upload.importedAt))
      tellBusy()
      Task { await goUp() }
      return
    }
    // The original went meanwhile: what was made of it is a file of its own.
    if let id = upload.replaces, upload.problem != "not_found" {
      replace(id, on: upload.item, with: upload.file)
    } else {
      attach([upload.file], to: upload.item)
    }
  }

  /// Stops one under way, or lets a failed one go.
  public func cancel(_ upload: Upload) {
    if upload.problem == nil {
      _ = send(["event": "cancel", "transfer": .string(upload.id)])
    } else {
      uploads.removeAll { $0.id == upload.id }
      drop([upload.file])
    }
  }

  public func remove(_ id: String, from item: String) {
    _ = send(["event": "remove", "item": .string(item), "id": .string(id)])
  }

  /// Undoes `replace`: `old` is back and `id`, the edited one, goes.
  func putBack(_ old: String, for id: String, on item: String) {
    successors[old] = nil
    _ = send(["event": "putBack", "item": .string(item), "id": .string(id), "old": .string(old)])
  }

  public func restore(_ id: String, to item: String) {
    _ = send(["event": "restore", "item": .string(item), "id": .string(id)])
  }

  /// Downloads and decrypts one; nil when that failed (`problems` says why). `quietly`: for its
  /// preview, which nobody asked for. Cancelled, it's nil and leaves nothing behind.
  public func open(_ file: Attachment, of item: String, quietly: Bool = false) async -> OpenedFile? {
    if !quietly {
      guard opening.insert(file.id).inserted else { return nil }
      problems[item] = nil
    }
    defer { if !quietly { opening.remove(file.id) } }
    switch await fetch(file, of: item) {
    case .opened(let opened): return opened
    case .failed(let code):
      if !quietly, code != "cancelled" { problems[item] = code }
      return nil
    }
  }

  enum Fetched { case opened(OpenedFile), failed(String) }

  func fetch(_ file: Attachment, of item: String) async -> Fetched {
    if item == Purpose.newTask.task { return await copied(file) }
    let transfer = UUID().uuidString
    let end: JSON = await withTaskCancellationHandler {
      await withCheckedContinuation { waiter in
        waiting[transfer] = waiter
        let taken = send([
          "event": "open", "item": .string(item), "id": .string(file.id),
          "transfer": .string(transfer),
        ])
        if !taken { settle(transfer, ["outcome": "failed", "code": "not_open"]) }
      }
    } onCancel: {
      Task { @MainActor in _ = self.send(["event": "cancel", "transfer": .string(transfer)]) }
    }
    guard end["outcome"] == "opened", let plain = end["file"]?.string else {
      return .failed(end["code"]?.string ?? "failed")
    }
    let from = folder.appendingPathComponent(plain)
    let to = folder.appendingPathComponent(transfer).appendingPathComponent(Self.bare(file.name))
    do {
      try Self.plain(folder)
      try FileManager.default.createDirectory(
        at: to.deletingLastPathComponent(), withIntermediateDirectories: true)
      try FileManager.default.moveItem(at: from, to: to)
      let opened = OpenedFile(id: transfer, url: to)
      // Too late to be stopped, but nobody is there to close it.
      if Task.isCancelled {
        close(opened)
        return .failed("cancelled")
      }
      return .opened(opened)
    } catch {
      try? FileManager.default.removeItem(at: from)
      return .failed("file_io")
    }
  }

  /// One that waits for its task to be added: a copy, so the viewer can't change it.
  nonisolated private func copied(_ file: Attachment) async -> Fetched {
    guard file.id == (file.id as NSString).lastPathComponent else { return .failed("file_io") }
    let opened = UUID().uuidString
    let to = folder.appendingPathComponent(opened).appendingPathComponent(Self.bare(file.name))
    do {
      try Self.plain(folder)
      try FileManager.default.createDirectory(
        at: to.deletingLastPathComponent(), withIntermediateDirectories: true)
      try FileManager.default.copyItem(at: taken.appendingPathComponent(file.id), to: to)
    } catch {
      try? FileManager.default.removeItem(at: to.deletingLastPathComponent())
      return .failed("file_io")
    }
    guard !Task.isCancelled else {
      try? FileManager.default.removeItem(at: to.deletingLastPathComponent())
      return .failed("cancelled")
    }
    return .opened(OpenedFile(id: opened, url: to))
  }

  // MARK: Their words

  /// Reads what's in a shown card's files, and its comments', so that search finds it. Cheap to call
  /// again. `sparing`: the network costs by the byte.
  // @feature:attachments.text-search
  public func read(_ card: TaskCard, by reader: any FileReader, sparing: Bool) {
    texts.read(card.attachments, of: card.id, by: reader, sparing: sparing, self)
    for comment in card.comments {
      texts.read(comment.files, of: comment.id, by: reader, sparing: sparing, self)
    }
  }

  /// `whole`: with the words in its pictures (the core's `textV`).
  func note(_ text: String, whole: Bool, of id: String, on item: String) {
    _ = send([
      "event": "setText", "item": .string(item), "id": .string(id), "text": .string(text),
      "textV": .int(whole ? 2 : 1),
    ])
  }

  /// Deletes the plaintext.
  public func close(_ file: OpenedFile) {
    try? FileManager.default.removeItem(at: file.url.deletingLastPathComponent())
  }

  /// A name fit for a file: no way out of its folder.
  nonisolated static func bare(_ name: String) -> String {
    let clean = String(name.map { "/\\:".contains($0) || $0.isNewline || $0 == "\0" ? "_" : $0 })
    if clean.isEmpty || clean == "." || clean == ".." { return "file" }
    // The file system takes 255 bytes; the ending stays.
    guard clean.utf8.count > 200 else { return clean }
    let end = (clean as NSString).pathExtension
    return String(clean.prefix(40)) + (end.isEmpty || end.utf8.count > 20 ? "" : "." + end)
  }

  // MARK: A comment's files

  public func add(_ files: [Picked], toCommentOn task: String) {
    // While one is on its way they wait for the next.
    comments[task, default: CommentFiles()].files += files
    comments[task]?.problem = nil
  }

  public func remove(_ file: Picked, fromCommentOn task: String) {
    guard let held = comments[task], !held.sending else { return }
    let left = held.files.filter { $0.id != file.id }
    comments[task] = left.isEmpty ? nil : CommentFiles(files: left)
    drop([file])
  }

  /// Sends the comment with its files: nobody sees it before they're there. The files stay until
  /// it's written; true once it is.
  public func comment(on task: String, _ body: String) async -> Bool {
    guard let held = comments[task], !held.files.isEmpty, !held.sending else { return false }
    let transfer = UUID().uuidString
    comments[task] = CommentFiles(files: held.files, transfer: transfer)
    tellBusy()
    defer { tellBusy() }
    let end: JSON = await withCheckedContinuation { waiter in
      waiting[transfer] = waiter
      let taken = send([
        "event": "comment", "taskId": .string(task), "transfer": .string(transfer),
        "body": .string(body),
        "files": .array(
          held.files.map {
            [
              "source": .string($0.id), "size": .int($0.size), "name": .string($0.name),
              "kind": .string($0.type),
            ]
          }),
      ])
      if !taken { settle(transfer, ["outcome": "failed", "code": "not_open"]) }
    }
    // By its transfer: the task may have moved to another id. Closed meanwhile: they went with the profile.
    guard let (task, now) = comments.first(where: { $0.value.transfer == transfer }) else { return false }
    if end["outcome"] == "commented" {
      let sent = Set(held.files.map(\.id))
      let later = now.files.filter { !sent.contains($0.id) }
      comments[task] = later.isEmpty ? nil : CommentFiles(files: later)
      drop(held.files)
      return true
    }
    let code = end["code"]?.string ?? "failed"
    comments[task] = CommentFiles(files: now.files, problem: code == "cancelled" ? nil : code)
    return false
  }

  public func cancelComment(on task: String) {
    guard let transfer = comments[task]?.transfer else { return }
    _ = send(["event": "cancel", "transfer": .string(transfer)])
  }

  // MARK: A task that moved

  /// Its files, picked or on their way while it had an earlier id, are at the one it has now.
  // @feature:comments.add
  // @feature:tasks.move
  public func follow(_ card: TaskCard) { follow(card.id, from: card.former ?? []) }

  /// There's something for `follow` to take along: also what a camera or picker opened before the
  /// move brings only after it.
  public func left(for card: TaskCard) -> Bool { left(by: card.former ?? [], to: card.id) }

  func left(by former: [String], to task: String) -> Bool {
    former.contains { from in
      goes(from, to: task) || problems[from] != nil || uploads.contains { $0.item == from }
    }
  }

  /// A comment on its way can't change, and nothing is added to it.
  private func goes(_ from: String, to task: String) -> Bool {
    guard let went = comments[from] else { return false }
    guard let here = comments[task] else { return true }
    return !went.sending && !here.sending
  }

  /// `former`: the newest first, so that the earliest files are first in the end.
  func follow(_ task: String, from former: [String]) {
    for from in former {
      if goes(from, to: task), let went = comments.removeValue(forKey: from) {
        if let here = comments[task] {
          comments[task] = CommentFiles(files: went.files + here.files, problem: went.problem ?? here.problem)
        } else {
          comments[task] = went
        }
      }
      for i in uploads.indices where uploads[i].item == from { uploads[i].item = task }
      for i in brought.indices where brought[i].item == from { brought[i].item = task }
      if let problem = problems.removeValue(forKey: from), problems[task] == nil { problems[task] = problem }
    }
  }

  // MARK: A backup's

  /// Sends an event of `transfer`'s and waits for its end.
  func run(_ transfer: String, _ event: [String: JSON]) async -> JSON {
    await withCheckedContinuation { waiter in
      waiting[transfer] = waiter
      var event = event
      event["transfer"] = .string(transfer)
      if !send(event) { settle(transfer, ["outcome": "failed", "code": "not_open"]) }
    }
  }

  // MARK: The core's notes

  func sent(_ transfer: String, _ share: Double) {
    change(transfer) { $0.share = share }
    // One transfer sends them one after the other: the share is of all.
    if let task = comments.first(where: { $0.value.transfer == transfer })?.key {
      comments[task]?.share = max(comments[task]?.share ?? 0, share)
    }
  }

  /// A flow ended.
  func ended(_ call: JSON, _ result: JSON) {
    guard let transfer = call["transfer"]?.string, call["call"] != "cancel" else { return }
    onEnded?(
      [transfer + ".plain"] + uploads.filter { $0.id == transfer }.map(\.file.id)
        + comments.values.filter { $0.transfer == transfer }.flatMap(\.files).map(\.id))
    settle(transfer, result)
    guard let upload = uploads.first(where: { $0.id == transfer }) else { return }
    let code = result["code"]?.string
    if result["outcome"] == "replaced", let old = upload.replaces { successors[old] = result["id"]?.string }
    if result["outcome"] == "attached" || result["outcome"] == "replaced" || code == "cancelled" {
      uploads.removeAll { $0.id == transfer }
      drop([upload.file])
    } else {
      change(transfer) { $0.problem = code ?? "failed" }
    }
    tellBusy()
  }

  /// The core is gone (signed out): nothing under way will end.
  func forget() {
    forgotten = true
    texts.forget()
    let left = waiting
    waiting = [:]
    uploads = []
    brought = []
    comments = [:]
    problems = [:]
    tellBusy()
    for waiter in left.values { waiter.resume(returning: ["outcome": "failed", "code": "cancelled"]) }
  }

  private func settle(_ transfer: String, _ end: JSON) {
    waiting.removeValue(forKey: transfer)?.resume(returning: end)
  }

  private func change(_ transfer: String, _ edit: (inout Upload) -> Void) {
    guard let i = uploads.firstIndex(where: { $0.id == transfer }) else { return }
    edit(&uploads[i])
  }
}
