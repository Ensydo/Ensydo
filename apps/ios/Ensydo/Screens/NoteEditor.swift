import EnsydoKit
import SwiftUI
import UIKit

/// A note written with its looks, as on Android and the web: "- " begins a list, "**" makes words
/// bold. The core makes every edit (`NoteWriting`).
// @feature:tasks.description
struct NoteEditor: View {
  @Environment(Session.self) private var session
  @Binding var text: String
  /// The keyboard is on it.
  @Binding var writing: Bool
  let prompt: LocalizedStringResource
  let name: String
  var style = Typography.body
  /// The line that was tapped; else the caret goes to the end.
  var start: [Int]?
  @State private var page = Page()
  @State private var link: LinkEdit?
  @State private var room: CGFloat = 0

  @Observable final class Page {
    @ObservationIgnored var note: NoteWriting?
    /// The text view that has the keyboard.
    @ObservationIgnored weak var active: NoteField?
    /// A keyboard is putting the note's first characters together: they aren't in its text yet.
    var composing = false
  }

  /// A link being changed.
  struct LinkEdit {
    let link: NoteText.Link
    let path: [Int]
    var text: String
    var address: String
  }

  var body: some View {
    let note = page.note ?? open()
    ZStack(alignment: .topLeading) {
      if text.isEmpty, !page.composing {
        Text(prompt).type(style).foregroundStyle(Tone.mutedForeground)
          .allowsHitTesting(false).accessibilityHidden(true)
      }
      if let note {
        let parts = note.parts
        VStack(alignment: .leading, spacing: 0) {
          ForEach(parts.indices, id: \.self) { i in
            switch parts[i] {
            case .lines(let field): lines(note, field, i, above: i == 0 ? nil : parts[i - 1])
            case .table(let table): grid(note, table, i)
            }
          }
        }
      } else {
        Text(verbatim: text).type(style)
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { room = $0 }
    .onChange(of: text) { _, new in page.note?.load(new) }
    .onChange(of: writing) { _, on in
      if on, page.active == nil { page.note?.enter(start) }
    }
    .alert(
      "Edit link", isPresented: .init(get: { link != nil }, set: { if !$0 { link = nil } }),
      presenting: link
    ) { edit in
      TextField("Text", text: .init(get: { link?.text ?? "" }, set: { link?.text = $0 }))
      TextField("Link address", text: .init(get: { link?.address ?? "" }, set: { link?.address = $0 }))
        .keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
      Button("Save") { change(link ?? edit) }
      Button("Cancel", role: .cancel) {}
    }
  }

  /// What the keyboard is still putting together goes into the text: before it's saved or its field
  /// goes, not while someone writes on, as it ends what's being put together.
  static func settle() { NoteField.active?.settle() }

  private func open() -> NoteWriting? {
    let note = NoteWriting(text, server: session.server)
    note?.enter(start)
    page.note = note
    return note
  }

  private func lines(
    _ note: NoteWriting, _ field: NoteWriting.Field, _ part: Int, above: NoteWriting.Part?
  ) -> some View {
    let heads = field.lines.first?.kind == .heading
    let gap = above == nil ? 0 : heads ? NoteLook.headingGap : NoteLook.blockGap
    return self.field(note, part, nil, .natural).padding(.top, gap)
  }

  private func grid(_ note: NoteWriting, _ table: NoteText.Table, _ part: Int) -> some View {
    let lead = NoteLook.indent * CGFloat(table.depth)
    let left = room - lead - NoteLook.quoteStep * CGFloat(table.quote)
    let sideways = TableLayout.least(table.columns) > left
    // The same views whether it scrolls or not, so the keyboard stays in its cell. A scroll view
    // that scrolls in no direction would be 10 points high, whatever is in it.
    return ScrollView(.horizontal) {
      NoteGrid(table: table, sideways: sideways) { i in
        field(note, part, i, NoteEditor.align(table.cells[i].align))
      }
      .frame(width: sideways ? nil : max(left, 0), alignment: .leading)
    }
    .scrollDisabled(!sideways)
    .scrollIndicators(.hidden)
    .fixedSize(horizontal: false, vertical: true)
    .padding(.leading, lead)
    .quoted(table.quote, above: 0, gap: part == 0 ? 0 : NoteLook.blockGap)
  }

  private func field(
    _ note: NoteWriting, _ part: Int, _ cell: Int?, _ align: NSTextAlignment
  ) -> some View {
    NoteFieldView(
      note: note, page: page, field: note.field(part, cell: cell), part: part, cell: cell,
      align: align, style: style, name: cell == nil ? name : name + " cell",
      label: String(localized: prompt), writing: $writing,
      edited: { if text != note.markdown { text = note.markdown } },
      current: { note.load(text) },
      relink: { link = LinkEdit(link: $0, path: $1, text: $0.text, address: $0.address) })
  }

  private static func align(_ name: String?) -> NSTextAlignment {
    switch name {
    case "right": .right
    case "center": .center
    default: .natural
    }
  }

  private func change(_ edit: LinkEdit) {
    Self.settle()
    guard let note = page.note else { return }
    note.link(edit.link, at: edit.path, text: edit.text, address: edit.address)
    if text != note.markdown { text = note.markdown }
  }
}

/// A run of lines, or a table's cell, in the text view that writes it.
private struct NoteFieldView: UIViewRepresentable {
  let note: NoteWriting
  let page: NoteEditor.Page
  let field: NoteWriting.Field?
  let part: Int
  let cell: Int?
  let align: NSTextAlignment
  let style: TypeStyle
  let name: String
  let label: String
  @Binding var writing: Bool
  let edited: () -> Void
  let current: () -> Void
  let relink: (NoteText.Link, [Int]) -> Void
  @Environment(\.openURL) private var openURL

  func makeUIView(context: Context) -> NoteField { NoteField() }

  func updateUIView(_ view: NoteField, context: Context) {
    view.note = note
    view.place = (part, cell)
    view.base = style
    view.align = align
    view.page = page
    view.edited = edited
    view.current = current
    view.relink = relink
    view.open = { openURL($0) }
    view.written = { on in if writing != on { writing = on } }
    view.text.accessibilityIdentifier = name
    view.text.accessibilityLabel = label
    view.show(field)
    view.focus(writing)
  }

  func sizeThatFits(_ proposal: ProposedViewSize, uiView: NoteField, context: Context) -> CGSize? {
    uiView.size(in: proposal.width.map { $0.isFinite ? $0 : nil } ?? nil)
  }
}

/// The text view, what stands beside its lines and the boxes to tick.
final class NoteField: UIView, UITextViewDelegate {
  var note: NoteWriting?
  var place: (part: Int, cell: Int?) = (0, nil)
  var base = Typography.body
  var align: NSTextAlignment = .natural
  weak var page: NoteEditor.Page?
  var edited: () -> Void = {}
  /// The note is what the binding has: a change from elsewhere can be there and not yet in the note.
  var current: () -> Void = {}
  var relink: (NoteText.Link, [Int]) -> Void = { _, _ in }
  var open: (URL) -> Void = { _ in }
  var written: (Bool) -> Void = { _ in }

  let text = NoteTextView(usingTextLayoutManager: false)
  private let beside = Beside()
  private var boxes: [BoxButton] = []
  private var shown: NoteWriting.Field?
  /// The text view is being set, not typed in.
  private var setting = false
  /// All of it is drawn anew the next time: the text size or light and dark changed.
  private var anew = false
  /// The one with the keyboard.
  fileprivate(set) static weak var active: NoteField?

  init() {
    super.init(frame: .zero)
    isOpaque = false
    beside.owner = self
    beside.isOpaque = false
    beside.backgroundColor = .clear
    beside.contentMode = .redraw
    text.delegate = self
    text.owner = self
    text.backgroundColor = .clear
    text.isScrollEnabled = false
    text.textContainerInset = .zero
    text.textContainer.lineFragmentPadding = 0
    text.layoutManager.usesFontLeading = false
    text.smartDashesType = .no
    text.smartQuotesType = .no
    text.smartInsertDeleteType = .no
    // iOS puts a word it suggests into the text as if it were being typed.
    text.inlinePredictionType = .no
    text.autocapitalizationType = .sentences
    text.tintColor = UIColor(Tone.link)
    text.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
    addSubview(beside)
    addSubview(text)
    registerForTraitChanges([UITraitUserInterfaceStyle.self, UITraitPreferredContentSizeCategory.self]) {
      (view: NoteField, _) in
      view.anew = true
      view.show(view.shown)
    }
  }

  required init?(coder: NSCoder) { fatalError("made in code") }

  fileprivate var ink: NoteInk { NoteInk(traits: traitCollection, base: base, align: align) }

  // MARK: Showing

  /// The field as it is now. What's the same in it stays untouched, and so does the keyboard.
  func show(_ field: NoteWriting.Field?) {
    if !setting, let shown, text.textStorage.string != shown.text {
      // Something typed that nobody was told of: it goes into the note first, once this update is
      // through.
      DispatchQueue.main.async { [weak self] in
        if self?.text.markedTextRange == nil { self?.take() }
      }
    } else {
      draw(field)
    }
  }

  private func draw(_ field: NoteWriting.Field?) {
    guard let field, anew || field != shown || text.textStorage.string != field.text
    else { return choose() }
    // The keyboard is still putting a character together: it's shown once that's done.
    guard text.markedTextRange == nil else { return }
    setting = true
    let (ink, old, new) = (ink, anew ? [] : shown?.lines ?? [], field.lines)
    anew = false
    let storage = text.textStorage
    let changed = NoteWriting.change(from: storage.string, to: field.text, caret: 0)
    if changed != nil { text.inputDelegate?.textWillChange(text) }
    storage.beginEditing()
    if let changed {
      storage.replaceCharacters(
        in: NSRange(location: changed.range.lowerBound, length: changed.range.count), with: changed.text)
    }
    var top = 0
    while top < min(old.count, new.count), old[top].looks(as: new[top]) { top += 1 }
    var bottom = 0
    while bottom < min(old.count, new.count) - top,
      old[old.count - 1 - bottom].looks(as: new[new.count - 1 - bottom])
    { bottom += 1 }
    // The line under a changed one as well: its room depends on what's above.
    var last = min(new.count, new.count - bottom + 1)
    if let changed {
      let end = changed.range.lowerBound + changed.text.utf16.count
      top = min(top, field.place(changed.range.lowerBound).line)
      last = max(last, field.place(end).line + 1)
    }
    for (i, start) in field.starts.enumerated() where i >= top && i < last {
      let words = ink.written(new[i], above: i == 0 ? nil : new[i - 1], end: i < new.count - 1)
      words.enumerateAttributes(in: NSRange(location: 0, length: words.length)) { look, range, _ in
        storage.setAttributes(look, range: NSRange(location: start + range.location, length: range.length))
      }
    }
    storage.endEditing()
    if changed != nil { text.inputDelegate?.textDidChange(text) }
    let half = new.first.map(ink.extra) ?? 0
    text.textContainerInset = UIEdgeInsets(
      top: half / 2 + (new.first?.kind == .code ? NoteLook.codeEnds : 0), left: 0,
      bottom: half / 2 + (new.last?.kind == .code ? NoteLook.codeEnds : 0), right: 0)
    shown = field
    setting = false
    fitBoxes()
    choose()
    invalidateIntrinsicContentSize()
    setNeedsLayout()
    beside.setNeedsDisplay()
  }

  /// The caret where the note has it.
  private func choose() {
    guard let note, let shown, text.markedTextRange == nil, text.isFirstResponder,
      let range = note.selection(in: shown)
    else { return }
    let wanted = NSRange(location: range.lowerBound, length: range.count)
    setting = true
    if text.selectedRange != wanted {
      text.inputDelegate?.selectionWillChange(text)
      text.selectedRange = wanted
      text.inputDelegate?.selectionDidChange(text)
    }
    let (at, _) = shown.place(range.lowerBound)
    let marks = note.next ?? shown.lines[at].marks(before: range.lowerBound - shown.starts[at])
    text.typingAttributes = ink.attributes(
      shown.lines[at], above: at == 0 ? nil : shown.lines[at - 1], marks: marks)
    setting = false
  }

  /// The keyboard comes to the field the caret is in, and leaves with `writing`. A tap on the text
  /// brings it too: `writing` only follows then, so nothing but a change of it counts.
  func focus(_ writing: Bool) {
    let changed = writing != wanted
    wanted = writing
    guard let note, let shown else { return }
    if writing {
      guard changed || page?.active != nil, window != nil, !text.isFirstResponder,
        note.selection(in: shown) != nil
      else { return }
      begin()
    } else if changed, text.isFirstResponder {
      // After the update: what's still being put together changes the text as it ends.
      DispatchQueue.main.async { [weak self] in
        if let self, !wanted { text.resignFirstResponder() }
      }
    }
  }
  private var wanted = false

  /// After the update: a text view that takes the keyboard changes what's being drawn.
  private func begin() {
    DispatchQueue.main.async { [weak self] in
      guard let self, wanted, window != nil, let note, let shown, note.selection(in: shown) != nil
      else { return }
      text.becomeFirstResponder()
      choose()
      reveal()
    }
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    // Made for a tap: the keyboard comes with it.
    if window != nil, wanted { begin() }
  }

  func size(in width: CGFloat?) -> CGSize {
    let most = CGSize(width: width ?? 10_000, height: .greatestFiniteMagnitude)
    let fit = text.sizeThatFits(most)
    return CGSize(width: width ?? fit.width.rounded(.up) + 2, height: fit.height.rounded(.up))
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    beside.frame = bounds
    text.frame = bounds
    placeBoxes()
    beside.setNeedsDisplay()
  }

  // MARK: Beside the lines

  /// A line's place: its words' top and bottom, and the middle of its first row.
  fileprivate func rows() -> [(line: NoteText.Line, top: CGFloat, bottom: CGFloat, middle: CGFloat)] {
    guard let shown else { return [] }
    text.layoutManager.ensureLayout(for: text.textContainer)
    return zip(shown.lines, shown.starts).map { line, start in
      let font = ink.font(line)
      let end = start + line.text.utf16.count
      let (first, last) = (text.baseline(start, font), text.baseline(max(start, end - 1), font))
      let top = first - font.ascender
      return (line, top, last - font.descender, top + font.lineHeight / 2)
    }
  }

  private func fitBoxes() {
    let checks = (shown?.lines ?? []).filter { if case .check = $0.marker { true } else { false } }
    while boxes.count > checks.count { boxes.removeLast().removeFromSuperview() }
    while boxes.count < checks.count {
      let box = BoxButton()
      box.addAction(
        UIAction { [weak self, weak box] _ in
          guard let self, let line = box?.line else { return }
          settle()
          guard let now = box?.line, now.text == line.text else { return }
          UIImpactFeedbackGenerator(style: .light).impactOccurred()
          self.note?.tick(now.path)
          self.took()
        }, for: .touchUpInside)
      addSubview(box)
      boxes.append(box)
    }
    for (box, line) in zip(boxes, checks) { box.show(line, traits: traitCollection) }
  }

  private func placeBoxes() {
    let places = rows().filter { if case .check = $0.line.marker { true } else { false } }
    for (box, row) in zip(boxes, places) {
      let side = box.side
      let left = ink.lead(row.line) - NoteLook.indent - 4
      box.frame = CGRect(
        x: left - 12, y: row.middle - side / 2 - 8, width: NoteLook.indent + 16, height: side + 16)
      box.inset = 12
    }
  }

  // MARK: Writing

  /// After an edit: what it is now, here at once and in the note's text.
  fileprivate func took() {
    guard let note else { return }
    let field = note.field(place.part, cell: place.cell)
    // Its place is gone, and what it says is in the note: not a second time.
    if field == nil { shown = nil }
    draw(field)
    edited()
    DispatchQueue.main.async { [weak self] in self?.reveal() }
  }

  /// What the text view says and the note doesn't yet. The note may have changed elsewhere since
  /// this was shown (`NoteWriting.typed` finds the place).
  @discardableResult private func take() -> Bool {
    guard !setting, let note, let shown, text.textStorage.string != shown.text else { return false }
    let caret = text.selectedRange.location + text.selectedRange.length
    current()
    note.typed(text.textStorage.string, caret: caret, over: shown, at: place.part, cell: place.cell)
    took()
    return true
  }

  /// Before anything but typing changes the note, and before it's saved: all that's typed is in it,
  /// and what's here is the note as it is.
  func settle() {
    if text.markedTextRange != nil { text.unmarkText() }
    if page?.composing == true { page?.composing = false }
    if take() { return }
    current()
    if let note, let field = note.field(place.part, cell: place.cell), field != shown { draw(field) }
  }

  fileprivate func press(_ key: NoteWriting.Key) {
    settle()
    note?.press(key)
    took()
  }

  fileprivate func put(_ words: String) {
    settle()
    guard let note, let shown else { return }
    note.change(Range(text.selectedRange) ?? 0..<0, to: words, in: shown)
    took()
  }

  fileprivate func paste(_ words: String, html: String?) {
    settle()
    guard let note, let shown else { return FocusLog.paste(.nowhere) }
    let before = note.markdown
    note.paste(words, html: html, over: Range(text.selectedRange) ?? 0..<0, in: shown)
    took()
    FocusLog.paste(note.markdown == before ? .nothing : .done)
  }

  fileprivate func toggle(_ mark: NoteText.Mark) {
    settle()
    guard let note, let shown else { return }
    note.toggle(mark, over: Range(text.selectedRange) ?? 0..<0, in: shown)
    took()
  }

  fileprivate func back(_ again: Bool) {
    settle()
    if again { note?.redo() } else { note?.undo() }
    took()
  }

  /// The caret stays over the keyboard as the note grows.
  private func reveal() {
    guard text.isFirstResponder, let end = text.selectedTextRange?.end else { return }
    var above = superview
    while let view = above, (view as? UIScrollView)?.isScrollEnabled != true { above = view.superview }
    guard let page = above as? UIScrollView else { return }
    page.layoutIfNeeded()
    let caret = text.caretRect(for: end)
    guard caret.minY.isFinite else { return }
    page.scrollRectToVisible(text.convert(caret, to: page).insetBy(dx: 0, dy: -16), animated: false)
  }

  func textViewDidChange(_ view: UITextView) {
    let composing = view.markedTextRange != nil
    if page?.composing != composing { page?.composing = composing }
    if !composing { take() }
  }

  /// The note's field is the one that's shown, so a place in it is the note's too.
  private var fits: Bool { note?.field(place.part, cell: place.cell) == shown }

  func textViewDidChangeSelection(_ view: UITextView) {
    // While something is typed it's no move: the text says more then.
    guard !setting, view.markedTextRange == nil, let note, let shown, view.isFirstResponder,
      view.textStorage.string == shown.text, fits, let range = Range(view.selectedRange)
    else { return }
    note.move(to: range, in: shown)
  }

  func textViewDidBeginEditing(_ view: UITextView) {
    page?.active = self
    Self.active = self
    if fits, let note, let shown, note.selection(in: shown) == nil, let range = Range(view.selectedRange) {
      note.move(to: range, in: shown)
    }
    DispatchQueue.main.async { [weak self] in self?.written(true) }
    if let words = Launch.composing {
      Launch.composing = nil
      DispatchQueue.main.asyncAfter(deadline: .now() + 1) { [weak self] in
        self?.text.setMarkedText(words, selectedRange: NSRange(location: words.utf16.count, length: 0))
      }
    }
  }

  func textViewDidEndEditing(_ view: UITextView) {
    settle()
    if Self.active === self { Self.active = nil }
    if page?.active === self { page?.active = nil }
    DispatchQueue.main.async { [weak self] in
      guard let self else { return }
      if self.page?.active == nil { self.written(false) }
    }
  }

  func textView(
    _ view: UITextView, editMenuForTextIn range: NSRange, suggestedActions: [UIMenuElement]
  ) -> UIMenu? {
    var own: [UIMenuElement] = []
    if range.length > 0 {
      own.append(
        UIMenu(
          title: String(localized: "Format"),
          children: [
            look(String(localized: "Bold"), .bold), look(String(localized: "Italic"), .italic),
            look(String(localized: "Strikethrough"), .strike), look(String(localized: "Code"), .code),
          ]))
    }
    if let note, let shown, let at = Range(range), let (link, path) = note.link(at: at, in: shown) {
      if let url = link.url {
        own.append(UIAction(title: String(localized: "Open link")) { [weak self] _ in self?.open(url) })
      }
      own.append(
        UIAction(title: String(localized: "Edit link")) { [weak self] _ in self?.relink(link, path) })
      own.append(
        UIAction(title: String(localized: "Remove link")) { [weak self] _ in
          guard let self else { return }
          settle()
          guard fits else { return }
          self.note?.link(link, at: path, text: link.text, address: "")
          took()
        })
    }
    return UIMenu(children: own + suggestedActions)
  }

  private func look(_ title: String, _ mark: NoteText.Mark) -> UIAction {
    UIAction(title: title) { [weak self] _ in self?.toggle(mark) }
  }
}

final class NoteTextView: UITextView {
  weak var owner: NoteField?
  private lazy var steps = Steps(self)

  override var undoManager: UndoManager? { steps }

  /// Undo is the note's: the text view's own steps would be of a text that's drawn anew.
  final class Steps: UndoManager, @unchecked Sendable {
    private weak var view: NoteTextView?
    init(_ view: NoteTextView) {
      self.view = view
      super.init()
      disableUndoRegistration()
    }
    nonisolated override var canUndo: Bool {
      MainActor.assumeIsolated { view?.owner?.note?.canUndo ?? false }
    }
    nonisolated override var canRedo: Bool {
      MainActor.assumeIsolated { view?.owner?.note?.canRedo ?? false }
    }
    nonisolated override func undo() { MainActor.assumeIsolated { view?.owner?.back(false) } }
    nonisolated override func redo() { MainActor.assumeIsolated { view?.owner?.back(true) } }
  }

  override func deleteBackward() {
    let first = selectedRange == NSRange(location: 0, length: 0) && markedTextRange == nil
    if first { owner?.press(.backspace) } else { super.deleteBackward() }
  }

  override func paste(_ sender: Any?) {
    let board = UIPasteboard.general
    let html = board.data(forPasteboardType: "public.html").map { String(decoding: $0, as: UTF8.self) }
    guard let words = board.string ?? board.url?.absoluteString else {
      FocusLog.paste(.empty)
      return super.paste(sender)
    }
    FocusLog.paste(.words)
    owner?.paste(words, html: html)
  }

  override func canPerformAction(_ action: Selector, withSender sender: Any?) -> Bool {
    let can = super.canPerformAction(action, withSender: sender)
    if action == #selector(paste(_:)) { FocusLog.paste(can ? .offered : .refused) }
    return can
  }

  /// Where the words at a place stand, whose font it is for the empty line at the end.
  func baseline(_ at: Int, _ font: UIFont) -> CGFloat {
    let length = textStorage.length
    if at >= length, length == 0 || textStorage.string.hasSuffix("\n") {
      return layoutManager.extraLineFragmentRect.minY + textContainerInset.top + font.ascender
    }
    let glyph = layoutManager.glyphIndexForCharacter(at: min(at, length - 1))
    return layoutManager.lineFragmentRect(forGlyphAt: glyph, effectiveRange: nil).minY
      + layoutManager.location(forGlyphAt: glyph).y + textContainerInset.top
  }

  /// As high as the words, not as the line with the room around it.
  override func caretRect(for position: UITextPosition) -> CGRect {
    var rect = super.caretRect(for: position)
    let at = offset(from: beginningOfDocument, to: position)
    let near = min(at, textStorage.length - 1)
    let own = near < 0 ? nil : textStorage.attribute(.font, at: near, effectiveRange: nil) as? UIFont
    let last = at >= textStorage.length ? typingAttributes[.font] as? UIFont : nil
    guard let font = last ?? own else { return rect }
    rect.origin.y = baseline(at, font) - font.ascender
    rect.size.height = font.lineHeight
    return rect
  }

  override var keyCommands: [UIKeyCommand]? {
    func key(_ input: String, _ flags: UIKeyModifierFlags, _ action: Selector) -> UIKeyCommand {
      let key = UIKeyCommand(input: input, modifierFlags: flags, action: action)
      key.wantsPriorityOverSystemBehavior = true
      return key
    }
    return [
      key("b", .command, #selector(bold)), key("i", .command, #selector(slanted)),
      key("s", [.command, .shift], #selector(struck)), key("e", .command, #selector(code)),
      key("\r", .shift, #selector(breaks)), key("\t", [], #selector(deeper)),
      key("\t", .shift, #selector(higher)),
    ]
  }

  /// Command+Return, Search and Settings: nothing around it hears them from here.
  override func pressesBegan(_ presses: Set<UIPress>, with event: UIPressesEvent?) {
    let mine = presses.filter { press in
      guard let command = press.key.flatMap({ KeyCommand($0) }) else { return false }
      return Front.command(command, in: window)
    }
    if mine.count < presses.count { super.pressesBegan(presses.subtracting(mine), with: event) }
  }

  @objc private func bold() { owner?.toggle(.bold) }
  @objc private func slanted() { owner?.toggle(.italic) }
  @objc private func struck() { owner?.toggle(.strike) }
  @objc private func code() { owner?.toggle(.code) }
  @objc private func breaks() { owner?.put("\u{2028}") }
  @objc private func deeper() { owner?.press(.tab) }
  @objc private func higher() { owner?.press(.shiftTab) }
}

/// The dots, numbers, quotes' bars and code's ground.
private final class Beside: UIView {
  weak var owner: NoteField?

  override func draw(_ rect: CGRect) {
    guard let owner, let context = UIGraphicsGetCurrentContext() else { return }
    let (ink, rows) = (owner.ink, owner.rows())
    for (i, row) in rows.enumerated() {
      let line = row.line
      let lead = ink.lead(line)
      for n in 0..<line.quote {
        let joined = i > 0 && rows[i - 1].line.quote > n
        let top = joined ? rows[i - 1].bottom : row.top
        UIColor(Tone.border).setFill()
        UIBezierPath(
          roundedRect: CGRect(
            x: NoteLook.quoteStep * CGFloat(n), y: top, width: NoteLook.bar, height: row.bottom - top),
          cornerRadius: NoteLook.bar / 2
        ).fill()
      }
      if line.kind == .code {
        let left = lead - NoteLook.codeSide
        UIColor(Tone.muted).setFill()
        UIBezierPath(
          roundedRect: CGRect(
            x: left, y: row.top - NoteLook.codeEnds, width: bounds.width - left,
            height: row.bottom - row.top + 2 * NoteLook.codeEnds),
          cornerRadius: Corner.row
        ).fill()
      }
      switch line.marker {
      case .none, .check: break
      case .bullet:
        ink.ink(line).setFill()
        context.fillEllipse(
          in: CGRect(x: lead - NoteLook.indent / 2 - 2.5, y: row.middle - 2.5, width: 5, height: 5))
      case .number(let n):
        let style = ink.base
        let words = NSAttributedString(
          string: "\(n).",
          attributes: [
            .font: UIFont.monospacedDigitSystemFont(ofSize: style.size * ink.scale(style), weight: .regular),
            .foregroundColor: ink.ink(line),
          ])
        let size = words.size()
        words.draw(at: CGPoint(x: lead - 6 - size.width, y: row.middle - size.height / 2))
      }
    }
  }
}

/// A box beside a line, as large to a finger as in `NoteView`.
private final class BoxButton: UIButton {
  private(set) var line: NoteText.Line?
  private(set) var side: CGFloat = 19
  var inset: CGFloat = 0 { didSet { if inset != oldValue { setNeedsLayout() } } }
  private var drawn: (Bool, UIUserInterfaceStyle, UIContentSizeCategory)?

  func show(_ line: NoteText.Line, traits: UITraitCollection) {
    self.line = line
    let on = line.marker == .check(true)
    accessibilityLabel =
      on ? String(localized: "Reopen \(line.text)") : String(localized: "Complete \(line.text)")
    accessibilityIdentifier = "note box \(line.text)"
    let look = (on, traits.userInterfaceStyle, traits.preferredContentSizeCategory)
    if let drawn, drawn == look { return }
    drawn = look
    let box = ImageRenderer(
      content: TaskBox(done: on, priority: 0)
        .environment(\.colorScheme, traits.userInterfaceStyle == .dark ? .dark : .light)
        .environment(\.dynamicTypeSize, DynamicTypeSize(traits.preferredContentSizeCategory) ?? .large))
    box.scale = traits.displayScale
    setImage(box.uiImage?.withRenderingMode(.alwaysOriginal), for: .normal)
    side = box.uiImage?.size.width ?? 19
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    imageView?.frame = CGRect(x: inset, y: (bounds.height - side) / 2, width: side, height: side)
  }
}
