import EnsydoCore
import Foundation

/// A note's Markdown as it's shown: lines and tables one after the other, as the core reads them.
// @feature:tasks.description
public struct NoteText: Hashable, Sendable {
  public enum Block: Hashable, Sendable {
    case line(Line)
    case table(Table)
  }

  public enum Kind: String, Hashable, Sendable, Decodable {
    case paragraph, heading, code, tableCell, tableHeader
  }

  /// What stands beside a line.
  public enum Marker: Hashable, Sendable {
    case none, bullet
    case number(UInt64)
    case check(Bool)
  }

  public enum Mark: Hashable, Sendable { case bold, italic, strike, code }

  /// A stretch of a line's text with one look.
  public struct Piece: Hashable, Sendable {
    public let text: String
    public let marks: Set<Mark>
    /// Where a tap on it goes.
    public let url: URL?
    /// It stands for a picture, which takes one place in the line's text.
    public var picture = false
  }

  public struct Link: Hashable, Sendable {
    /// Its place in the line.
    public let range: Range<Int>
    public let text: String
    /// As it's stored.
    public let address: String
    /// Nil for one the app doesn't open.
    public let url: URL?
  }

  public struct Line: Hashable, Sendable {
    /// Where it is in the note, for the core.
    public let path: [Int]
    public let kind: Kind
    /// A heading's.
    public let level: Int
    /// How many list items it's in.
    public let depth: Int
    public let marker: Marker
    /// How many quotes it's in.
    public let quote: Int
    public let text: String
    /// A code block whose text is a diagram's (Mermaid).
    public let diagram: Bool
    fileprivate let spans: [Row.Span]
    fileprivate let links: [Row.Link]
    fileprivate let pictures: [Row.Picture]
  }

  public struct Cell: Hashable, Sendable {
    public let row: Int
    public let column: Int
    public let header: Bool
    /// `left`, `center` or `right`.
    public let align: String?
    public let lines: [Line]
  }

  public struct Table: Hashable, Sendable {
    public let path: [Int]
    public let rows: Int
    public let columns: Int
    public let quote: Int
    public let depth: Int
    public let cells: [Cell]
  }

  public let blocks: [Block]

  /// `server`: the account's, whose tasks a link can lead to. Nil when the core can't read it.
  public init?(_ markdown: String, server: URL?) {
    guard let json = try? markdownRows(doc: markdownParse(markdown: markdown), server: Self.name(server)),
      let rows = try? JSONDecoder().decode([Row].self, from: Data(json.utf8))
    else { return nil }
    blocks = Self.blocks(rows)
  }

  /// The note as an edit left it (`NoteWriting`).
  init(rows: Data) throws { blocks = Self.blocks(try JSONDecoder().decode([Row].self, from: rows)) }

  /// The Markdown with the box at `path` ticked, or no longer; the rest stays as it was written.
  public static func ticking(_ path: [Int], in markdown: String, server: URL?) -> String? {
    struct Opened: Decodable { let doc: JSON }
    struct Edited: Decodable { let markdown: String }
    let server = name(server)
    let caret = "{\"path\":[\(path.map(String.init).joined(separator: ","))],\"offset\":0}"
    guard
      let opened = try? JSONDecoder().decode(
        Opened.self, from: Data(markdownOpen(markdown: markdown, server: server).utf8)),
      let doc = try? JSONEncoder().encode(opened.doc),
      let json = try? markdownEdit(
        doc: String(decoding: doc, as: UTF8.self), caret: caret, edit: #"{"op":"toggleCheck"}"#,
        server: server)
    else { return nil }
    return try? JSONDecoder().decode(Edited.self, from: Data(json.utf8)).markdown
  }

  /// The links written in it, each once, by their words.
  public func links(linking tasks: [LinkedTask]) -> [Piece] {
    let lines = blocks.flatMap { block in
      switch block {
      case .line(let line): [line]
      case .table(let table): table.cells.flatMap(\.lines)
      }
    }
    var out: [Piece] = []
    for piece in lines.flatMap({ $0.pieces(linking: tasks) }) where piece.url != nil && !piece.picture {
      if let last = out.last, last.url == piece.url {
        // Its words have several looks.
        out[out.count - 1] = Piece(text: last.text + piece.text, marks: [], url: piece.url)
      } else {
        out.append(Piece(text: piece.text, marks: [], url: piece.url))
      }
    }
    var seen: Set<URL?> = []
    return out.filter { seen.insert($0.url).inserted }
  }

  static func name(_ server: URL?) -> String { server?.absoluteString ?? "" }

  private static func blocks(_ rows: [Row]) -> [Block] {
    var out: [Block] = []
    var i = 0
    while i < rows.count {
      guard let place = rows[i].cell else {
        out.append(.line(rows[i].line))
        i += 1
        continue
      }
      var cells: [Cell] = []
      while i < rows.count, let at = rows[i].cell, at.table == place.table {
        var lines = [rows[i].line]
        if let last = cells.last, last.row == at.row, last.column == at.col {
          lines = cells.removeLast().lines + lines
        }
        cells.append(
          Cell(
            row: at.row, column: at.col, header: rows[i].kind == .tableHeader, align: at.align,
            lines: lines))
        i += 1
      }
      out.append(
        .table(
          Table(
            path: place.table, rows: place.rows, columns: place.cols, quote: place.quote,
            depth: place.depth, cells: cells)))
    }
    return out
  }

  /// How wide a table's columns are, as Android's `fitColumns`: as wide as their text when all of
  /// it fits; else those that want less than their share keep their width and the others share
  /// what's left, none narrower than `least`. More than `room` together: the table scrolls.
  public static func columns(wanted: [Double], least: Double, room: Double) -> [Double] {
    var out = wanted.map { max($0, least) }
    guard out.reduce(0, +) > room else { return out }
    var left = room
    var open = Array(out.indices)
    while !open.isEmpty {
      let share = left / Double(open.count)
      let small = open.filter { out[$0] <= share }
      if small.isEmpty {
        for i in open { out[i] = max(share, least) }
        break
      }
      for i in small { left -= out[i] }
      open.removeAll(where: small.contains)
    }
    return out
  }
}

extension NoteText.Line {
  /// A ticked item, and what's in a quote, step back.
  public var muted: Bool { marker == .check(true) || quote > 0 }

  /// The looks of what's written at a place: those of what stands before it.
  public func marks(before place: Int) -> Set<NoteText.Mark> {
    let at = max(place - 1, 0)
    return Set(spans.filter { $0.from <= at && at < $0.to }.flatMap(\.marks).compactMap(\.mark))
  }

  /// Whether another line looks the same, wherever it is in the note.
  public func looks(as other: Self) -> Bool {
    text == other.text && kind == other.kind && level == other.level && depth == other.depth
      && marker == other.marker && quote == other.quote && spans == other.spans && links == other.links
      && pictures == other.pictures
  }

  /// Whether all of `range` has the look.
  func has(_ mark: NoteText.Mark, in range: Range<Int>) -> Bool {
    range.allSatisfy { at in
      spans.contains { $0.from <= at && at < $0.to && $0.marks.contains { $0.mark == mark } }
    }
  }

  /// The link at a place in the text, with what it's written as.
  public func link(at place: Int) -> NoteText.Link? {
    links.first { $0.from <= place && place <= $0.to }.map {
      .init(
        range: $0.from..<$0.to, text: String(decoding: Array(text.utf16)[$0.from..<$0.to], as: UTF16.self),
        address: $0.href, url: $0.url.flatMap(URL.init(string:)))
    }
  }

  /// The text by its looks. A bare link to one of `tasks` reads as that task's title, a picture as
  /// what it shows: it isn't loaded, or whoever put it there would learn who read it, and when.
  public func pieces(linking tasks: [LinkedTask] = []) -> [NoteText.Piece] {
    let units = Array(text.utf16)
    var cuts: Set<Int> = [0, units.count]
    for span in spans { cuts.formUnion([span.from, span.to]) }
    for link in links { cuts.formUnion([link.from, link.to]) }
    for picture in pictures { cuts.formUnion([picture.at, picture.at + 1]) }
    let places = cuts.filter { (0...units.count).contains($0) }.sorted()
    var out: [NoteText.Piece] = []
    for (from, to) in zip(places, places.dropFirst()) {
      var marks = Set(spans.filter { $0.from <= from && to <= $0.to }.flatMap(\.marks).compactMap(\.mark))
      if let picture = pictures.first(where: { $0.at == from }) {
        out.append(.init(text: picture.text, marks: marks, url: picture.url.flatMap(URL.init(string:)), picture: true))
        continue
      }
      let link = links.first { $0.from <= from && to <= $0.to }
      let url = (link?.url).flatMap(URL.init(string:))
      if let link, link.bare, let task = tasks.first(where: { $0.code == link.task }), !task.title.isEmpty {
        // Once, whatever looks its address has.
        guard from == link.from else { continue }
        if task.done { marks.insert(.strike) }
        out.append(.init(text: task.title, marks: marks, url: url))
        continue
      }
      out.append(.init(text: String(decoding: units[from..<to], as: UTF16.self), marks: marks, url: url))
    }
    return out
  }
}

/// A textblock as the core tells it (`ensydo_core::markdown::Row`).
private struct Row: Decodable {
  struct Span: Hashable, Sendable, Decodable {
    struct Look: Hashable, Sendable, Decodable {
      let type: String
      var mark: NoteText.Mark? {
        switch type {
        case "bold": .bold
        case "italic": .italic
        case "strike": .strike
        case "code": .code
        default: nil
        }
      }
    }
    let from: Int
    let to: Int
    let marks: [Look]
  }
  struct Link: Hashable, Sendable, Decodable {
    let from: Int
    let to: Int
    let href: String
    let url: String?
    let task: String?
    let bare: Bool
  }
  struct Picture: Hashable, Sendable, Decodable {
    let at: Int
    let text: String
    let url: String?
  }
  struct Beside: Decodable {
    let type: String
    let n: UInt64?
    let checked: Bool?
  }
  struct Place: Decodable {
    let table: [Int]
    let row: Int
    let col: Int
    let rows: Int
    let cols: Int
    let align: String?
    let quote: Int
    let depth: Int
  }

  let path: [Int]
  let kind: NoteText.Kind
  let level: Int
  let depth: Int
  let marker: Beside
  let quote: Int
  let text: String
  let diagram: Bool
  let cell: Place?
  let spans: [Span]
  let links: [Link]
  let pictures: [Picture]?

  var line: NoteText.Line {
    let beside: NoteText.Marker =
      switch marker.type {
      case "bullet": .bullet
      case "number": .number(marker.n ?? 1)
      case "check": .check(marker.checked == true)
      default: .none
      }
    return NoteText.Line(
      path: path, kind: kind, level: level, depth: depth, marker: beside, quote: quote, text: text,
      diagram: diagram, spans: spans, links: links, pictures: pictures ?? [])
  }
}
