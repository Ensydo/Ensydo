import Foundation
import Testing

@testable import EnsydoKit

// @feature:tasks.description
@MainActor @Suite struct NoteWritingTests {
  /// A text field as the app has it: it changes its text itself, and says what changed.
  @MainActor private final class Stand {
    let writing: NoteWriting
    init(_ markdown: String) throws {
      let box = Box()
      writing = try #require(
        NoteWriting(markdown, server: URL(string: "https://x.org"), clock: { box.time }))
      self.box = box
      writing.enter()
    }
    final class Box { var time = Date(timeIntervalSince1970: 0) }
    let box: Box

    var fields: [NoteWriting.Field] {
      writing.parts.flatMap { part -> [NoteWriting.Field] in
        switch part {
        case .lines(let field): [field]
        case .table(let table): table.cells.map { .init(lines: $0.lines, cell: true) }
        }
      }
    }
    var field: NoteWriting.Field {
      get throws { try #require(fields.first { writing.selection(in: $0) != nil }) }
    }
    /// Without the empty line the editor keeps at the end.
    var texts: [String] {
      let all = fields.flatMap(\.lines).map(\.text)
      return all.count > 1 && all.last == "" ? all.dropLast() : all
    }

    /// Selects the first `words`, or puts the caret after them.
    func select(_ words: String, through last: String? = nil, caret: Bool = false) throws {
      for field in fields {
        let text = field.text as NSString
        let first = text.range(of: words)
        guard first.location != NSNotFound else { continue }
        let end = last.map { text.range(of: $0) } ?? first
        let to = end.location + end.length
        let range = caret ? to..<to : first.location..<to
        writing.move(to: range, in: field)
        selected = caret ? nil : range
        return
      }
      Issue.record("no \(words)")
    }
    var selected: Range<Int>?

    func put(_ text: String) throws {
      let field = try field
      let range = try selected ?? #require(writing.selection(in: field))
      selected = nil
      let now = (field.text as NSString).replacingCharacters(
        in: NSRange(location: range.lowerBound, length: range.count), with: text)
      let caret = range.lowerBound + text.utf16.count
      guard let change = NoteWriting.change(from: field.text, to: now, caret: caret) else { return }
      writing.change(change.range, to: change.text, in: field)
    }

    func type(_ text: String) throws { for letter in text { try put(String(letter)) } }

    func back() throws {
      let field = try field
      let range = try selected ?? #require(writing.selection(in: field))
      if range == 0..<0 { return writing.press(.backspace) }
      if range.isEmpty { selected = (range.lowerBound - 1)..<range.lowerBound }
      try put("")
    }
  }

  @Test func shorthandsBecomeLooksAsTheyAreTyped() throws {
    let note = try Stand("")
    try note.type("## Trip\n- [ ] Tent\nMap\n\nCall **Ben** *now*")
    #expect(note.texts == ["Trip", "Tent", "Map", "Call Ben now"])
    #expect(note.fields[0].lines.prefix(4).map(\.marker) == [.none, .check(false), .check(false), .none])
    #expect(note.writing.markdown == "## Trip\n\n- [ ] Tent\n- [ ] Map\n\nCall **Ben** *now*\n\n")
  }

  @Test func backspaceGivesTheShorthandBack() throws {
    let note = try Stand("")
    try note.type("**a**")
    #expect(note.texts == ["a"])
    try note.back()
    #expect(note.texts == ["**a**"])
    let list = try Stand("")
    try list.type("- ")
    #expect(list.fields[0].lines[0].marker == .bullet)
    try list.back()
    #expect(list.fields[0].lines[0].marker == .none && list.texts == ["- "])
    // Not once the caret has been somewhere else.
    let moved = try Stand("")
    try moved.type("**ab**")
    try moved.select("a", caret: true)
    try moved.select("ab", caret: true)
    try moved.back()
    #expect(moved.texts == ["a"])
  }

  @Test func backspaceAtALinesStartLeavesTheListThenJoins() throws {
    let note = try Stand("- one\n- two")
    try note.select("one\n", caret: true)
    try note.back()
    #expect(note.texts.prefix(2) == ["one", "two"] && note.fields[0].lines[1].marker == .none)
    try note.back()
    #expect(note.texts.first == "onetwo")
  }

  @Test func aSelectionOverSeveralLinesIsOneChange() throws {
    let start = "Before we go\n\n- [ ] Tent\n- [x] Map\n\n> Ask Ben\n\nThe end"
    let note = try Stand(start)
    try note.select("we go", through: "Ask")
    try note.put("")
    #expect(note.texts.prefix(2) == ["Before  Ben", "The end"])
    note.writing.undo()
    #expect(note.writing.markdown == start)
    note.writing.redo()
    #expect(note.texts.first == "Before  Ben")
    note.writing.undo()
    try note.select("we go", through: "Ask")
    try note.put("I called")
    #expect(note.texts.first == "Before I called Ben")
    note.writing.undo()
    try note.select("we go", through: "Ask")
    try note.put("\n")
    #expect(note.texts.prefix(2) == ["Before ", " Ben"])
  }

  @Test func allOfItCanGo() throws {
    let note = try Stand("# A\n\n- b\n  - c\n    - d\n\n1. e\n\n```\nf\ng\n```\n\n> h\n\ni")
    let field = note.fields[0]
    note.writing.change(0..<field.text.utf16.count, to: "", in: field)
    #expect(note.texts == [""])
    note.writing.change(0..<0, to: "x", in: note.fields[0])
    #expect(note.texts == ["x"])
  }

  @Test func whatWasPastedIsReadAsMarkdown() throws {
    let note = try Stand("Hello you")
    try note.select("you")
    note.writing.paste("- one\n- **two**", over: note.selected!, in: try note.field)
    #expect(note.texts == ["Hello one", "two"])
    #expect(note.writing.markdown == "Hello one\n\n- **two**")
    note.writing.undo()
    #expect(note.writing.markdown == "Hello you")
  }

  @Test func aLookGoesOverSeveralLines() throws {
    let note = try Stand("- **one**\n- two\n- three")
    try note.select("one", through: "two")
    let range = try #require(note.selected)
    note.writing.toggle(.bold, over: range, in: note.fields[0])
    #expect(note.writing.markdown == "- **one**\n- **two**\n- three")
    note.writing.toggle(.bold, over: range, in: note.fields[0])
    #expect(note.writing.markdown == "- one\n- two\n- three")
  }

  @Test func aLookSetAtTheCaretIsForWhatComesNext() throws {
    let note = try Stand("Go ")
    note.writing.enter([0])
    note.writing.toggle(.italic, over: 3..<3, in: note.fields[0])
    #expect(note.writing.next == [.italic])
    try note.type("now")
    #expect(note.texts.first == "Go now" && note.writing.markdown.contains("*now*"))
  }

  @Test func eachCellIsWrittenAlone() throws {
    let note = try Stand("|Plant|Litres|\n|-|-:|\n|Basil|1|\n")
    try note.select("Basil", caret: true)
    try note.type("!")
    #expect(note.texts.contains("Basil!"))
    note.writing.press(.tab)
    #expect(try note.field.text == "1")
    #expect(try note.writing.selection(in: note.field) == 0..<1)
    try note.put("2")
    #expect(note.writing.markdown.contains("Basil!") && note.texts.contains("2"))
  }

  @Test func quickTypingIsOneStepBack() throws {
    let note = try Stand("")
    try note.type("one")
    note.box.time += 2
    try note.type(" two")
    note.writing.undo()
    #expect(note.texts == ["one"])
    note.writing.undo()
    #expect(note.texts == [""] && !note.writing.canUndo && note.writing.canRedo)
    note.writing.redo()
    note.writing.redo()
    #expect(note.texts == ["one two"] && !note.writing.canRedo)
  }

  @Test func whatIsntTouchedStaysAsItWasWritten() throws {
    let note = try Stand("* [ ] Tent\n* [x] Map\n\n__Bold__ stays\nas it is")
    #expect(note.fields[0].text.contains("\u{2028}") || note.texts.contains { $0.contains("\n") })
    let tent = try #require(note.fields[0].lines.first)
    note.writing.tick(tent.path)
    #expect(note.writing.markdown.hasSuffix("\n\n__Bold__ stays\nas it is"))
    #expect(note.fields[0].lines[0].marker == .check(true))
  }

  @Test func wordsFromElsewhereKeepTheCaret() throws {
    let note = try Stand("One\n\nTwo")
    try note.select("Two", caret: true)
    note.writing.load("One more\n\nTwo")
    try note.type("!")
    #expect(note.writing.markdown == "One more\n\nTwo!")
    #expect(note.writing.canUndo)
  }

  /// Typed over the field as it was, while the note became `elsewhere`; what the note is then.
  private func meanwhile(
    _ start: String, _ elsewhere: String, _ typed: String, caret: Int, field: Int = 0
  ) throws -> [String] {
    let note = try Stand(start)
    let shown = note.fields[field]
    var place: (Int, Int?)?
    for (i, part) in note.writing.parts.enumerated() {
      switch part {
      case .lines(let own): if own == shown { place = (i, nil) }
      case .table(let table):
        for c in table.cells.indices where note.writing.field(i, cell: c) == shown { place = (i, c) }
      }
    }
    let (part, cell) = try #require(place)
    note.writing.load(elsewhere)
    note.writing.typed(typed, caret: caret, over: shown, at: part, cell: cell)
    return note.texts
  }

  @Test func whatWasTypedMeanwhileFindsItsPlace() throws {
    // The words from elsewhere stand above it, below it, or in the same line.
    #expect(try meanwhile("One\n\nTwo", "Zero\n\nOne\n\nTwo", "One\nTwo!", caret: 8)
      == ["Zero", "One", "Two!"])
    #expect(try meanwhile("One\n\nTwo", "One\n\nTwo\n\nThree", "One!\nTwo", caret: 4)
      == ["One!", "Two", "Three"])
    #expect(try meanwhile("Call Ben", "Please call Ben", "Call Ben now", caret: 12)
      == ["Please call Ben now"])
    // Without a change from elsewhere it's an edit as any other, shorthands and all.
    #expect(try meanwhile("a", "a", "a **b**", caret: 7).first?.hasPrefix("a ") == true)
  }

  @Test func bothChangedTheSameWordsAndNeitherIsLost() throws {
    #expect(try meanwhile("Tea at noon", "Tea at three", "Tea at one", caret: 10)
      == ["Tea at threeone"])
    // Deleted here, rewritten there: what's there stays.
    #expect(try meanwhile("Tea at noon", "Tea at three", "Tea at ", caret: 7) == ["Tea at three"])
    // Emptied there.
    #expect(try meanwhile("Tea at noon", "", "Tea at noon, Ben", caret: 16).joined() == ", Ben")
  }

  @Test func aCellThatMovedOrWentKeepsWhatWasTyped() throws {
    let table = "|Plant|Litres|\n|-|-|\n|Basil|1|\n"
    let at = 2
    // A row more above it.
    let moved = try meanwhile(table, "|Plant|Litres|\n|-|-|\n|Mint|3|\n|Basil|1|\n", "Basil!", caret: 6, field: at)
    #expect(moved.contains("Basil!") && moved.contains("Mint") && moved.contains("3"))
    // The table is gone.
    let gone = try meanwhile(table, "No table", "Basil!", caret: 6, field: at)
    #expect(gone == ["No table", "!"])
  }

  @Test func aLineBreaksWithoutANewOne() throws {
    let note = try Stand("- one two")
    try note.select(" ")
    try note.put("\u{2028}")
    #expect(note.texts == ["one\ntwo"] && note.writing.selection(in: note.fields[0]) == 4..<4)
  }

  @Test func aLinkIsChangedAndTakenAway() throws {
    let note = try Stand("See [the map](https://a.org/x) now")
    let line = note.fields[0].lines[0]
    let link = try #require(line.link(at: 6))
    #expect(note.writing.link(at: 5..<8, in: note.fields[0])?.link == link)
    #expect(note.writing.link(at: 5..<13, in: note.fields[0]) == nil)
    #expect(link.text == "the map" && link.address == "https://a.org/x")
    note.writing.link(link, at: line.path, text: "a map", address: "https://b.org")
    #expect(note.writing.markdown == "See [a map](https://b.org/) now")
    let now = try #require(note.fields[0].lines[0].link(at: 6))
    note.writing.link(now, at: line.path, text: now.text, address: "")
    #expect(note.writing.markdown == "See a map now")
  }

  @Test func aChangeEndsAtTheCaret() {
    let doubled = NoteWriting.change(from: "aab", to: "aaab", caret: 1)
    #expect(doubled?.range == 0..<0 && doubled?.text == "a")
    let deleted = NoteWriting.change(from: "x\n\n", to: "x\n", caret: 1)
    #expect(deleted?.range == 1..<2 && deleted?.text == "")
    let faces = NoteWriting.change(from: "😀", to: "😁", caret: 2)
    #expect(faces?.range == 0..<2 && faces?.text == "😁")
    #expect(NoteWriting.change(from: "a", to: "a", caret: 1) == nil)
  }

  /// Whatever is selected, only that goes, and typing over it puts the words there.
  @Test func noSelectionTakesMoreThanItself() throws {
    let start =
      "# A day\n\nOne *two* three\nfour\n\n- [ ] Tent\n- [x] Map\n  - Pen\n\n1. e\n2. f\n\n```\nlet a\nlet b\n```\n\n> Ask Ben\n>\n"
      + "> - why\n\n[x](https://a.org) end"
    let note = try Stand(start)
    let field = note.fields[0]
    let units = Array(field.text.utf16)
    func words(_ text: String) -> String { text.filter { !$0.isWhitespace } }
    var seed: UInt64 = 7
    func pick(_ most: Int) -> Int {
      seed = seed &* 6_364_136_223_846_793_005 &+ 1_442_695_040_888_963_407
      return Int(seed >> 33) % most
    }
    for n in 0..<150 {
      let ends = [pick(units.count + 1), pick(units.count + 1)].sorted()
      let new = n % 3 == 0 ? "" : "Z"
      let left = String(decoding: units[..<ends[0]], as: UTF16.self)
      let right = String(decoding: units[ends[1]...], as: UTF16.self)
      note.writing.change(ends[0]..<ends[1], to: new, in: field)
      #expect(words(note.texts.joined()) == words(left + new + right), "\(ends) \(new)")
      if note.writing.canUndo { note.writing.undo() }
      #expect(note.writing.markdown == start)
      note.writing.enter()
    }
  }
}
