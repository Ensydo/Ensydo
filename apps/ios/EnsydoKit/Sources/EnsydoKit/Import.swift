import Foundation
import Observation

/// Where tasks can come from.
public enum ImportSource: String, CaseIterable, Identifiable, Sendable {
  case ticktick, google, keep, todoist, ics, pasted
  public var id: Self { self }
}

/// What an import does with a list of a file.
public enum ListChoice: String, CaseIterable, Sendable { case keep, omit, archive }

/// What the files picked hold, as the core reads them.
public struct FoundInFile: Hashable, Sendable, Decodable {
  public struct List: Hashable, Sendable, Decodable {
    /// Without its emoji, which is its `icon`.
    public let name: String
    public let icon: String?
    public let folder: String?
    public let archived: Bool
    public let tasks: Int
  }
  /// A folder or list whose name one here has.
  public struct Clash: Hashable, Sendable, Decodable, Identifiable {
    public let key: String
    public let name: String
    /// `folder`, `list`
    public let kind: String
    /// The file's lists it's about.
    public let lists: [Int]
    public var id: String { key }
  }
  public struct Problem: Hashable, Sendable, Decodable {
    public let file: String
    /// `notIt`, `noTasks`
    public let error: String
  }
  /// The lists of one folder, in the file's order; without a name, those in none.
  public struct Folder: Hashable, Sendable, Identifiable {
    public let name: String?
    public var lists: [Int]
    public var id: String? { name }
  }
  public let lists: [List]
  public let tasks: Int
  public let clashes: [Clash]
  public let errors: [Problem]

  public var folders: [Folder] {
    var out: [Folder] = []
    for (i, list) in lists.enumerated() {
      let name = list.folder.flatMap { $0.isEmpty ? nil : $0 }
      if let at = out.firstIndex(where: { $0.name == name }) { out[at].lists.append(i) } else {
        out.append(Folder(name: name, lists: [i]))
      }
    }
    return out
  }
}

/// What a Todoist account holds.
public struct FoundInTodoist: Hashable, Sendable, Decodable {
  public struct Clash: Hashable, Sendable, Decodable, Identifiable {
    public let key: String
    public let name: String
    public var id: String { key }
  }
  public let lists: Int
  public let tasks: Int
  public let clashes: [Clash]
}

/// What a Takeout holds of Google Keep (the core's `KeepPreview`).
public struct FoundInKeep: Hashable, Sendable, Decodable {
  /// Notes, or parts of them, that can't come in: why, how many, and the first few by name.
  public struct Left: Hashable, Sendable, Decodable {
    public let why: String
    public let count: Int
    public let names: [String]
  }
  public let notes: Int
  public let checklists: Int
  public let archived: Int
  public let labels: Int
  public let pictures: Int
  public let files: Int
  public let left: [Left]
  public var count: Int { notes + checklists }
}

/// A picture to put on a note that's here now (the core's `KeepAttach`): at `entry` in the zip.
struct KeepAttach: Hashable, Sendable, Decodable {
  let item: String
  let entry: String
  let name: String
  let kind: String
  let addedAt: String
}

/// What pasted text reads as.
public struct PastedTasks: Hashable, Sendable, Decodable {
  public struct Start: Hashable, Sendable, Decodable {
    public let date: String
    /// From today.
    public let days: Int
    public let thisYear: Bool
    public let time: String?
  }
  public struct Row: Hashable, Sendable, Decodable {
    public let title: String
    public let depth: Int
    /// On the first task of each section.
    public let section: String?
    public let done: Bool
    public let start: Start?
    public let tags: [String]
    public let priority: Int
  }
  public struct Target: Hashable, Sendable, Decodable, Identifiable {
    public let id: String
    public let name: String
  }
  /// The text's heading.
  public let title: String?
  public let count: Int
  public let sections: Int
  public let rows: [Row]
  /// The lists here it can go into.
  public let lists: [Target]
}

/// Bringing tasks along from other apps: what was picked, read or pasted, what the core finds in it,
/// what the user chooses, and the import under way, which goes on when its page closes. One for the
/// session.
@MainActor
@Observable
public final class Importer {
  public struct Running: Hashable, Sendable {
    public let source: ImportSource
    public fileprivate(set) var done: Int
    public fileprivate(set) var total: Int
    /// The notes are here: it counts their pictures and files now.
    public fileprivate(set) var files = false
  }
  public struct Ended: Hashable, Sendable {
    public let source: ImportSource
    public let lists: Int
    public let tasks: Int
    /// Why it stopped; what was imported so far stays.
    public let error: String?
    /// The list pasted tasks went into.
    public let into: String?
    /// Of Google Keep: notes that were here already, and the pictures and files that go up behind
    /// and that couldn't be kept.
    public fileprivate(set) var already = 0
    public fileprivate(set) var coming = 0
    public fileprivate(set) var filesFailed = 0
    /// The list to open.
    public fileprivate(set) var list: String?
  }
  /// Google Keep's page.
  public struct Keep: Hashable, Sendable {
    public fileprivate(set) var reading = false
    /// The files without a note in them, by name.
    public fileprivate(set) var not: [String] = []
    public fileprivate(set) var found: FoundInKeep?
    /// Its notes were sent to come in: only what stays out is still shown.
    public fileprivate(set) var sent = false
  }
  /// The files' page.
  public struct Picked: Hashable, Sendable {
    public let source: ImportSource
    public fileprivate(set) var reading = false
    public fileprivate(set) var found: FoundInFile?
    /// One for each list found.
    public fileprivate(set) var choices: [ListChoice] = []
    /// The clashes to add to the one here instead of keeping both.
    public fileprivate(set) var merge: Set<String> = []

    /// Those to ask about now: a list's while one of its is kept (an archived one is always its
    /// own), a folder's while one of its lists comes along.
    public var clashes: [FoundInFile.Clash] {
      (found?.clashes ?? []).filter { clash in
        clash.lists.contains { i in
          guard choices.indices.contains(i) else { return false }
          return clash.kind == "folder" ? choices[i] != .omit : choices[i] == .keep
        }
      }
    }
    /// So many tasks come along.
    public var tasks: Int {
      zip(found?.lists ?? [], choices).reduce(0) { $0 + ($1.1 == .omit ? 0 : $1.0.tasks) }
    }
    public var any: Bool { choices.contains { $0 != .omit } }
  }
  public enum TodoistProblem: Hashable, Sendable { case refused, status(Int), unreachable }

  public private(set) var running: Running?
  public private(set) var ended: Ended?
  public private(set) var picked: Picked?
  public private(set) var keep = Keep()
  /// The last import from Google Keep didn't finish: the app was ended, or it stopped, before all of
  /// it was here.
  public private(set) var keepCutOff = false
  public private(set) var text = ""
  public private(set) var pasted: PastedTasks?
  public private(set) var readingTodoist = false
  public private(set) var todoist: FoundInTodoist?
  public private(set) var todoistProblem: TodoistProblem?
  /// Todoist's clashes to add to the list here instead of keeping both.
  public private(set) var todoistMerge: Set<String> = []

  /// What the core's readers can be asked, as the driver's methods.
  enum Reader: Sendable { case file, pasted, todoist, keep }

  /// Of the files found, as the event sends them again; dropped once imported.
  @ObservationIgnored private var files: JSON = []
  /// The Takeout read, whose zips are open as long as it's here, and what the event sends of it.
  @ObservationIgnored private var takeout: (KeepTakeout, JSON)?
  /// The account read, likewise.
  @ObservationIgnored private var account: JSON?
  /// Counts what was picked, typed and read: what an earlier one finds is dropped.
  @ObservationIgnored private var picks = 0
  @ObservationIgnored private var reads = 0
  /// Counts the sessions' ends: nothing of the last one comes in afterwards.
  @ObservationIgnored private var life = 0
  @ObservationIgnored private var previewing: Task<Void, Never>?

  @ObservationIgnored private let now: @MainActor () -> JSON
  @ObservationIgnored private let read: @MainActor (Reader, JSON) async -> Data?
  /// With the call that answers it.
  @ObservationIgnored private let start: @MainActor (JSON, String) async -> Note
  /// `Files.bring`.
  typealias Bring = @MainActor (
    [KeepAttach], @escaping @Sendable (String, URL) throws -> Void, (Int) -> Void
  ) async -> Int
  @ObservationIgnored private let bring: Bring
  /// The file that's there while one from Google Keep is under way, so it's still known after the app
  /// was ended: among the account's taken files, so it goes with them.
  @ObservationIgnored private let keepOpen: @MainActor () -> URL?
  /// An import went through.
  @ObservationIgnored private let imported: () -> Void
  @ObservationIgnored private let ask: Todoist.Ask

  init(
    now: @escaping @MainActor () -> JSON, read: @escaping @MainActor (Reader, JSON) async -> Data?,
    start: @escaping @MainActor (JSON, String) async -> Note, bring: @escaping Bring,
    keepOpen: @escaping @MainActor () -> URL? = { nil }, imported: @escaping () -> Void,
    ask: @escaping Todoist.Ask = Todoist.online
  ) {
    (self.now, self.read, self.start, self.imported, self.ask) = (now, read, start, imported, ask)
    (self.bring, self.keepOpen) = (bring, keepOpen)
  }

  /// The session closed.
  func forget() {
    life += 1
    picks += 1
    reads += 1
    previewing?.cancel()
    (running, ended, picked, pasted) = (nil, nil, nil, nil)
    (text, readingTodoist, todoist, todoistProblem) = ("", false, nil, nil)
    (files, account, todoistMerge) = ([], nil, [])
    (takeout, keep, keepCutOff) = (nil, Keep(), false)
  }

  private func found<T: Decodable & Sendable>(_ reader: Reader, _ input: JSON) async -> T? {
    guard let data = await read(reader, input) else { return nil }
    return await Task.detached { try? JSONDecoder().decode(T.self, from: data) }.value
  }

  private func clear(_ source: ImportSource) {
    if ended?.source == source { ended = nil }
  }

  // MARK: Files

  /// A file source's page is on show: another's is put away.
  public func show(_ source: ImportSource) {
    guard picked?.source != source else { return }
    picks += 1
    files = []
    picked = Picked(source: source)
  }

  /// Reads the files picked and what they hold.
  // @feature:import.ticktick
  // @feature:import.google-tasks
  // @feature:import.ics
  public func open(_ urls: [URL], _ source: ImportSource) async {
    guard !urls.isEmpty else { return }
    picks += 1
    let pick = picks
    files = []
    picked = Picked(source: source, reading: true)
    clear(source)
    let texts = await Task.detached(priority: .userInitiated) {
      ImportFiles.texts(urls, source)
    }.value
    let found: FoundInFile? = await found(
      .file, ["source": .string(source.rawValue), "files": texts, "now": now()])
    guard pick == picks else { return }
    let lists = found?.lists ?? []
    if !lists.isEmpty { files = texts }
    picked = Picked(
      source: source, found: found, choices: lists.map { $0.archived ? .archive : .keep })
  }

  public func choose(_ choice: ListChoice, for list: Int) {
    guard picked?.choices.indices.contains(list) == true else { return }
    picked?.choices[list] = choice
  }

  // @feature:import.merge-choice
  public func merge(_ key: String, _ on: Bool) {
    if on { picked?.merge.insert(key) } else { picked?.merge.remove(key) }
  }

  /// `personal`: the name of the area made first when a folder makes one.
  public func importFiles(personal: String) async {
    guard running == nil, let page = picked, page.found != nil, page.any else { return }
    let event: JSON = [
      "feature": "import", "event": "file", "now": now(), "source": .string(page.source.rawValue),
      "files": files, "choices": .array(page.choices.map { .string($0.rawValue) }),
      "merge": .array(page.merge.sorted().map(JSON.string)), "personalName": .string(personal),
    ]
    files = []
    picked = Picked(source: page.source)
    await run(event, page.source, total: page.tasks)
  }

  // MARK: Google Keep

  /// Reads the Takeout picked, as one zip or several, or the notes' files taken out of it.
  // @feature:import.google-keep
  public func openKeep(_ urls: [URL], _ words: KeepWords) async {
    guard !urls.isEmpty else { return }
    picks += 1
    let pick = picks
    takeout = nil
    keep = Keep(reading: true)
    clear(.keep)
    let (read, input) = await Task.detached(priority: .userInitiated) {
      let read = KeepTakeout(urls)
      return (read, read.input(words))
    }.value
    guard pick == picks else { return }
    let found: FoundInKeep? = await found(.keep, input)
    guard pick == picks else { return }
    if found != nil { takeout = (read, input) }
    keep = Keep(not: found == nil ? urls.map(\.lastPathComponent) : read.unread, found: found)
  }

  /// The page is gone: a Takeout read and not brought in is closed.
  public func closeKeep() {
    guard keep.reading || takeout != nil else { return }
    picks += 1
    (takeout, keep) = (nil, Keep())
  }

  /// Google Keep's page is on screen: says whether the last import was cut off.
  public func lookForCutOff() {
    guard running == nil else { return }
    keepCutOff = keepOpen().map { FileManager.default.fileExists(atPath: $0.path) } ?? false
  }

  /// Brings the notes in, then keeps their pictures and files here, which go up behind.
  public func importKeep() async {
    guard running == nil, let (takeout, input) = takeout, let found = keep.found, found.count > 0
    else { return }
    self.takeout = nil
    keep.sent = true
    let mine = life
    ended = nil
    running = Running(source: .keep, done: 0, total: found.count)
    let open = keepOpen()
    keepCutOff = false
    if let open {
      try? FileManager.default.createDirectory(
        at: open.deletingLastPathComponent(), withIntermediateDirectories: true)
      try? Data().write(to: open)
    }
    let end = await start(
      ["feature": "import", "event": "keep", "now": now(), "input": input], "keep")
    guard mine == life else { return }
    guard case .done(let call, let error) = end else {
      running = nil
      return
    }
    // What came in before it stopped has its pictures too.
    let attach = (call["attach"]?.array ?? []).compactMap { one -> KeepAttach? in
      guard let item = one["item"]?.string, let entry = one["entry"]?.string,
        let name = one["name"]?.string, let addedAt = one["addedAt"]?.string
      else { return nil }
      return KeepAttach(
        item: item, entry: entry, name: name, kind: one["kind"]?.string ?? "", addedAt: addedAt)
    }
    var failed = 0
    if !attach.isEmpty {
      running = Running(source: .keep, done: 0, total: attach.count, files: true)
      failed = await bring(attach, { try takeout.write($0, to: $1) }) { [self] in
        running?.done = $0
      }
      guard mine == life else { return }
    }
    running = nil
    ended = Ended(
      source: .keep, lists: Int(call["lists"]?.int ?? 0), tasks: Int(call["notes"]?.int ?? 0),
      error: error, into: nil, already: Int(call["already"]?.int ?? 0),
      coming: attach.count - failed, filesFailed: failed, list: call["list"]?.string)
    if let open {
      if error == nil { try? FileManager.default.removeItem(at: open) } else { keepCutOff = true }
    }
    if error == nil { imported() }
  }

  // MARK: Pasted text

  /// The text as it's typed; what it reads as follows a moment later.
  // @feature:import.text
  public func type(_ text: String) {
    guard text != self.text else { return }
    self.text = text
    clear(.pasted)
    previewing?.cancel()
    if text.allSatisfy(\.isWhitespace) {
      pasted = nil
      return
    }
    previewing = Task {
      try? await Task.sleep(for: .milliseconds(150))
      if Task.isCancelled { return }
      let next: PastedTasks? = await found(.pasted, ["text": .string(text), "now": now()])
      if !Task.isCancelled { pasted = next }
    }
  }

  /// Into the list `target`, else into a new one of this name; `into`: what the end calls it.
  public func importPasted(target: String?, name: String, into: String) async {
    guard running == nil, let pasted, pasted.count > 0 else { return }
    let sent = text
    let event: JSON = [
      "feature": "import", "event": "pasted", "now": now(), "text": .string(sent),
      "target": JSON(target), "name": .string(name),
    ]
    // Kept when it failed, to try again, or when it was changed meanwhile.
    if await run(event, .pasted, total: pasted.count, into: into), text == sent {
      previewing?.cancel()
      text = ""
      self.pasted = nil
    }
  }

  // MARK: Todoist

  /// Reads the account the token opens. The token is used for this and kept nowhere. True: it was
  /// read, so the field can be emptied.
  // @feature:import.todoist
  public func readTodoist(token: String) async -> Bool {
    guard !readingTodoist else { return false }
    reads += 1
    let mine = reads
    readingTodoist = true
    (todoist, todoistProblem, account, todoistMerge) = (nil, nil, nil, [])
    clear(.todoist)
    let at = now()
    let time = Date(timeIntervalSince1970: Double(at.int ?? 0) / 1000)
    let ask = ask
    var problem: TodoistProblem?
    var data: JSON?
    do {
      data = try await Task.detached(priority: .userInitiated) {
        try await Todoist.read(token: token, now: time, ask: ask)
      }.value
    } catch Todoist.Failure.refused { problem = .refused } catch Todoist.Failure.status(let s) {
      problem = .status(s)
    } catch { problem = .unreachable }
    var found: FoundInTodoist?
    if let data { found = await self.found(.todoist, ["data": data, "now": at]) }
    guard mine == reads else { return false }
    readingTodoist = false
    todoistProblem = problem ?? (found == nil ? .unreachable : nil)
    todoist = found
    account = found == nil ? nil : data
    return found != nil
  }

  public func mergeTodoist(_ key: String, _ on: Bool) {
    if on { todoistMerge.insert(key) } else { todoistMerge.remove(key) }
  }

  public func importTodoist() async {
    guard running == nil, let account, let found = todoist else { return }
    let event: JSON = [
      "feature": "import", "event": "todoist", "now": now(), "data": account,
      "merge": .array(todoistMerge.sorted().map(JSON.string)),
    ]
    (self.account, todoist, todoistMerge) = (nil, nil, [])
    await run(event, .todoist, total: found.tasks)
  }

  // MARK: The import

  /// True once it's all here.
  @discardableResult
  private func run(_ event: JSON, _ source: ImportSource, total: Int, into: String? = nil) async
    -> Bool
  {
    let mine = life
    ended = nil
    running = Running(source: source, done: 0, total: total)
    let end = await start(event, "import")
    guard mine == life else { return false }
    running = nil
    guard case .done(let call, let error) = end else { return false }
    ended = Ended(
      source: source, lists: Int(call["lists"]?.int ?? 0), tasks: Int(call["tasks"]?.int ?? 0),
      error: error, into: into)
    if error == nil { imported() }
    return error == nil
  }

  // @feature:import.progress
  func progressed(_ done: Int, of total: Int) {
    guard running?.files != true else { return }
    running?.done = done
    running?.total = total
  }
}

/// The files picked as the texts the core reads. Blocking.
enum ImportFiles {
  /// More than this isn't read: far above any real export, still well within memory.
  static let most = 64 << 20

  /// One that can't be read, or is too long, has no text: the core says it isn't one.
  static func texts(_ urls: [URL], _ source: ImportSource, most: Int = most) -> JSON {
    var left = most
    var out: [JSON] = []
    for url in urls {
      let name = url.lastPathComponent
      let data = contents(url, left)
      var files = [(name: name, data: data ?? Data())]
      if source == .google, let data, LooseZip.isZip(data) {
        // Takeout's names are in the user's language, so the core tells which one is Tasks.
        let inside = try? LooseZip.entries(data, max: most) { $0.lowercased().hasSuffix(".json") }
        files = inside.map { $0.map { ("\(name)/\($0.name)", $0.data) } } ?? []
        if files.isEmpty { files = [(name, Data())] }
      }
      for file in files {
        left -= file.data.count
        out.append([
          "name": .string(file.name), "text": .string(String(decoding: file.data, as: UTF8.self)),
        ])
      }
    }
    return .array(out)
  }

  private static func contents(_ url: URL, _ most: Int) -> Data? {
    #if !os(Linux)
      let scoped = url.startAccessingSecurityScopedResource()
      defer { if scoped { url.stopAccessingSecurityScopedResource() } }
    #endif
    guard let file = try? FileHandle(forReadingFrom: url) else { return nil }
    defer { try? file.close() }
    guard let data = try? file.read(upToCount: Swift.max(0, most) + 1) else { return nil }
    return data.count > most ? nil : data
  }
}
