import EnsydoKit
import SwiftUI

/// A task's notes or a comment as Android shows them: headings, lists, boxes, quotes, code and
/// tables. The words are read by the core, here for a usual one, so nothing jumps as the card
/// opens, and beside the main thread for a very long one.
// @feature:tasks.description
struct NoteView: View {
  @Environment(Session.self) private var session
  let markdown: String
  let linked: [LinkedTask]
  /// A tap on a box; without it they're only shown.
  var tick: (([Int]) -> Void)?
  /// What a tap on the words does, if anything: with the line's place, if it was on one.
  var edit: (([Int]?) -> Void)?
  @State private var reader = Reader()
  @State private var long: (markdown: String, note: NoteText?)?

  private static let usual = 8000

  var body: some View {
    let isLong = markdown.utf8.count > Self.usual
    let known = !isLong || long?.markdown == markdown
    let note = isLong ? (known ? long?.note : nil) : reader.note(markdown, session.server)
    ZStack(alignment: .topLeading) {
      if let note {
        VStack(alignment: .leading, spacing: 0) {
          ForEach(note.blocks.indices, id: \.self) { i in
            let above = i == 0 ? nil : NoteLook.quote(note.blocks[i - 1])
            let gap = i == 0 ? 0 : NoteLook.gap(note.blocks[i - 1], note.blocks[i])
            switch note.blocks[i] {
            case .line(let line):
              NoteLine(line: line, gap: gap, barsAbove: above ?? 0, linked: linked, tick: tick, edit: edit)
            case .table(let table):
              NoteTable(table: table, linked: linked, tick: tick, edit: edit)
                .padding(.leading, NoteLook.indent * CGFloat(table.depth))
                .quoted(table.quote, above: above ?? 0, gap: gap)
            }
          }
        }
      } else {
        // As it's written, unseen while the core still reads it; seen when it can't.
        Text(markdown).type(Typography.body).foregroundStyle(Tone.foreground)
          .opacity(known ? 1 : 0)
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .contentShape(.rect)
    .gesture(TapGesture().onEnded { edit?(nil) }, isEnabled: edit != nil)
    .tint(Tone.link)
    .task(id: markdown) {
      guard isLong else { return long = nil }
      let (text, server) = (markdown, session.server)
      let note = await Task.detached { NoteText(text, server: server) }.value
      if !Task.isCancelled { long = (text, note) }
    }
  }

  /// The last note read, for as long as it's on screen.
  private final class Reader {
    private var last: (markdown: String, server: URL?, note: NoteText?)?

    func note(_ markdown: String, _ server: URL?) -> NoteText? {
      if let last, last.markdown == markdown, last.server == server { return last.note }
      let note = NoteText(markdown, server: server)
      last = (markdown, server, note)
      return note
    }
  }
}

/// Sizes in parts of the text's, as Android's NotesLook.
enum NoteLook {
  static let indent: CGFloat = 24
  static let bar: CGFloat = 3
  static let quoteStep: CGFloat = 15
  static let itemGap: CGFloat = 4
  /// Boxes stand as far apart as a finger needs.
  static let checkGap: CGFloat = 10
  static let blockGap: CGFloat = 10
  static let headingGap: CGFloat = 18
  /// Round a code block's words.
  static let codeSide: CGFloat = 12
  static let codeEnds: CGFloat = 8

  static let code = TypeStyle(size: 12, line: 18, weight: .regular, tracking: 0, tabular: false)
  private static let strong = TypeStyle(size: 14, line: 20, weight: .semibold, tracking: 0, tabular: false)

  static func style(_ line: NoteText.Line) -> TypeStyle {
    switch (line.kind, line.level) {
    case (.heading, 1): Typography.titleInput
    case (.heading, 2): Typography.section
    case (.heading, _), (.tableHeader, _): strong
    case (.code, _): code
    default: Typography.body
    }
  }

  static func quote(_ block: NoteText.Block) -> Int {
    switch block {
    case .line(let line): line.quote
    case .table(let table): table.quote
    }
  }

  static func gap(_ above: NoteText.Block, _ block: NoteText.Block) -> CGFloat {
    guard case .line(let line) = block else { return blockGap }
    guard case .line(let before) = above else { return line.kind == .heading ? headingGap : blockGap }
    return gap(before, line)
  }

  static func gap(_ above: NoteText.Line, _ line: NoteText.Line) -> CGFloat {
    if line.kind == .heading { return headingGap }
    guard above.depth > 0, line.depth > 0, line.marker != .none else { return blockGap }
    if case .check = line.marker { return checkGap }
    return itemGap
  }
}

private struct NoteLine: View {
  let line: NoteText.Line
  let gap: CGFloat
  var barsAbove = 0
  let linked: [LinkedTask]
  let tick: (([Int]) -> Void)?
  let edit: (([Int]?) -> Void)?

  var body: some View {
    HStack(alignment: .top, spacing: 0) {
      let lead = line.marker == .none ? line.depth : line.depth - 1
      if lead > 0 { Color.clear.frame(width: NoteLook.indent * CGFloat(lead), height: 1) }
      beside
      words
    }
    .quoted(line.quote, above: barsAbove, gap: gap)
  }

  private var ink: Color { line.muted ? Tone.mutedForeground : Tone.foreground }

  @ViewBuilder private var beside: some View {
    switch line.marker {
    case .none: EmptyView()
    case .bullet:
      Circle().fill(ink).frame(width: 5, height: 5)
        .frame(width: NoteLook.indent).onFirstLine(of: Typography.body)
        .accessibilityHidden(true)
    case .number(let n):
      Text(verbatim: "\(n).").type(Typography.body).monospacedDigit().foregroundStyle(ink)
        .fixedSize()
        .frame(minWidth: NoteLook.indent - 6, alignment: .trailing).padding(.trailing, 6)
    case .check(let on):
      Button { tick?(line.path) } label: {
        TaskBox(done: on, priority: 0)
          .onFirstLine(of: Typography.body)
          .frame(width: NoteLook.indent + 4, alignment: .leading)
          .padding(.vertical, 5).padding(.leading, 12).contentShape(.rect)
          .padding(.vertical, -5).padding(.leading, -12)
      }
      .buttonStyle(.plain)
      .allowsHitTesting(tick != nil)
      .sensoryFeedback(.impact(weight: .light), trigger: on)
      .accessibilityLabel(on ? "Reopen \(line.text)" : "Complete \(line.text)")
      .accessibilityIdentifier("note box \(line.text)")
    }
  }

  private var begin: (() -> Void)? {
    guard let edit else { return nil }
    return { edit(line.path) }
  }

  @ViewBuilder private var words: some View {
    let text = Text(written)
      .type(NoteLook.style(line))
      .foregroundStyle(ink)
      .strikethrough(line.marker == .check(true))
      .accessibilityAddTraits(line.kind == .heading ? .isHeader : [])
    if line.diagram {
      NoteDiagram(source: line.text, edit: begin) { code(text) }
    } else if line.kind == .code {
      code(text)
    } else {
      text.modifier(Editable(edit: begin))
    }
  }

  private func code(_ text: some View) -> some View {
    text.monospaced()
      .padding(.horizontal, NoteLook.codeSide).padding(.vertical, NoteLook.codeEnds)
      .frame(maxWidth: .infinity, alignment: .leading)
      .background(Tone.muted, in: .rect(cornerRadius: Corner.row, style: .continuous))
      .modifier(Editable(edit: begin))
  }

  private var written: AttributedString {
    // An empty line keeps its height.
    guard !line.text.isEmpty else { return AttributedString(" ") }
    return line.pieces(linking: linked).reduce(into: AttributedString()) { out, piece in
      var part = AttributedString(piece.text)
      var intent: InlinePresentationIntent = []
      if piece.marks.contains(.bold) { intent.insert(.stronglyEmphasized) }
      if piece.marks.contains(.italic) { intent.insert(.emphasized) }
      if piece.marks.contains(.code) {
        intent.insert(.code)
        part.backgroundColor = Tone.muted
      }
      if !intent.isEmpty { part.inlinePresentationIntent = intent }
      if piece.marks.contains(.strike) { part.strikethroughStyle = .single }
      part.link = piece.url
      out += part
    }
  }
}

/// VoiceOver's way to edit the words, which a tap on them does.
private struct Editable: ViewModifier {
  let edit: (() -> Void)?

  func body(content: Content) -> some View {
    if let edit {
      content
        .contentShape(.rect)
        .onTapGesture { edit() }
        .accessibilityAddTraits(.isButton)
        .accessibilityHint("Edits the notes")
        .accessibilityAction { edit() }
    } else {
      content.textSelection(.enabled)
    }
  }
}

extension View {
  /// Its place under what's above it, with a bar for each quote it's in, joined to those above.
  func quoted(_ quote: Int, above: Int, gap: CGFloat) -> some View {
    padding(.leading, NoteLook.quoteStep * CGFloat(quote))
      .background(alignment: .topLeading) {
        ForEach(0..<quote, id: \.self) { n in
          Capsule().fill(Tone.border).frame(width: NoteLook.bar)
            .padding(.top, n < above ? -gap : 0)
            .offset(x: NoteLook.quoteStep * CGFloat(n))
        }
      }
      .padding(.top, gap)
  }
}

/// A table without lines: its cells are soft tiles, the header's darker. As wide as its text, else
/// its columns share the note's width; one with too many of them scrolls sideways.
private struct NoteTable: View {
  let table: NoteText.Table
  let linked: [LinkedTask]
  let tick: (([Int]) -> Void)?
  let edit: (([Int]?) -> Void)?

  var body: some View {
    ViewThatFits(in: .horizontal) {
      grid(sideways: false)
      ScrollView(.horizontal) { grid(sideways: true) }.scrollIndicators(.hidden)
    }
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("note table")
  }

  private func grid(sideways: Bool) -> some View {
    NoteGrid(table: table, sideways: sideways) { i in
      let lines = table.cells[i].lines
      VStack(alignment: .leading, spacing: 0) {
        ForEach(lines.indices, id: \.self) { n in
          NoteLine(
            line: lines[n], gap: n == 0 ? 0 : NoteLook.gap(lines[n - 1], lines[n]), linked: linked,
            tick: tick, edit: edit)
        }
      }
    }
  }
}

/// A table's tiles, with `cell` in each.
struct NoteGrid<Cell: View>: View {
  let table: NoteText.Table
  let sideways: Bool
  @ViewBuilder let cell: (Int) -> Cell

  var body: some View {
    TableLayout(
      cells: table.cells.map { ($0.row, $0.column) }, columns: table.columns, rows: table.rows,
      sideways: sideways
    ) {
      ForEach(table.cells.indices, id: \.self) { tile($0) }
    }
    .clipShape(.rect(cornerRadius: Corner.row, style: .continuous))
  }

  private func tile(_ i: Int) -> some View {
    let (align, header) = (table.cells[i].align, table.cells[i].header)
    return cell(i)
      .multilineTextAlignment(align == "right" ? .trailing : align == "center" ? .center : .leading)
      .padding(.horizontal, 9).padding(.vertical, 5)
      .frame(
        maxWidth: .infinity, maxHeight: .infinity,
        alignment: align == "right" ? .topTrailing : align == "center" ? .top : .topLeading)
      .background(header ? Tone.fillQuiet : .clear)
      .background(Tone.muted)
  }
}

nonisolated struct TableLayout: Layout {
  let cells: [(row: Int, column: Int)]
  let columns: Int
  let rows: Int
  let sideways: Bool

  private static let gap: CGFloat = 2
  private static let least: CGFloat = 60

  /// The least a table takes: with less it scrolls.
  static func least(_ columns: Int) -> CGFloat {
    least * CGFloat(columns) + gap * CGFloat(max(columns - 1, 0))
  }
  /// A column's at most in a table that scrolls.
  private static let most: CGFloat = 220

  struct Sizes {
    var widths: [CGFloat] = []
    var heights: [CGFloat] = []
    var size: CGSize {
      CGSize(
        width: widths.reduce(0, +) + gap * CGFloat(max(widths.count - 1, 0)),
        height: heights.reduce(0, +) + gap * CGFloat(max(heights.count - 1, 0)))
    }
  }

  private func sizes(_ views: Subviews, room: CGFloat) -> Sizes {
    var wanted = [Double](repeating: 0, count: columns)
    for (cell, view) in zip(cells, views) where cell.column < columns {
      let own = view.sizeThatFits(.unspecified).width.rounded(.up)
      wanted[cell.column] = max(wanted[cell.column], sideways ? min(own, Self.most) : own)
    }
    var out = Sizes()
    let gaps = Self.gap * CGFloat(max(columns - 1, 0))
    out.widths = NoteText.columns(wanted: wanted, least: Self.least, room: sideways ? .infinity : room - gaps)
      .map { CGFloat($0) }
    out.heights = [CGFloat](repeating: 0, count: rows)
    for (cell, view) in zip(cells, views) where cell.column < columns && cell.row < rows {
      let height = view.sizeThatFits(.init(width: out.widths[cell.column], height: nil)).height
      out.heights[cell.row] = max(out.heights[cell.row], height)
    }
    return out
  }

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    // Asked for the least it needs: whether it fits is decided by that, not by all of its text.
    sizes(subviews, room: proposal.width ?? 0).size
  }

  func placeSubviews(
    in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()
  ) {
    let sizes = sizes(subviews, room: bounds.width)
    for (cell, view) in zip(cells, subviews) where cell.column < columns && cell.row < rows {
      let x = sizes.widths[..<cell.column].reduce(0, +) + Self.gap * CGFloat(cell.column)
      let y = sizes.heights[..<cell.row].reduce(0, +) + Self.gap * CGFloat(cell.row)
      view.place(
        at: CGPoint(x: bounds.minX + x, y: bounds.minY + y),
        proposal: .init(width: sizes.widths[cell.column], height: sizes.heights[cell.row]))
    }
  }
}
