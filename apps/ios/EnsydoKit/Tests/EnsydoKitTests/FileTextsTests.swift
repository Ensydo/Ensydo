import Foundation
import Testing

@testable import EnsydoKit

/// Reads what the tests write: a "PDF" is its pages, split by form feeds, a page that starts with
/// "~" a scan of the rest; a "picture" its words.
private final class Reader: FileReader, @unchecked Sendable {
  struct Pages: PdfPages {
    let pages: [String]
    var scans = true
    var count: Int { pages.count }
    func text(_ page: Int) -> String { pages[page].hasPrefix("~") ? "" : pages[page] }
    func scan(_ page: Int) -> String? { scans ? String(pages[page].drop { $0 == "~" }) : nil }
  }
  private let lock = NSLock()
  private var seen: [String] = []
  var read: [String] { lock.withLock { seen } }

  func pdf(_ data: Data) -> (any PdfPages)? {
    let text = String(decoding: data, as: UTF8.self)
    lock.withLock { seen.append(text) }
    return Pages(pages: text.components(separatedBy: "\u{0C}"))
  }
  func words(picture data: Data) -> String? {
    let text = String(decoding: data, as: UTF8.self)
    lock.withLock { seen.append(text) }
    return text == "broken" ? nil : text
  }
}

// @feature:attachments.text-search
struct WordsTests {
  private func pdf(_ pages: String..., scans: Bool = true, scanning: Bool = true) -> Words {
    Words(of: Reader.Pages(pages: pages, scans: scans), scanning: scanning)
  }

  @Test func aPdfsPagesKeepTheirOrder() {
    let mixed = pdf("The first page has its own text", "~a scanned receipt", "The third has its own too")
    #expect(mixed.text == "The first page has its own text\n\na scanned receipt\n\nThe third has its own too")
    #expect(mixed.whole)
  }

  @Test func scannedPagesAreLeftForLater() {
    let own = pdf("The first page has its own text", "~a scanned receipt", scanning: false)
    #expect(own.text == "The first page has its own text")
    #expect(!own.whole)
    #expect(pdf("The first page has its own text", scanning: false).whole)
    #expect(!pdf("~a scanned receipt", scans: false).whole)
  }

  @Test func aLongPdfIsReadUntilItsEnough() {
    let page = String(repeating: "ä", count: 10_000)
    let long = pdf(page, page, page, "~never read")
    #expect(long.text == page + "\n\n" + page)
    // A scan gets the room that's left, cut between two characters.
    let cut = pdf(page, "~" + page)
    #expect(cut.text.utf8.count <= Words.enough)
    #expect(!cut.text.contains("\u{FFFD}"))
  }

  @Test func onlyTheStartOfATextFile() {
    #expect(Words.start(of: Data([0xEF, 0xBB, 0xBF]) + Data("Grüße".utf8)) == "Grüße")
    #expect(Words.start(of: Data([80, 75, 0, 4])) == "")
    let long = Words.start(of: Data(("a" + String(repeating: "ü", count: 40_000)).utf8))
    #expect(long.utf8.count == Words.enough * 2 - 1)
    #expect(long.last == "ü")
  }

  @Test func aDrawingsWords() {
    let scene = """
      {"type":"excalidraw","elements":[{"type":"text","text":" Sofa here "},{"type":"arrow","text":7},
      {"type":"text","text":"gone","isDeleted":true},null,{"type":"text","text":"Lamp"}],"files":{}}
      """
    #expect(Words.drawn(Data(scene.utf8)) == "Sofa here\nLamp")
    #expect(Words.drawn(Data("no drawing".utf8)) == "")
  }

  @Test func whatAFileSaysIsInNoLog() {
    #expect("\(Words("secret", whole: true))" == "Words")
  }
}

extension SessionTests {
  /// Attaches it to a new task and gives that one's card.
  private func attached(_ s: Session, _ words: String, name: String, type: String) async throws -> TaskCard {
    let inbox = try #require(try await screen(s, .browse, as: Browse.self) { $0.inbox != nil }.inbox)
    await s.add("Task of \(name)", from: .other)
    let list = try await screen(s, .list(inbox.id), as: ListScreen.self) {
      $0.parts.flatMap(\.rows).contains { $0.task.title == "Task of \(name)" }
    }
    let task = try #require(list.parts.flatMap(\.rows).first { $0.task.title == "Task of \(name)" }).task.id
    let file = try #require(await s.files.take(Data(words.utf8), name: name, type: type))
    s.files.attach([file], to: task)
    return try await screen(s, .task(task), as: TaskCard.self) { !$0.attachments.isEmpty }
  }

  private func found(_ s: Session, _ words: String) async throws -> [String] {
    try await screen(s, .search(words), as: SearchResults.self) { !$0.tasks.isEmpty }.tasks.map(\.row.title)
  }

  // @feature:attachments.text-search
  @Test func searchFindsTheWordsInFiles() async throws {
    let s = try await started()
    let reader = Reader()
    let text = try await attached(s, "The plumber is called Quimby", name: "a.txt", type: "text/plain")
    #expect(text.attachments.first?.unread == .text)
    let pdf = try await attached(
      s, "A bill with its own text, zucchini\u{0C}~scanned rhubarb", name: "b.pdf", type: "application/pdf")
    let picture = try await attached(s, "a sign saying marzipan", name: "c.png", type: "image/png")
    #expect(picture.attachments.first?.unread == .ocr)
    for card in [text, pdf, picture, text] { s.files.read(card, by: reader, sparing: false) }

    #expect(try await found(s, "quimby") == ["Task of a.txt"])
    #expect(try await found(s, "zucchini") == ["Task of b.pdf"])
    #expect(try await found(s, "rhubarb") == ["Task of b.pdf"])
    #expect(try await found(s, "marzipan") == ["Task of c.png"])
    for id in [text.id, pdf.id, picture.id] {
      let card = try await screen(s, .task(id), as: TaskCard.self) { $0.attachments.first?.unread == nil }
      #expect(card.attachments.first?.unread == nil)
    }
    // Nothing of them is left lying open.
    let open = try FileManager.default.contentsOfDirectory(atPath: s.files.folder.path)
    #expect(open.filter { UUID(uuidString: $0) != nil }.isEmpty)
  }

  // @feature:attachments.text-search
  @Test func aPictureThatCantBeReadIsTriedTwice() async throws {
    let s = try await started()
    let card = try await attached(s, "broken", name: "c.png", type: "image/png")
    let id = try #require(card.attachments.first?.id)
    let kept = try #require(UserDefaults(suiteName: "tries-\(UUID().uuidString)"))
    let reader = Reader()
    for run in 1...3 {
      let texts = FileTexts(settle: .zero, kept: kept)
      texts.read(card.attachments, of: card.id, by: reader, sparing: false, s.files)
      let times = min(run, 2)
      await until { reader.read.count == times && FileTexts.Tries(kept: kept).count(id) == times }
      try await Task.sleep(for: .milliseconds(100))
      #expect(reader.read.count == times)
    }
    // Still for another device to read.
    let now = try await screen(s, .task(card.id), as: TaskCard.self)
    #expect(now.attachments.first?.unread == .ocr)
  }
}
