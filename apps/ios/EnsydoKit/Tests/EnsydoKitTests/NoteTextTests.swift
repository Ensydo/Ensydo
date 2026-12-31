import Foundation
import Testing

@testable import EnsydoKit

// @feature:tasks.description
@Suite struct NoteTextTests {
  private let server = URL(string: "https://x.org")

  private func lines(_ markdown: String) throws -> [NoteText.Line] {
    try #require(NoteText(markdown, server: server)).blocks.compactMap {
      if case .line(let line) = $0 { line } else { nil }
    }
  }

  @Test func aNoteIsReadLineByLine() throws {
    let all = try lines(
      "# Packing\n\n- [ ] Tent\n- [x] Map\n\n1. First\n2. Then\n\n> Ask Ben\n\n```\nlet a = 1\n```\n\n- Bag\n  - Pen")
    #expect(all.map(\.text) == ["Packing", "Tent", "Map", "First", "Then", "Ask Ben", "let a = 1", "Bag", "Pen"])
    #expect(all[0].kind == .heading && all[0].level == 1)
    #expect(
      all.map(\.marker) == [
        .none, .check(false), .check(true), .number(1), .number(2), .none, .none, .bullet, .bullet,
      ])
    #expect(all.map(\.depth) == [0, 1, 1, 1, 1, 0, 0, 1, 2])
    #expect(all.map(\.quote) == [0, 0, 0, 0, 0, 1, 0, 0, 0])
    #expect(all[6].kind == .code)
    #expect(all.map(\.muted) == [false, false, true, false, false, true, false, false, false])
  }

  @Test func aTickChangesNothingElse() throws {
    let note = "Before  we go\n\n* [ ] Tent 🏕️\n* [x] Map\n\n__Bold__ stays"
    let all = try lines(note)
    let tent = try #require(all.first { $0.text.hasPrefix("Tent") })
    let ticked = try #require(NoteText.ticking(tent.path, in: note, server: server))
    #expect(try lines(ticked).map(\.marker) == [.none, .check(true), .check(true), .none])
    #expect(ticked.hasPrefix("Before  we go\n\n") && ticked.hasSuffix("\n\n__Bold__ stays"))
    let back = try #require(NoteText.ticking(tent.path, in: ticked, server: server))
    #expect(try lines(back).map(\.marker) == all.map(\.marker))
  }

  @Test func listsQuotesAndTablesMayFollowEachOther() throws {
    let start = "# Balcony\nTwice a week, *not* at noon.\n- [ ] Tomatoes\n- [x] Basil\n"
    let note =
      start + "> Ask Tom\n\n1. Fill the can\n2. Water\n\n|Plant|Litres|\n|-|-:|\n|Tomatoes|2|\n|Basil|1|\n"
    let all = try lines(note)
    #expect(
      all.map(\.text) == [
        "Balcony", "Twice a week, not at noon.", "Tomatoes", "Basil", "Ask Tom", "Fill the can", "Water",
      ])
    #expect(NoteText(note, server: server)?.blocks.count == 8)
    // The changed list is written anew, as on the web; what's around it stays.
    let ticked = try #require(NoteText.ticking(all[2].path, in: note, server: server))
    #expect(ticked.hasPrefix("# Balcony\nTwice a week, *not* at noon.\n\n- [x] Tomatoes\n- [x] Basil\n"))
    #expect(ticked.hasSuffix("|Plant|Litres|\n|-|-:|\n|Tomatoes|2|\n|Basil|1|\n"))
  }

  @Test func wordsHaveTheirLooks() throws {
    let line = try #require(
      try lines("A 🎒 **bold *both*** `code` ~~gone~~ [site](https://a.org) ![a hill](https://b.org/h.png)").first)
    let pieces = line.pieces()
    func piece(_ text: String) throws -> NoteText.Piece { try #require(pieces.first { $0.text == text }) }
    #expect(try piece("bold ").marks == [.bold])
    #expect(try piece("both").marks == [.bold, .italic])
    #expect(try piece("code").marks == [.code])
    #expect(try piece("gone").marks == [.strike])
    #expect(try piece("site").url?.host() == "a.org")
    #expect(try piece("a hill").url?.absoluteString == "https://b.org/h.png")
    #expect(pieces.first == .init(text: "A 🎒 ", marks: [], url: nil))
  }

  @Test func aBareLinkToATaskReadsAsItsTitle() throws {
    let line = try #require(try lines("See https://x.org/t/abc123 and [this](https://x.org/t/abc123)").first)
    let task = try JSONDecoder().decode(
      LinkedTask.self, from: Data(#"{"code":"abc123","title":"Buy milk","done":true}"#.utf8))
    let pieces = line.pieces(linking: [task])
    #expect(pieces.map(\.text) == ["See ", "Buy milk", " and ", "this"])
    #expect(pieces[1].marks == [.strike] && pieces[1].url != nil && pieces[3].marks.isEmpty)
    #expect(line.pieces().map(\.text)[1] == "https://x.org/t/abc123")
  }

  @Test func aTableIsOneBlock() throws {
    let note = try #require(NoteText("Prices\n\n| What | How much |\n|---|---:|\n| Tent | 80 |\n| Map | |", server: nil))
    #expect(note.blocks.count == 2)
    guard case .table(let table) = note.blocks[1] else {
      Issue.record("no table")
      return
    }
    #expect(table.rows == 3 && table.columns == 2)
    #expect(table.cells.map { $0.lines.map(\.text).joined() } == ["What", "How much", "Tent", "80", "Map", ""])
    #expect(table.cells.map(\.header) == [true, true, false, false, false, false])
    #expect(table.cells[3].align == "right")
  }

  @Test func columnsShareTheRoom() {
    #expect(NoteText.columns(wanted: [20, 80], least: 40, room: 200) == [40, 80])
    #expect(NoteText.columns(wanted: [50, 300, 400], least: 40, room: 350) == [50, 150, 150])
    #expect(NoteText.columns(wanted: [90, 90, 90], least: 60, room: 100) == [60, 60, 60])
  }

  // @feature:comments.links
  @Test func itsLinksAreListedOnce() throws {
    let note = try #require(
      NoteText(
        "See [the **big** map](https://x.org/map) and https://example.com/a\n\n- https://example.com/a",
        server: server))
    let links = note.links(linking: [])
    #expect(links.map(\.url?.absoluteString) == ["https://x.org/map", "https://example.com/a"])
    #expect(links.first?.text == "the big map")
    #expect(try #require(NoteText("No link", server: server)).links(linking: []).isEmpty)
  }

  @Test func plainWordsStayAsTheyAre() throws {
    #expect(try lines("One\nTwo").map(\.text) == ["One\nTwo"])
    #expect(NoteText("", server: nil)?.blocks.allSatisfy { if case .line(let l) = $0 { l.text.isEmpty } else { false } } == true)
  }

  /// Read where it's shown, in one frame.
  @Test func aLongNoteIsReadAtOnce() throws {
    let note = String(repeating: "- [ ] A line of about sixty letters, as people write them down\n", count: 60)
    let took = try ContinuousClock().measure { _ = try #require(NoteText(note, server: nil)) }
    print("a note of \(note.count) letters: \(took)")
  }
}
