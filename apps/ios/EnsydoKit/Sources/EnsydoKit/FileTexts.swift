import Foundation

/// What reads PDFs and pictures: the platform's readers, which this kit has none of. Called off the
/// main thread, one file at a time.
public protocol FileReader: Sendable {
  /// Nil when it isn't a PDF.
  func pdf(_ data: Data) -> (any PdfPages)?
  /// The words in a picture; nil when it couldn't be read here.
  func words(picture data: Data) -> String?
}

/// A PDF opened by a `FileReader`.
public protocol PdfPages {
  var count: Int { get }
  /// A page's own text.
  func text(_ page: Int) -> String
  /// The words a page shows, read as a picture; nil when that failed.
  func scan(_ page: Int) -> String?
}

/// Reads what's in the attachments, for search: those of a shown card the core calls `unread` (only
/// where the user may write) are opened, read and deleted here, one after the other, and their text
/// goes to the core, which keeps it with the task, encrypted as the rest of it is. Each once per
/// run; one that can't be had now (offline) again when its card shows the next time.
// @feature:attachments.text-search
@MainActor final class FileTexts {
  private struct Waiting {
    let file: Attachment
    let item: String
    let reader: any FileReader
    /// Large ones wait: the network costs by the byte.
    let sparing: Bool
  }

  private var asked: Set<String> = []
  private var line: [Waiting] = []
  private var going: Task<Void, Never>?
  private let settle: Duration
  private let tries: Tries

  init(settle: Duration = .seconds(1), kept: UserDefaults = .standard) {
    self.settle = settle
    tries = Tries(kept: kept)
  }

  func read(_ shown: [Attachment], of item: String, by reader: any FileReader, sparing: Bool, _ files: Files) {
    for file in shown where file.unread != nil && asked.insert(file.id).inserted {
      line.append(Waiting(file: file, item: item, reader: reader, sparing: sparing))
    }
    guard going == nil, !line.isEmpty else { return }
    going = Task { [weak self, weak files, settle] in
      // The card opens first.
      try? await Task.sleep(for: settle)
      while !Task.isCancelled, let self, let files, !self.line.isEmpty {
        let next = self.line.removeFirst()
        let done = await self.read(next, files)
        if !done, !Task.isCancelled { self.asked.remove(next.file.id) }
      }
      if !Task.isCancelled { self?.going = nil }
    }
  }

  /// The profile is closed: nothing of it is read any more.
  func forget() {
    going?.cancel()
    going = nil
    line = []
    asked = []
  }

  /// False when it should be tried again later.
  private func read(_ next: Waiting, _ files: Files) async -> Bool {
    let (file, item, reader) = (next.file, next.item, next.reader)
    if next.sparing, (file.size ?? 0) > Self.sparingMost { return false }
    let native = file.kind == .pdf || file.kind == .image
    if native, tries.count(file.id) >= Tries.most { return true }
    let data: Data
    switch await files.fetch(file, of: item) {
    case .failed(let code): return code == "corrupt" || code == "not_found"
    case .opened(let opened):
      let got = await Task.detached(priority: .utility) { try? Data(contentsOf: opened.url) }.value
      files.close(opened)
      // The phone was locked meanwhile: that says nothing about the file.
      guard let got else { return false }
      data = got
    }
    guard !Task.isCancelled else { return false }
    // Before the platform's reader starts: a file that ends the app isn't tried for ever.
    if native { tries.start(file.id) }
    let kind = file.kind
    if kind == .pdf, file.unread == .text {
      // Searchable at once, whatever its scanned pages take.
      let own = await Self.off { reader.pdf(data).map { Words(of: $0, scanning: false) } ?? Words("", whole: true) }
      guard !Task.isCancelled else { return false }
      write(own, file.id, item, files)
      if own.whole {
        tries.done(file.id)
        return true
      }
    }
    let words = await Self.off { () -> Words? in
      switch kind {
      case .text: Words(Words.start(of: data), whole: false)
      case .drawing: Words(Words.drawn(data), whole: false)
      case .pdf: reader.pdf(data).map { Words(of: $0, scanning: true) } ?? Words("", whole: true)
      case .image: reader.words(picture: data).map { Words($0, whole: true) }
      default: nil
      }
    }
    guard !Task.isCancelled else { return false }
    if let words { write(words, file.id, item, files) }
    // One that couldn't be read is left to the user's other devices, after another try in the next run.
    if native, words?.whole == true { tries.done(file.id) }
    return true
  }

  private func write(_ words: Words, _ id: String, _ item: String, _ files: Files) {
    files.note(words.text, whole: words.whole, of: id, on: item)
  }

  /// On a thread of its own: a picture can take seconds.
  private nonisolated static func off<T: Sendable>(_ work: @escaping @Sendable () -> T) async -> T {
    await withCheckedContinuation { done in
      DispatchQueue.global(qos: .utility).async { done.resume(returning: work()) }
    }
  }

  /// The largest file fetched on a network that costs by the byte.
  private static let sparingMost: Int64 = 5_000_000

  /// How often a file was started to be read and never done, on the device.
  @MainActor struct Tries {
    static let most = 2
    static let key = "unread files"
    let kept: UserDefaults

    private var all: [String: Int] { kept.dictionary(forKey: Self.key) as? [String: Int] ?? [:] }
    func count(_ id: String) -> Int { all[id] ?? 0 }
    func start(_ id: String) { kept.set(all.merging([id: 1], uniquingKeysWith: +), forKey: Self.key) }
    func done(_ id: String) { kept.set(all.filter { $0.key != id }, forKey: Self.key) }
  }
}

/// What a file says. Content: never in a log.
struct Words: Sendable, CustomStringConvertible {
  let text: String
  /// Reading its pictures would find nothing more.
  let whole: Bool
  var description: String { "Words" }

  init(_ text: String, whole: Bool) { (self.text, self.whole) = (text, whole) }

  /// The most the core keeps of a file, in bytes: no need to read on.
  static let enough = 24 * 1024
  /// A page with less text than this is a scan or a picture.
  private static let scannedBelow = 20
  /// The most scanned pages read of one PDF: each takes its time.
  static let scans = 10
  private static let gap = "\n\n"

  /// A PDF's pages in their order: their own text first, then, `scanning`, what those with next to
  /// none show, while there's room.
  init(of pdf: any PdfPages, scanning: Bool) {
    var found: [Int: String] = [:]
    var scanned: [Int] = []
    var room = Self.enough
    func keep(_ page: Int, _ words: String) {
      if words.isEmpty { return }
      found[page] = words
      room -= words.utf8.count + Self.gap.utf8.count
    }
    var page = 0
    while page < pdf.count, room > 0 {
      let own = pdf.text(page).trimmingCharacters(in: .whitespacesAndNewlines)
      // The little a scanned page has of its own (a page number) is likely in its picture too.
      if own.lazy.filter({ !$0.isWhitespace }).count < Self.scannedBelow {
        scanned.append(page)
      } else {
        keep(page, own)
      }
      page += 1
    }
    var whole = scanning || scanned.isEmpty
    if scanning {
      for page in scanned.prefix(Self.scans) where room > 0 {
        guard let read = pdf.scan(page) else {
          whole = false
          break
        }
        // No more than fits: the core cuts the end, which may be another page's own text.
        keep(page, Self.cut(read.trimmingCharacters(in: .whitespacesAndNewlines), to: room))
      }
    }
    self.init(found.sorted { $0.key < $1.key }.map(\.value).joined(separator: Self.gap), whole: whole)
  }

  private static func cut(_ text: String, to bytes: Int) -> String {
    text.utf8.count <= bytes ? text : read(text.utf8.prefix(bytes))
  }

  /// A character cut in half at the end goes.
  private static func read(_ bytes: some Collection<UInt8>) -> String {
    var text = String(decoding: bytes, as: UTF8.self)
    while text.unicodeScalars.last == "\u{FFFD}" { text.unicodeScalars.removeLast() }
    return text
  }

  /// The start of a text file; "" for one that turns out binary.
  static func start(of data: Data) -> String {
    var bytes = data.prefix(enough * 2)
    if bytes.starts(with: [0xEF, 0xBB, 0xBF]) { bytes = bytes.dropFirst(3) }
    return bytes.contains(0) ? "" : read(bytes)
  }

  /// The words in a drawing (an Excalidraw scene), in the order drawn, one text per line.
  static func drawn(_ data: Data) -> String {
    struct Scene: Decodable { let elements: [Element] }
    struct Element: Decodable {
      enum Key: CodingKey { case type, text, isDeleted }
      let words: String?
      init(from decoder: any Decoder) {
        let its = try? decoder.container(keyedBy: Key.self)
        let gone = (try? its?.decode(Bool.self, forKey: .isDeleted)) ?? false
        let text = (try? its?.decode(String.self, forKey: .type)) == "text" && !gone
          ? try? its?.decode(String.self, forKey: .text) : nil
        words = text?.trimmingCharacters(in: .whitespacesAndNewlines)
      }
    }
    let scene = try? JSONDecoder().decode(Scene.self, from: data)
    return (scene?.elements ?? []).compactMap(\.words).filter { !$0.isEmpty }.joined(separator: "\n")
  }
}
