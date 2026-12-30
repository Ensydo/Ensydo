import EnsydoCore
import Foundation
import Observation

/// A note being written with its looks. The core makes every edit and says what the note is
/// after it; this turns what a text field reports into the core's edits, and keeps the steps back.
///
/// The note is shown as fields: lines that follow each other share one, each cell of a table has
/// its own. In a field every line is a paragraph, and a line's own breaks are U+2028, so places in
/// the field and in its lines count the same units (UTF-16).
// @feature:tasks.description
@MainActor @Observable public final class NoteWriting {
  public struct Field: Hashable, Sendable {
    public let lines: [NoteText.Line]
    /// The table it's a cell of.
    public let cell: Bool

    public var text: String {
      lines.map { $0.text.replacingOccurrences(of: "\n", with: "\u{2028}") }.joined(separator: "\n")
    }
    /// Where each line begins.
    public var starts: [Int] {
      var at = 0
      return lines.map { line in
        defer { at += line.text.utf16.count + 1 }
        return at
      }
    }
    /// The line at a place, and the place in it.
    public func place(_ at: Int) -> (line: Int, offset: Int) {
      let starts = starts
      let line = starts.lastIndex { $0 <= at } ?? 0
      return (line, min(max(at - starts[line], 0), lines[line].text.utf16.count))
    }
  }

  public enum Part: Hashable, Sendable {
    case lines(Field)
    case table(NoteText.Table)
  }

  private struct State {
    /// The core's document, as it wrote it.
    var doc: Data
    var note: NoteText
    var markdown: String
    /// The core's: beside the place, what the next edit has to know.
    var caret: JSON?

    var path: [Int]? { caret?["path"]?.array?.compactMap { $0.int.map(Int.init) } }
    var offset: Int { Int(caret?["offset"]?.int ?? 0) }
    var anchor: Int? { (caret?["anchor"]?.int).map(Int.init) }
  }

  private var state: State
  @ObservationIgnored private let server: String
  @ObservationIgnored private var undone: [State] = []
  @ObservationIgnored private var redone: [State] = []
  @ObservationIgnored private var edited: Date?
  @ObservationIgnored private let clock: () -> Date

  /// Nil when the core can't read it.
  public init?(_ markdown: String, server: URL?, clock: @escaping () -> Date = { .now }) {
    self.server = NoteText.name(server)
    self.clock = clock
    guard let state = Self.open(markdown, self.server) else { return nil }
    self.state = state
  }

  public var note: NoteText { state.note }
  public var markdown: String { state.markdown }

  /// The note's fields and tables, one under the other.
  public var parts: [Part] {
    var out: [Part] = []
    var lines: [NoteText.Line] = []
    func close() {
      if !lines.isEmpty { out.append(.lines(Field(lines: lines, cell: false))) }
      lines = []
    }
    for block in state.note.blocks {
      switch block {
      case .line(let line): lines.append(line)
      case .table(let table):
        close()
        out.append(.table(table))
      }
    }
    close()
    return out
  }

  /// The field at a place of `parts`, a cell's by its place in the table.
  public func field(_ part: Int, cell: Int? = nil) -> Field? {
    let parts = parts
    guard parts.indices.contains(part) else { return nil }
    switch parts[part] {
    case .lines(let field): return cell == nil ? field : nil
    case .table(let table):
      guard let cell, table.cells.indices.contains(cell) else { return nil }
      return Field(lines: table.cells[cell].lines, cell: true)
    }
  }

  /// The note changed elsewhere.
  public func load(_ markdown: String) {
    guard markdown != state.markdown, var next = Self.open(markdown, server) else { return }
    // The caret stays in its line as long as there is one.
    if let path = state.path, let line = Self.line(path, in: next.note) {
      next.caret = Self.caret(path, min(state.offset, line.text.utf16.count))
    }
    state = next
    (undone, redone, edited) = ([], [], nil)
  }

  // MARK: The caret

  /// What's selected in the field, if the caret is in it.
  public func selection(in field: Field) -> Range<Int>? {
    guard let path = state.path, let i = field.lines.firstIndex(where: { $0.path == path }) else { return nil }
    let start = field.starts[i]
    let ends = [state.offset, state.anchor ?? state.offset].map { start + $0 }
    return ends.min()!..<ends.max()!
  }

  /// The caret was put somewhere else, by a finger or an arrow.
  public func move(to range: Range<Int>, in field: Field) {
    guard selection(in: field) != range else { return }
    let (line, offset) = field.place(range.lowerBound)
    state.caret = Self.caret(field.lines[line].path, offset)
  }

  /// The link the selection is in, and its line.
  public func link(at range: Range<Int>, in field: Field) -> (link: NoteText.Link, path: [Int])? {
    let (line, from) = field.place(range.lowerBound)
    guard let link = field.lines[line].link(at: from), from + range.count <= link.range.upperBound
    else { return nil }
    return (link, field.lines[line].path)
  }

  /// The caret goes to a line's end.
  public func enter(_ path: [Int]? = nil) {
    guard let line = path.flatMap({ Self.line($0, in: state.note) }) ?? lines.last else { return }
    state.caret = Self.caret(line.path, line.text.utf16.count)
  }

  /// What's typed next is written like this, set by a key and not by what stands beside it.
  public var next: Set<NoteText.Mark>? {
    state.caret?["stored"]?.array.map { marks in
      Set(marks.compactMap { mark in
        switch mark["type"]?.string {
        case "bold": .bold
        case "italic": .italic
        case "strike": .strike
        case "code": .code
        default: nil
        }
      })
    }
  }

  // MARK: Edits

  /// What changed between two texts of a field when the caret is at `caret` after it.
  public static func change(
    from old: String, to new: String, caret: Int
  ) -> (range: Range<Int>, text: String)? {
    let (old, new) = (Array(old.utf16), Array(new.utf16))
    guard old != new else { return nil }
    let most = min(old.count, new.count)
    var after = 0
    while after < min(most, new.count - min(caret, new.count)),
      old[old.count - 1 - after] == new[new.count - 1 - after]
    { after += 1 }
    var before = 0
    while before < most - after, old[before] == new[before] { before += 1 }
    // Never half of a character that takes two places.
    if before > 0, UTF16.isLeadSurrogate(old[before - 1]) { before -= 1 }
    if after > 0, UTF16.isTrailSurrogate(old[old.count - after]) { after -= 1 }
    return (before..<(old.count - after), String(decoding: new[before..<(new.count - after)], as: UTF16.self))
  }

  /// What a text field says now that `shown` was typed over: the field at that place of `parts`, as
  /// the text field had it. When the note has changed elsewhere since, the edit goes to where its
  /// place is now. Where both changed the same words, those from elsewhere stay and the typed ones
  /// follow them.
  public func typed(
    _ text: String, caret: Int, over shown: Field, at part: Int, cell: Int? = nil
  ) {
    guard let mine = Self.change(from: shown.text, to: text, caret: caret) else { return }
    guard let now = field(like: shown, at: part, cell: cell) else {
      // Its place is gone: what was typed goes to the note's end.
      let last = parts.reversed().compactMap { if case .lines(let field) = $0 { field } else { nil } }
      guard !mine.text.isEmpty, let end = last.first else { return }
      let (words, length) = (mine.text, end.text.utf16.count)
      let own = end.lines.last?.text.isEmpty == false
      return change(length..<length, to: own ? "\n" + words : words, in: end)
    }
    guard let theirs = Self.change(from: shown.text, to: now.text, caret: 0) else {
      return change(mine.range, to: mine.text, in: now)
    }
    let moved = theirs.text.utf16.count - theirs.range.count
    if mine.range.upperBound <= theirs.range.lowerBound {
      change(mine.range, to: mine.text, in: now)
    } else if mine.range.lowerBound >= theirs.range.upperBound {
      let (from, to) = (mine.range.lowerBound + moved, mine.range.upperBound + moved)
      change(from..<to, to: mine.text, in: now)
    } else if !mine.text.isEmpty {
      let end = theirs.range.lowerBound + theirs.text.utf16.count
      change(end..<end, to: mine.text, in: now)
    }
  }

  /// Where `shown` is now: at its place, or, when that says something else, the one other field
  /// that says the same.
  private func field(like shown: Field, at part: Int, cell: Int?) -> Field? {
    let there = field(part, cell: cell)
    if let there, there.text == shown.text { return there }
    let all = parts.flatMap { part in
      switch part {
      case .lines(let field): [field]
      case .table(let table): table.cells.map { Field(lines: $0.lines, cell: true) }
      }
    }
    let same = all.filter { $0.cell == shown.cell && $0.text == shown.text }
    return same.count == 1 ? same[0] : there
  }

  /// Text typed, deleted or put in over a place of the field. U+2028 alone breaks the line in it.
  public func change(_ range: Range<Int>, to text: String, in field: Field) {
    step { state in
      if text == "\u{2028}" {
        return Self.clear(&state, range, unless: nil, field, server)
          && Self.make(&state, ["op": .string("shiftEnter")], server)
      }
      guard Self.clear(&state, range, unless: text, field, server) else { return false }
      let text = text.replacingOccurrences(of: "\u{2028}", with: "\n")
      if text == "\n" { return Self.make(&state, ["op": .string("enter")], server) }
      if text.contains("\n") {
        return Self.make(&state, ["op": .string("paste"), "text": .string(text)], server)
      }
      return true
    }
  }

  /// The clipboard's text, with its HTML when it has some.
  public func paste(_ text: String, html: String? = nil, over range: Range<Int>, in field: Field) {
    step { state in
      guard Self.clear(&state, range, unless: nil, field, server) else { return false }
      var edit: [String: JSON] = ["op": .string("paste"), "text": .string(text)]
      if let html { edit["html"] = .string(html) }
      return Self.make(&state, edit, server)
    }
  }

  public enum Key: String, Sendable { case backspace, tab, shiftTab }

  /// A key the text field has nothing to do for, at the caret.
  public func press(_ key: Key) {
    step { Self.make(&$0, ["op": .string(key.rawValue)], server) }
  }

  /// The box at `path` is ticked, or no longer. The caret stays.
  public func tick(_ path: [Int]) {
    step { state in
      let caret = state.caret
      state.caret = Self.caret(path, 0)
      let done = Self.make(&state, ["op": .string("toggleCheck")], server)
      state.caret = caret
      return done
    }
  }

  /// All of the selection gets the look, or loses it when all of it has it.
  public func toggle(_ mark: NoteText.Mark, over range: Range<Int>, in field: Field) {
    let name = switch mark {
      case .bold: "bold"
      case .italic: "italic"
      case .strike: "strike"
      case .code: "code"
    }
    let edit: [String: JSON] = ["op": .string("toggleMark"), "mark": .string(name)]
    guard !range.isEmpty else { return step { Self.make(&$0, edit, server) } }
    let stretches = zip(field.lines, field.starts).compactMap { line, start -> (NoteText.Line, Range<Int>)? in
      let part = range.clamped(to: start..<(start + line.text.utf16.count))
      return part.isEmpty ? nil : (line, (part.lowerBound - start)..<(part.upperBound - start))
    }
    let off = stretches.allSatisfy { $0.0.has(mark, in: $0.1) }
    step { state in
      let caret = state.caret
      for (line, part) in stretches where off || !line.has(mark, in: part) {
        state.caret = Self.caret(line.path, part.upperBound)
        guard Self.make(&state, edit.merging(["anchor": .int(Int64(part.lowerBound))]) { $1 }, server)
        else { return false }
      }
      state.caret = caret
      return true
    }
  }

  /// A link's text and address, both as typed; without an address the text stays alone.
  public func link(_ link: NoteText.Link, at path: [Int], text: String, address: String) {
    step { state in
      state.caret = Self.caret(path, link.range.upperBound)
      var edit: [String: JSON] = [
        "op": .string(address.isEmpty ? "unlink" : "setLink"), "from": .int(Int64(link.range.lowerBound)),
        "to": .int(Int64(link.range.upperBound)),
      ]
      if !address.isEmpty { (edit["text"], edit["href"]) = (.string(text), .string(address)) }
      return Self.make(&state, edit, server)
    }
  }

  // MARK: Steps back

  public var canUndo: Bool { _ = state.markdown; return !undone.isEmpty }
  public var canRedo: Bool { _ = state.markdown; return !redone.isEmpty }
  public func undo() { back(&undone, &redone) }
  public func redo() { back(&redone, &undone) }

  private func back(_ from: inout [State], _ to: inout [State]) {
    guard var target = from.popLast() else { return }
    to.append(state)
    if case .object(var caret) = target.caret {
      caret["undo"] = nil
      target.caret = .object(caret)
    }
    edited = nil
    state = target
  }

  /// One step: all of it or nothing. What's typed quickly at one place is one with what came
  /// before, as on the web (`prosemirror-history`).
  private func step(_ edit: (inout State) -> Bool) {
    var next = state
    guard edit(&next) else { return }
    if next.doc == state.doc {
      // An arrow or a refused key: the note stays as it was written.
      next.markdown = state.markdown
    } else {
      let now = clock()
      if edited.map({ now.timeIntervalSince($0) >= 0.5 }) ?? true { undone.append(state) }
      if undone.count > 100 { undone.removeFirst() }
      redone = []
      edited = now
    }
    state = next
  }

  // MARK: The core

  /// Takes out what `range` holds and leaves the caret there. `text`: typed in its place, when
  /// it's all in one line, so the core sees one edit and its shorthands work.
  private static func clear(
    _ state: inout State, _ range: Range<Int>, unless text: String?, _ field: Field, _ server: String
  ) -> Bool {
    let (first, from) = field.place(range.lowerBound)
    let (last, to) = field.place(range.upperBound)
    let typed = text.map { $0.replacingOccurrences(of: "\u{2028}", with: "\n") }
    let whole = typed.map { !$0.contains("\n") } ?? false
    func replace(_ line: Int, _ part: Range<Int>, _ text: String) -> Bool {
      cut(&state, field.lines[line].path, part, text, server)
    }
    if first == last {
      if from == to, !whole {
        hold(&state, field.lines[first].path, from)
        return true
      }
      return replace(first, from..<to, whole ? typed! : "")
    }
    let ends = field.lines[first].text.utf16.count
    // The last line first, so the paths above it stay what they are.
    if to > 0, !replace(last, 0..<to, "") { return false }
    for line in stride(from: last - 1, to: first, by: -1) where !field.lines[line].text.isEmpty {
      if !replace(line, 0..<field.lines[line].text.utf16.count, "") { return false }
    }
    if from < ends, !replace(first, from..<ends, "") { return false }
    let goal = field.lines[first].path
    if last == first + 1, from == ends, to == 0, (typed ?? "").isEmpty {
      // The break between two lines alone is what Backspace takes: its first press may only take
      // the line out of its list.
      hold(&state, field.lines[last].path, 0)
      return make(&state, ["op": .string("backspace")], server)
    }
    // Backspace then joins each of them to the first, out of its list or quote before that.
    var kept = 0
    for _ in first..<last {
      let all = lines(state.note)
      guard let top = all.firstIndex(where: { $0.path == goal }), top + kept + 1 < all.count
      else { return false }
      let next = all[top + kept + 1]
      state.caret = caret(next.path, 0)
      var tries = 0
      while state.path != goal, tries < 50 {
        tries += 1
        let (doc, path) = (state.doc, state.path)
        guard make(&state, ["op": .string("backspace")], server) else { return false }
        if state.doc == doc, state.path == path { break }
      }
      if state.path == goal { continue }
      // Nothing joins it, such as words after code: they go there as they read.
      guard let path = state.path, let left = line(path, in: state.note) else { return false }
      if !left.text.isEmpty {
        guard cut(&state, path, 0..<left.text.utf16.count, "", server) else { return false }
        guard cut(&state, goal, from..<from, left.text, server) else { return false }
      }
      kept += 1
    }
    state.caret = caret(goal, from)
    guard whole, let typed, !typed.isEmpty else { return true }
    return cut(&state, goal, from..<from, typed, server)
  }

  private static func cut(
    _ state: inout State, _ path: [Int], _ part: Range<Int>, _ text: String, _ server: String
  ) -> Bool {
    hold(&state, path, part.upperBound)
    return make(
      &state,
      [
        "op": .string("replace"), "from": .int(Int64(part.lowerBound)), "to": .int(Int64(part.upperBound)),
        "text": .string(text),
      ], server)
  }

  /// The caret at a place. What the core left at it is kept while it hasn't moved.
  private static func hold(_ state: inout State, _ path: [Int], _ offset: Int) {
    if state.path == path, state.offset == offset, state.anchor == nil { return }
    state.caret = caret(path, offset)
  }

  private static func caret(_ path: [Int], _ offset: Int) -> JSON {
    .object(["path": .array(path.map { .int(Int64($0)) }), "offset": .int(Int64(offset))])
  }

  private static func make(_ state: inout State, _ edit: [String: JSON], _ server: String) -> Bool {
    guard let caret = state.caret,
      let json = try? markdownEdit(
        doc: String(decoding: state.doc, as: UTF8.self), caret: caret.text, edit: JSON.object(edit).text,
        server: server),
      let next = read(json)
    else { return false }
    state = next
    return true
  }

  private static func open(_ markdown: String, _ server: String) -> State? {
    guard var state = read(markdownOpen(markdown: markdown, server: server)) else { return nil }
    state.markdown = markdown
    return state
  }

  private static func read(_ json: String) -> State? {
    guard let all = try? JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any],
      let doc = all["doc"].flatMap({ try? JSONSerialization.data(withJSONObject: $0, options: .sortedKeys) }),
      let rows = all["rows"].flatMap({ try? JSONSerialization.data(withJSONObject: $0) }),
      let note = try? NoteText(rows: rows)
    else { return nil }
    let caret = (all["caret"] as? [String: Any]).flatMap {
      try? JSONSerialization.data(withJSONObject: $0)
    }
    return State(
      doc: doc, note: note, markdown: all["markdown"] as? String ?? "",
      caret: caret.flatMap { try? JSON(text: String(decoding: $0, as: UTF8.self)) })
  }

  private var lines: [NoteText.Line] { Self.lines(state.note) }

  private static func lines(_ note: NoteText) -> [NoteText.Line] {
    note.blocks.flatMap { block in
      switch block {
      case .line(let line): [line]
      case .table(let table): table.cells.flatMap(\.lines)
      }
    }
  }

  private static func line(_ path: [Int], in note: NoteText) -> NoteText.Line? {
    lines(note).first { $0.path == path }
  }
}
