import EnsydoKit
import SwiftUI
import UIKit

extension View {
  /// The round plus at the bottom of a page: a task added with it lands on that page. Held, it
  /// asks what to add. `section` is the list on screen, where that can get one.
  /// `notes`: the page holds notes alone, so a new one is made at once and opened.
  /// `added` hears of each, by its id.
  func addButton(
    from: AddedFrom, section list: String? = nil, over: Bool = false, notes: Bool = false,
    added: @escaping (String) -> Void
  ) -> some View {
    modifier(AddButton(from: from, list: list, over: over, notes: notes, added: added))
  }
}

extension Session {
  /// A new note is made at once: it's written in its card.
  func newNote(from: AddedFrom) async -> String? {
    let day = Formats.shared.day(.now)
    return await add(String(localized: "New note \(day)"), from: from, note: true)
  }
}

private struct AddButton: ViewModifier {
  let from: AddedFrom
  let list: String?
  /// Over a page that doesn't scroll, which keeps its height.
  let over: Bool
  let notes: Bool
  let added: (String) -> Void
  @State private var adding = false
  @State private var routine = false
  @State private var naming = false
  @State private var section = ""
  @Environment(Session.self) private var session
  @Environment(OpenCard.self) private var card
  @Environment(Picking.self) private var picking: Picking?

  func body(content: Content) -> some View {
    content
      .safeAreaInset(edge: .bottom, alignment: .trailing, spacing: over ? 0 : nil) {
        if !over { plus }
      }
      .overlay(alignment: .bottomTrailing) { if over { plus } }
      .sensoryFeedback(.impact(weight: .light), trigger: adding) { _, now in now }
      .sheet(isPresented: $adding) { AddSheet(from: from, session: session, onAdd: added) }
      .background {
        // A view of its own: one view's sheets would take each other's place.
        Color.clear
          .sheet(isPresented: $routine) {
            RoutineEditorSheet(session: session, list: list).says().tint(Tone.primaryText)
          }
          .unsaved(naming)
          .alert("New section", isPresented: $naming) {
            TextField("Section name", text: $section)
            Button("Add") {
              let name = section.trimmingCharacters(in: .whitespacesAndNewlines)
              if let list, !name.isEmpty { session.addSection(to: list, name: name) }
            }
            Button("Cancel", role: .cancel) {}
          }
      }
      .onAppear { if Launch.add != nil, from == .today { adding = true } }
  }

  @ViewBuilder private var plus: some View {
    if picking?.on == true {
    } else if notes {
      PlusButton("New note", action: note).accessibilityIdentifier("add note")
    } else {
      PlusButton("Add task") { adding = true } menu: { kinds }
        .accessibilityIdentifier("add")
        .accessibilityValue(adding ? "on" : "off")
        .guideMark(
          .plus, beside: .init(top: 0, leading: 0, bottom: 12, trailing: 20), used: adding)
    }
  }

  // @feature:tasks.add-hold-menu
  /// The one used most is nearest the thumb.
  @ViewBuilder private var kinds: some View {
    if list != nil {
      Button {
        section = ""
        naming = true
      } label: {
        kind("Section", .section)
      }
    }
    Button { routine = true } label: { kind("Routine", .routines) }
    Button(action: note) { kind("Note", .note) }
    Button { adding = true } label: { kind("Task", .task) }
  }

  private func kind(_ name: LocalizedStringKey, _ icon: Icon) -> some View {
    Label { Text(name) } icon: { icon.image() }
  }

  private func note() {
    Task {
      guard let id = await session.newNote(from: from) else { return }
      added(id)
      card.open(note: id)
    }
  }
}

/// The round plus over a page's end.
struct PlusButton<Held: View>: View {
  let name: LocalizedStringKey
  let action: () -> Void
  /// What it offers when it's held.
  let menu: Held

  init(
    _ name: LocalizedStringKey, action: @escaping () -> Void, @ViewBuilder menu: () -> Held
  ) {
    self.name = name
    self.action = action
    self.menu = menu()
  }

  var body: some View {
    Button(action: action) {
      Glyph(.add, 28)
        .foregroundStyle(Tone.primaryForeground)
        .frame(width: 60, height: 60)
        .background(Tone.primary, in: .circle)
        .shadow(color: .black.opacity(0.22), radius: 10, y: 5)
        .contentShape(.contextMenuPreview, .circle)
    }
    .buttonStyle(PlusPress())
    // With nothing in it there's none.
    .contextMenu { menu }
    .menuOrder(.fixed)
    .accessibilityLabel(name)
    .padding(.trailing, 20)
    .padding(.bottom, 12)
  }
}

extension PlusButton where Held == EmptyView {
  init(_ name: LocalizedStringKey, action: @escaping () -> Void) {
    self.init(name, action: action) { EmptyView() }
  }
}

private struct PlusPress: ButtonStyle {
  func makeBody(configuration: Configuration) -> some View {
    configuration.label.scaleEffect(configuration.isPressed ? 0.93 : 1)
      .animation(.snappy(duration: 0.15), value: configuration.isPressed)
  }
}

/// A new task: type it, dates and tags in it are read as you go. ✓ and Return add it and close,
/// + stays for the next one.
/// Shaped like the card the task gets, with the same tools.
struct AddSheet: View {
  let from: AddedFrom
  let onAdd: (String) -> Void
  @Environment(Session.self) private var session
  @Environment(\.dismiss) private var dismiss
  @State private var new: NewTask
  @State private var text = Launch.add ?? ""
  @State private var draft = NewTask.Draft()
  @State private var newLine = ""
  @State private var added = 0
  @State private var failed = false
  /// On its way, and the sheet closes with it.
  @State private var closing = false
  /// Closed: what comes back is kept for the next time.
  @State private var gone = false
  @State private var dating: WhenPage?
  @State private var tagging = false
  @State private var assigning = false
  /// Whom the new task can be given to.
  @State private var others: Assignees
  @State private var content: CGFloat = 110
  @State private var foot: CGFloat = 60
  @FocusState private var focus: Field?
  @State private var journal = ""
  @State private var began = Date.now

  private func note(_ what: String) {
    journal += "\(what) \(Int(Date.now.timeIntervalSince(began) * 1000)); "
  }

  private enum Field: Hashable { case title, notes, newLine }

  init(from: AddedFrom, session: Session, onAdd: @escaping (String) -> Void) {
    self.from = from
    self.onAdd = onAdd
    _new = State(initialValue: NewTask(from: from, session))
    _others = State(initialValue: Assignees(session.hub))
  }

  private var blank: Bool { text.allSatisfy(\.isWhitespace) }
  private var ready: Bool { !blank || written.filled }
  private var fit: CGFloat { min(content + foot, 600) }

  /// With the line still in "Add item".
  private var written: NewTask.Draft {
    var all = draft
    if !newLine.allSatisfy(\.isWhitespace) { all.lines.append(.init(newLine)) }
    return all
  }

  var body: some View {
    ScrollView {
      card.onGeometryChange(for: CGFloat.self) { $0.size.height } action: { content = $0 }
    }
    .scrollBounceBehavior(.basedOnSize)
    .safeAreaInset(edge: .bottom, spacing: 0) {
      VStack(alignment: .leading, spacing: 0) {
        if session.guide.beat == .add { GuideTyping(text: $text, when: new.card?.when.chip) }
        facts
        band
      }
      .background(Tone.card)
      .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { foot = $0 }
    }
    .animation(.snappy, value: new.card)
    .presentationDetents([.height(fit)])
    .presentationDragIndicator(.visible)
    .presentationBackground(Tone.card)
    .sensoryFeedback(.success, trigger: added)
    .onAppear {
      session.guide.typing()
      if blank, let kept = session.takeUnadded() {
        text = kept.title
        draft = kept.rest
        new.restore(kept.rest)
      }
      new.retitle(text)
      Ended.watch()
      note("appear")
      focus = .title
      note(focus == .title ? "set" : "asked")
    }
    .onChange(of: focus) { _, now in note(now.map { "\($0)" } ?? "none") }
    .onReceive(
      NotificationCenter.default.publisher(for: UITextField.textDidBeginEditingNotification)
        .merge(
          with: NotificationCenter.default.publisher(
            for: UITextView.textDidBeginEditingNotification))
    ) { _ in
      note("editing")
      // A keyboard that comes late, as on a machine too slow for it.
      let late = UserDefaults.standard.double(forKey: "latekeyboard")
      if late > 0 {
        Thread.sleep(forTimeInterval: late)
        note("slept")
      }
    }
    .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillHideNotification))
    { _ in note("hides") }
    .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardDidShowNotification)) {
      _ in note("keyboard")
    }
    .task {
      try? await Task.sleep(for: .seconds(6))
      if Task.isCancelled { return }
      note("at 6 s \(focus.map { "\($0)" } ?? "none")")
      if focus == nil { focus = .title }
    }
    .overlay(alignment: .top) {
      Text(verbatim: ".").opacity(0.02).accessibilityIdentifier("journal")
        .accessibilityLabel(journal)
      Text(verbatim: ".").opacity(0.02).accessibilityIdentifier("ended")
        .accessibilityLabel(journal.isEmpty ? "" : Ended.stack)
    }
    .onDisappear(perform: keep)
    .unsaved(ready)
    .onChange(of: text) {
      if !blank { failed = false }
      new.retitle(text)
    }
    .sheet(item: $dating, onDismiss: { focus = .title }) { page in
      if let card = new.card { WhenSheet(Dates(card), first: page) { new.pick(.when($0)) } }
    }
    .sheet(isPresented: $tagging, onDismiss: { focus = .title }) {
      TagSheet(draft: new.card?.row.tags ?? [], hub: session.hub) { new.pick(.tag($0, add: $1)) }
    }
    .sheet(isPresented: $assigning, onDismiss: { focus = .title }) {
      AssignSheet(people: others.people, current: new.card?.assignee?.id) {
        new.pick(.assignee($0))
      }
    }
    .task(id: place?.id) { await others.run(place?.id) }
  }

  private var card: some View {
    VStack(alignment: .leading, spacing: 0) {
      HStack(alignment: .top, spacing: 10) {
        TaskBox(done: false, priority: new.card?.row.priority ?? 0)
          .onFirstLine(of: Typography.cardTitle)
          .accessibilityHidden(true)
        TextField("New task", text: $text, prompt: .quiet("New task"), axis: .vertical)
          .type(Typography.cardTitle)
          .focused($focus, equals: .title)
          .submitLabel(.done)
          .lineLimit(4)
          // Before the marks, or their text goes by this name too.
          .accessibilityIdentifier("new task")
          .background(alignment: .topLeading) { marks }
          .overlay(alignment: .topLeading) { markTaps }
          .onChange(of: text) {
            // A title is one line: Return adds it.
            guard text.contains(where: \.isNewline) else { return }
            text = text.split(whereSeparator: \.isNewline).joined(separator: " ")
            add()
          }
      }
      .padding(.horizontal, 12)
      .frame(minHeight: 48)
      TextField("Add a note", text: $draft.notes, prompt: .quiet("Add a note"), axis: .vertical)
        .type(Typography.body)
        .focused($focus, equals: .notes)
        .accessibilityIdentifier("new notes")
        .padding(.horizontal, 14)
        .padding(.top, 2)
      if draft.checklist { checklist.padding(.horizontal, 12).padding(.top, 16) }
    }
    .padding(.top, 20)
    .padding(.bottom, 12)
    .frame(maxWidth: .infinity, alignment: .leading)
  }

  private var checklist: some View {
    VStack(alignment: .leading, spacing: 12) {
      ForEach($draft.lines) { $line in
        HStack(alignment: .top, spacing: 12) {
          Button {
            line.done.toggle()
          } label: {
            TaskBox(done: line.done, priority: 0)
              .onFirstLine(of: Typography.body)
              .padding(10).contentShape(.rect).padding(-10)
          }
          .buttonStyle(.plain)
          .accessibilityLabel(line.done ? "Reopen \(line.text)" : "Complete \(line.text)")
          TextField("Item", text: $line.text)
            .type(Typography.body)
            .foregroundStyle(line.done ? Tone.mutedForeground : Tone.foreground)
            .submitLabel(.done)
        }
      }
      HStack(spacing: 12) {
        Glyph(.add, 16).foregroundStyle(Tone.primaryText).frame(width: 19)
        TextField("Add item", text: $newLine, prompt: .quiet("Add item"))
          .type(Typography.body)
          .focused($focus, equals: .newLine)
          .submitLabel(.next)
          .onSubmit {
            guard !newLine.allSatisfy(\.isWhitespace) else { return }
            draft.lines.append(.init(newLine))
            newLine = ""
            // Stays for the next one.
            focus = .newLine
          }
          .accessibilityIdentifier("new item")
      }
    }
  }

  /// What it will have, from its title and by hand.
  @ViewBuilder private var facts: some View {
    if failed {
      Text("That wasn’t added. Try again.").type(Typography.body)
        .foregroundStyle(Tone.destructive)
        .padding(.horizontal, 12)
        .padding(.bottom, 10)
    }
    if let card = new.card, card.when.chip != nil || card.row.priority > 0 || !card.row.tags.isEmpty
      || card.assignee != nil
    {
      Flow(spacing: 6) {
        FactChips(
          card: card, plan: plan, prioritise: { new.pick(.priority($0)) },
          assign: others.people.isEmpty ? nil : { assigning = true }
        ) {
          tagging = true
        }
      }
      .buttonStyle(.plain)
      .padding(.horizontal, 12)
      .padding(.bottom, 10)
    }
  }

  private var band: some View {
    CardBand(ready: ready, label: "Add", id: "add it", again: { add(again: true) }, done: { add() }) {
      if let place { PlaceLabel(name: place.name, icon: place.icon) }
    } tools: {
      if let card = new.card {
        // Beside Add and start another there's room for two.
        let shown = Array(session.detailActions.filter { Self.quick.contains($0) }.prefix(2))
        ForEach(shown, id: \.self) { quick($0, card) }
        Menu {
          if !shown.contains(.due) {
            Button("When", systemImage: "calendar") { plan(.main) }
          }
          if !shown.contains(.checklist) {
            Button(draft.checklist ? "Back to notes" : "Make a checklist", systemImage: "checklist") {
              switchChecklist()
            }
          }
          Button("Tags", systemImage: "tag") { tagging = true }
          if !others.people.isEmpty {
            Button("Assign", systemImage: "person") { assigning = true }
          }
          Menu("Priority", systemImage: "flag") {
            Priorities(on: card.row.priority) { new.pick(.priority($0)) }
          }
          Button("Deadline", systemImage: "hourglass") { plan(.deadline) }
          Button("Someday", systemImage: "sofa") { new.pick(.when(.someday)) }
        } label: {
          BandIcon(icon: .more)
        }
        .accessibilityLabel("More")
        .accessibilityIdentifier("more")
      }
    }
    .buttonStyle(.plain)
  }

  // @feature:tasks.detail-actions
  /// Those of the chosen buttons that a new task can have.
  private static let quick: Set<DetailAction> = [
    .due, .deadline, .priority, .assign, .tags, .checklist,
  ]

  @ViewBuilder private func quick(_ action: DetailAction, _ card: TaskCard) -> some View {
    switch action {
    case .due:
      if card.when.chip == nil {
        press(action, id: "when") { plan(.main) }
      }
    case .checklist:
      press(
        action, name: draft.checklist ? "Back to notes" : "Make a checklist", id: "new checklist",
        color: draft.checklist ? Tone.primaryText : Tone.mutedForeground
      ) { switchChecklist() }
    case .priority:
      Menu {
        Priorities(on: card.row.priority) { new.pick(.priority($0)) }
      } label: {
        BandIcon(icon: .flag)
      }
      .accessibilityLabel(action.name)
    case .assign: if !others.people.isEmpty { press(action) { assigning = true } }
    case .deadline: press(action) { plan(.deadline) }
    case .tags: press(action) { tagging = true }
    default: EmptyView()
    }
  }

  private func press(
    _ action: DetailAction, name: LocalizedStringKey? = nil, id: String? = nil,
    color: Color = Tone.mutedForeground, act: @escaping () -> Void
  ) -> some View {
    Button(action: act) { BandIcon(icon: action.icon, color: color) }
      .accessibilityLabel(name ?? action.name)
      .accessibilityIdentifier(id ?? "quick \(action.rawValue)")
  }

  private func plan(_ page: WhenPage) { dating = page }

  private func switchChecklist() {
    draft = written
    newLine = ""
    Task {
      let was = draft
      // Typed on meanwhile: that isn't thrown away, a second tap does it.
      guard let next = await new.switched(was), draft == was, newLine.isEmpty else { return }
      draft = next
      // Its field is there from the next frame on.
      await Task.yield()
      focus = next.checklist ? .newLine : .notes
    }
  }

  /// The list it lands in: one named in the text, the page's, else the Inbox.
  private var place: Browse.Place? {
    let browse = session.browse.shown.model
    if let goes = new.goes { return browse?.place(goes) }
    if case .list(let id) = from { return browse?.place(id) }
    if case .section(_, let id) = from { return browse?.place(id) }
    return browse?.inbox
  }

  /// The title in pieces: `read` for the words read as a date or a deadline.
  private var pieces: [(text: String, read: Bool)] {
    let units = Array(text.utf16)
    var all: [(text: String, read: Bool)] = []
    var at = 0
    func piece(to end: Int, read: Bool) {
      if at < end { all.append((String(decoding: units[at..<end], as: UTF16.self), read)) }
      at = end
    }
    if let read = new.read, read.text == text {
      for span in read.what.spans where span.start >= at && span.start < span.end {
        guard span.end <= units.count else { break }
        piece(to: span.start, read: false)
        piece(to: span.end, read: true)
      }
    }
    piece(to: units.count, read: false)
    return all
  }

  /// Those words marked behind the field: the same text, only its marks seen.
  private var marks: some View {
    let shown = pieces.reduce(into: AttributedString()) { all, piece in
      var text = AttributedString(piece.text)
      if piece.read { text.backgroundColor = Tone.info.opacity(0.14) }
      all += text
    }
    return Text(shown).type(Typography.cardTitle).foregroundStyle(.clear)
      .accessibilityHidden(true)
      .allowsHitTesting(false)
  }

  // @feature:tasks.quick-add-keep-text
  /// Over the field, where the marks are: a tap on one keeps its words as text.
  private var markTaps: some View {
    pieces.reduce(Text(verbatim: "")) { all, piece in
      let text = Text(verbatim: piece.text)
      return all + (piece.read ? text.customAttribute(ReadWords(words: piece.text)) : text)
    }
    .type(Typography.cardTitle).foregroundStyle(.clear)
    .accessibilityHidden(true)
    .allowsHitTesting(false)
    .overlayPreferenceValue(Text.LayoutKey.self) { layouts in
      GeometryReader { page in
        ForEach(MarkArea.all(in: layouts, page)) { area in
          Button {
            new.keep(asText: area.words)
          } label: {
            Color.clear.contentShape(.rect)
          }
          .buttonStyle(.plain)
          .frame(width: area.frame.width, height: area.frame.height)
          .offset(x: area.frame.minX, y: area.frame.minY)
          .accessibilityLabel("Keep “\(area.words)” as text")
        }
      }
    }
  }

  // @feature:tasks.add-again
  private func add(again: Bool = false) {
    guard !closing else { return }
    guard ready else { return dismiss() }
    let title = text.trimmingCharacters(in: .whitespacesAndNewlines)
    var rest = written
    rest.unnamed = String(localized: "Unnamed task")
    // What closes keeps its text until it's gone.
    if again { empty() } else { closing = true }
    let store = session.openStore
    Task {
      rest = await new.take(rest)
      if let id = await session.add(title, from: from, draft: rest) {
        onAdd(id)
        added += 1
        if !again { dismiss() }
        return
      }
      // The page says it then; it's there when a new task is begun again.
      if gone { return session.leave(title, rest, in: store) }
      // Said here, over the page; what was written comes back, in front of anything new.
      session.problem = nil
      if closing {
        // It's all still there but for the picks.
        closing = false
        new.restore(rest)
        failed = true
        return
      }
      text = blank ? title : "\(title) \(text)"
      draft.notes = [rest.notes, draft.notes].filter { !$0.isEmpty }.joined(separator: "\n")
      draft.lines = rest.lines + draft.lines
      draft.checklist = rest.checklist || draft.checklist
      new.restore(rest)
      await Task.yield()
      failed = true
    }
  }

  private func empty() {
    text = ""
    draft = .init()
    newLine = ""
    focus = .title
  }

  /// Closed with something written: it's there the next time.
  private func keep() {
    gone = true
    guard ready, !closing else { return }
    let title = text
    var rest = written
    let store = session.openStore
    Task {
      rest = await new.take(rest)
      session.leave(title, rest, in: store)
    }
  }
}

/// The words a mark in a new task's title stands for.
private struct ReadWords: TextAttribute {
  let words: String
}

/// Where a mark is on the title: one a line for words that wrap.
private struct MarkArea: Identifiable {
  let id: Int
  let words: String
  let frame: CGRect

  static func all(in layouts: Text.LayoutKey.Value, _ page: GeometryProxy) -> [MarkArea] {
    var areas: [MarkArea] = []
    for one in layouts {
      let origin = page[one.origin]
      for line in one.layout {
        for run in line {
          guard let read = run[ReadWords.self] else { continue }
          let frame = run.typographicBounds.rect.offsetBy(dx: origin.x, dy: origin.y)
          areas.append(.init(id: areas.count, words: read.words, frame: frame))
        }
      }
    }
    return areas
  }
}

/// Who took the keyboard from the field: the calls that led to the end of its editing.
@MainActor private enum Ended {
  static var stack = ""
  private static var watching = false

  static func watch() {
    stack = ""
    if watching { return }
    watching = true
    for name in [
      UITextField.textDidEndEditingNotification, UITextView.textDidEndEditingNotification,
    ] {
      NotificationCenter.default.addObserver(forName: name, object: nil, queue: nil) { _ in
        let calls = Thread.callStackSymbols.dropFirst(2).prefix(60).map { line in
          let parts = line.split(separator: " ", omittingEmptySubsequences: true)
          return parts.dropFirst(3).joined(separator: " ").prefix(110)
        }.joined(separator: " <- ")
        MainActor.assumeIsolated { stack += "[\(calls)] " }
      }
    }
  }
}
