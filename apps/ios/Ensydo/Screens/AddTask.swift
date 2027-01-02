import EnsydoKit
import SwiftUI
import UniformTypeIdentifiers

extension View {
  /// The round plus at the bottom of a page: a task added with it lands on that page. Held, it
  /// asks what to add. `section` is the list on screen, where that can get one.
  /// `notes`: the page holds notes alone, so a new one is made at once and opened.
  /// `added` hears of each, by its id.
  /// `spot`: where on the page the plus was let go; nil: it can't be dragged there.
  /// `below`: where a new task right below one of the page goes, for a keyboard's.
  func addButton(
    from: AddedFrom, section list: String? = nil, over: Bool = false, notes: Bool = false,
    spot: Binding<AddedFrom?>? = nil, below: ((String) -> AddedFrom?)? = nil,
    added: @escaping (String) -> Void
  ) -> some View {
    modifier(
      AddButton(
        from: from, list: list, over: over, notes: notes, spot: spot, below: below, added: added))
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
  let spot: Binding<AddedFrom?>?
  let below: ((String) -> AddedFrom?)?
  let added: (String) -> Void
  /// Right below the task that was open.
  @State private var under: AddedFrom?
  @State private var adding = false
  @State private var routine = false
  @State private var naming = false
  @State private var section = ""
  @Environment(Session.self) private var session
  @Environment(OpenCard.self) private var card
  @Environment(KeyDesk.self) private var desk: KeyDesk?
  @Environment(Picking.self) private var picking: Picking?
  @Environment(Planning.self) private var planning: Planning?

  func body(content: Content) -> some View {
    content
      .safeAreaInset(edge: .bottom, alignment: .trailing, spacing: over ? 0 : nil) {
        if !over { plus }
      }
      .overlay(alignment: .bottomTrailing) { if over { plus } }
      .sensoryFeedback(.impact(weight: .light), trigger: adding) { _, now in now }
      .sheet(isPresented: $adding, onDismiss: { under = nil }) {
        AddSheet(from: under ?? from, session: session, onAdd: added)
      }
      .keys(keys, blocks: off ? [.newTask, .newNote, .newRoutine] : [], run: pressed)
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
      .background {
        Color.clear.sheet(item: notes ? .constant(nil) : spot ?? .constant(nil)) {
          AddSheet(from: $0, session: session, onAdd: added)
        }
      }
      .onChange(of: spot?.wrappedValue) { _, at in
        guard let at else { return }
        if teaches { session.tips.draggedPlus() }
        guard notes else { return }
        spot?.wrappedValue = nil
        note(from: at)
      }
      .onAppear { if Launch.add != nil, from == .today { adding = true } }
  }

  /// It goes between a list's rows. In a calendar a tapped hour is a spot too.
  private var teaches: Bool {
    if case .calendar = from { false } else { spot != nil }
  }

  /// There's no plus: tasks are being selected or planned.
  private var off: Bool { picking?.on == true || planning?.on == true }

  private var keys: Set<KeyAct> {
    off ? [] : (list == nil ? [] : [.newSection] as Set).union([.newTask, .newNote, .newRoutine])
  }

  private func pressed(_ act: KeyAct, below open: String?) {
    // @feature:keys.new-task
    let at = open.flatMap { desk?.below($0) ?? below?($0) }
    switch act {
    case .newTask where notes, .newNote: note(from: at ?? from)
    case .newTask:
      under = at
      adding = true
    // @feature:keys.new-note-habit-section
    case .newRoutine: routine = true
    case .newSection:
      section = ""
      naming = true
    default: break
    }
  }

  @ViewBuilder private var plus: some View {
    if off {
    } else if notes {
      PlusButton("New note", drags: spot != nil, teaches: teaches) {
        tapped()
        note(from: from)
      } menu: {
        EmptyView()
      }
        .accessibilityIdentifier("add note")
    } else {
      PlusButton("Add task", drags: spot != nil, teaches: teaches) {
        tapped()
        adding = true
      } menu: {
        kinds
      }
        .accessibilityIdentifier("add")
        .guideMark(
          .plus, beside: .init(top: 0, leading: 0, bottom: 12, trailing: 20), used: adding)
    }
  }

  private func tapped() { if teaches, session.teachesPlus { session.tips.plus.tapped() } }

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
    Button { note(from: from) } label: { kind("Note", .note) }
    Button { adding = true } label: { kind("Task", .task) }
  }

  private func kind(_ name: LocalizedStringKey, _ icon: Icon) -> some View {
    Label { Text(name) } icon: { icon.image() }
  }

  private func note(from: AddedFrom) {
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
  /// Held and moved, it goes to where the new task should be.
  let drags: Bool
  /// It shows that by itself, once.
  let teaches: Bool
  let action: () -> Void
  /// What it offers when it's held.
  let menu: Held

  init(
    _ name: LocalizedStringKey, drags: Bool = false, teaches: Bool = false,
    action: @escaping () -> Void,
    @ViewBuilder menu: () -> Held
  ) {
    self.name = name
    self.drags = drags
    self.teaches = teaches
    self.action = action
    self.menu = menu()
  }

  var body: some View {
    let _ = RedrawLog.drawn("the plus")
    Button(action: action) {
      face.shadow(color: .black.opacity(0.22), radius: 10, y: 5)
        .contentShape([.contextMenuPreview, .dragPreview], .circle)
    }
    .buttonStyle(PlusPress())
    // With nothing in it there's none.
    .contextMenu { menu }
    .modifier(PlusDrags(on: drags, face: face))
    .menuOrder(.fixed)
    .accessibilityLabel(name)
    .showsItsDrag(teaches, tap: action)
    .padding(.trailing, 20)
    .padding(.bottom, 12)
  }

  private var face: some View {
    Glyph(.add, 28)
      .foregroundStyle(Tone.primaryForeground)
      .frame(width: 60, height: 60)
      .background(Tone.primary, in: .circle)
  }
}

// @feature:tasks.add-drag-plus
private struct PlusDrags<Face: View>: ViewModifier {
  let on: Bool
  let face: Face

  func body(content: Content) -> some View {
    if on {
      content.draggable(AddedFrom.plus) { face.contentShape(.dragPreview, .circle) }
    } else {
      content
    }
  }
}

extension DynamicViewContent {
  /// The plus can be let go between these rows of `page`: `spot` is where. Nil for the group: it
  /// has no place for a new task (Completed), which is added as if the plus were tapped.
  func takesPlus(
    _ rows: [TaskRow], in group: AddGroup?, of page: AddedFrom, at spot: Binding<AddedFrom?>
  ) -> some View {
    dropDestination(for: String.self) { items, at in
      guard items.first == AddedFrom.plus else { return }
      spot.wrappedValue = group.map { page.dropped(before: at, of: rows.map(\.id), in: $0) } ?? page
    }
  }
}

extension DynamicViewContent {
  /// The plus can be let go between these routines, a row each: a new one goes there. `category`
  /// as in `RoutineSpot`.
  @ViewBuilder func takesPlus(
    _ routines: [String], category: String? = nil, off: Bool = false,
    letGo: @escaping (RoutineSpot?) -> Void
  ) -> some View {
    if off {
      self
    } else {
      dropDestination(for: String.self) { items, at in
        guard items.first == AddedFrom.plus else { return }
        letGo(RoutineSpot(before: at, of: routines, category: category))
      }
    }
  }
}

extension View {
  /// The plus can be let go anywhere on it, a part of a List's row.
  func takesPlus(letGo: @escaping () -> Void) -> some View { modifier(PlusOn(letGo: letGo)) }

  /// The plus can be let go between things that stand side by side, `pitch` apart, before the first
  /// and after the last too, in a List's row. `place`: before which one it goes when it's let go there.
  func takesPlus(
    between count: Int, pitch: CGFloat, gap: CGFloat, high: CGFloat? = nil,
    place: @escaping (Int) -> Int = { $0 }, letGo: @escaping (Int) -> Void
  ) -> some View {
    modifier(
      PlusBetween(count: count, pitch: pitch, gap: gap, high: high, place: place, letGo: letGo))
  }
}

private struct PlusOn: ViewModifier {
  let letGo: () -> Void
  @State private var over = false

  func body(content: Content) -> some View {
    content
      .background(over ? Tone.accent : .clear, in: .rect(cornerRadius: Corner.row, style: .continuous))
      .overlay {
        RowDrop { at in
          if over != (at != nil) { over = at != nil }
        } letGo: { _ in letGo() }
      }
  }
}

private struct PlusBetween: ViewModifier {
  let count: Int
  let pitch: CGFloat
  let gap: CGFloat
  /// How long the mark is; nil: as high as they are.
  let high: CGFloat?
  let place: (Int) -> Int
  let letGo: (Int) -> Void
  @State private var over: Int?

  func body(content: Content) -> some View {
    content
      .overlay(alignment: .topLeading) {
        if let over {
          Capsule().fill(Tone.primary)
            .frame(width: 3)
            .frame(maxHeight: high ?? .infinity)
            .offset(x: CGFloat(place(over)) * pitch - gap / 2 - 1.5)
            .allowsHitTesting(false)
        }
      }
      .overlay {
        RowDrop { at in
          let now = at.map(before)
          if now != over { over = now }
        } letGo: { letGo(before($0)) }
      }
  }

  /// The one that it's in front of.
  private func before(_ at: CGPoint) -> Int {
    guard pitch > 0 else { return count }
    return min(max(Int((at.x / pitch).rounded()), 0), count)
  }
}

/// The plus over a page where any point is a place, as in the calendar.
struct PlusDrop: DropDelegate {
  /// Where it is; nil: it left.
  let over: (CGPoint?) -> Void
  let letGo: @MainActor (CGPoint) -> Void

  func dropEntered(info: DropInfo) { over(info.location) }

  func dropUpdated(info: DropInfo) -> DropProposal? {
    over(info.location)
    return DropProposal(operation: .move)
  }

  func dropExited(info: DropInfo) { over(nil) }

  func performDrop(info: DropInfo) -> Bool {
    over(nil)
    guard let item = info.itemProviders(for: [.text]).first else { return false }
    let at = info.location
    let letGo = letGo
    _ = item.loadObject(ofClass: String.self) { text, _ in
      guard text == AddedFrom.plus else { return }
      Task { @MainActor in letGo(at) }
    }
    return true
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
  /// Where the next one goes: below the one before it.
  @State private var spot: AddedFrom
  @State private var adding: Task<Void, Never>?
  /// Closed: what comes back is kept for the next time.
  @State private var gone = false
  @State private var dating: WhenPage?
  @State private var tagging = false
  @State private var assigning = false
  @State private var attaching: AttachWay?
  /// What was picked is still being copied: the task waits for it.
  @State private var copying = false
  /// The one it was opened in: files may come after it closed.
  @State private var store: String?
  /// Whom the new task can be given to.
  @State private var others: Assignees
  @State private var content: CGFloat = 110
  @State private var foot: CGFloat = 60
  @FocusState private var focus: Field?
  /// The keyboard is on the note, which SwiftUI's focus doesn't know.
  @State private var noting = false

  private enum Field: Hashable { case title, notes, newLine }

  init(from: AddedFrom, session: Session, onAdd: @escaping (String) -> Void) {
    self.from = from
    self.onAdd = onAdd
    _spot = State(initialValue: from)
    _new = State(initialValue: NewTask(from: from, session))
    _others = State(initialValue: Assignees(session.hub))
  }

  private var blank: Bool { text.allSatisfy(\.isWhitespace) }
  private var ready: Bool { !blank || written.filled || !new.files.isEmpty }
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
    .overlay(alignment: .bottom) { EditedToast().padding(.horizontal, 16).padding(.bottom, foot + 8) }
    .animation(.snappy, value: new.card)
    .presentationDetents([.height(fit)])
    .presentationDragIndicator(.visible)
    .presentationBackground(Tone.card)
    .takesFiles($attaching, off: copying || closing, corner: 0)
    .sensoryFeedback(.success, trigger: added)
    .onAppear {
      store = session.openStore
      session.files.forgetProblem(Files.Purpose.newTask.task)
      session.guide.typing()
      if blank, let kept = session.takeUnadded() {
        text = kept.title
        draft = kept.rest
        new.restore(kept.rest)
      }
      new.retitle(text)
      focus = .title
      FocusLog.asked()
      if Launch.add != nil, let path = Launch.attach {
        Task {
          let file = await session.files.take(URL(filePath: path), for: .newTask)
          got(file.map { [$0] } ?? [])
        }
      }
    }
    .task {
      await FirstField.ask(unless: { gone || closing || noting || choosing }) { focus = .title }
    }
    .onDisappear(perform: keep)
    .modifier(KeyLevel(kind: .keeps, save: { add() }))
    .unsaved(ready || copying)
    .onChange(of: text) {
      if !blank { failed = false }
      new.retitle(text)
    }
    .sheet(item: $dating, onDismiss: { focus = .title }) { page in
      if let card = new.card {
        WhenSheet(Dates(card), first: page) { new.pick(.when($0)) }.escapes()
      }
    }
    .sheet(isPresented: $tagging, onDismiss: { focus = .title }) {
      TagSheet(draft: new.card?.row.tags ?? [], hub: session.hub) { new.pick(.tag($0, add: $1)) }
        .escapes()
    }
    .sheet(isPresented: $assigning, onDismiss: { focus = .title }) {
      AssignSheet(people: others.people, current: new.card?.assignee?.id) {
        new.pick(.assignee($0))
      }
      .escapes()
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
          .onKeyPress(keys: [.return, .tab], phases: .down, action: titleKey)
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
      NoteEditor(text: $draft.notes, writing: $noting, prompt: "Add a note", name: "new notes")
        .padding(.horizontal, 14)
        .padding(.top, 2)
      if draft.checklist { checklist.padding(.horizontal, 12).padding(.top, 16) }
      if let card = new.card, AttachmentsView.shown(card, session.files) {
        AttachmentsView(
          card: card, letGo: letGo,
          edited: FileEdits(picture: edited, drawing: redrawn, writing: { copying = $0 })
        )
        .padding(.horizontal, 14).padding(.top, 24)
      }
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
    CardBand(ready: ready && !copying, label: "Add", id: "add it", again: { add(again: true) }, done: { add() }) {
      if let place { PlaceLabel(name: place.name, icon: place.icon) }
    } tools: {
      if let card = new.card {
        // Beside Add and start another there's room for two.
        let shown = Array(session.detailActions.filter { Self.quick.contains($0) }.prefix(2))
        ForEach(shown, id: \.self) { quick($0, card) }
        HeldMenu {
          if !shown.contains(.due) {
            Button("When", systemImage: "calendar") { plan(.main) }
          }
          if !shown.contains(.checklist) {
            Button(draft.checklist ? "Back to notes" : "Make a checklist", systemImage: "checklist") {
              switchChecklist()
            }
          }
          if !shown.contains(.attach) {
            Menu("Attach a file", systemImage: "paperclip") { AttachWays { attaching = $0 } }
              .disabled(copying)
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
        .attaching(
          $attaching, for: .newTask, beside: new.files.map(\.name), copying: $copying, take: got)
      }
    }
    .buttonStyle(.plain)
  }

  // @feature:tasks.detail-actions
  /// Those of the chosen buttons that a new task can have.
  private static let quick: Set<DetailAction> = [
    .due, .deadline, .priority, .assign, .tags, .attach, .checklist,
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
      HeldMenu {
        Priorities(on: card.row.priority) { new.pick(.priority($0)) }
      } label: {
        BandIcon(icon: .flag)
      }
      .accessibilityLabel(action.name)
    case .attach:
      HeldMenu { AttachWays { attaching = $0 } } label: {
        BandIcon(icon: .attachment).opacity(copying ? 0 : 1)
          .overlay { if copying { ProgressView() } }
      }
      .disabled(copying)
      .accessibilityLabel(action.name)
      .accessibilityIdentifier("attach")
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

  // @feature:tasks.add-card-picks
  private func got(_ files: [Picked]) {
    // Closed while they were copied: they're there the next time.
    guard !gone else { return session.leave(files, in: store) }
    new.add(files)
    focus = .title
  }

  private func letGo(_ file: Attachment) {
    if let was = new.remove(file.id) { session.files.letGo([was]) }
  }

  // @feature:attachments.edit-picture
  private func edited(_ file: Attachment, _ opened: URL) -> PictureDraft {
    session.files.draft(of: file, on: Files.Purpose.newTask.task, from: opened) { made, saved in
      guard let made else { return }
      // Closed meanwhile, or the edits were never saved: with the original.
      if gone {
        session.leave([made], in: store)
      } else if saved {
        new.swap(file.id, for: made)
      } else {
        new.add([made])
      }
    }
  }

  // @feature:attachments.drawing
  private func redrawn(_ file: Attachment, _ made: Picked) {
    // Closed meanwhile, with the task to be gone on with: it's found there the next time.
    if gone { session.leave([made], in: store) } else { new.swap(file.id, for: made) }
  }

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
      if next.checklist { focus = .newLine } else { noting = true }
    }
  }

  /// The list it lands in: one named in the text, the page's, else the Inbox.
  private var place: Browse.Place? {
    let browse = session.browse.shown.model
    if let goes = new.goes { return browse?.place(goes) }
    if let id = from.list { return browse?.place(id) }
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

  // @feature:keys.title-fields
  /// A plain Return is the field's own.
  private func titleKey(_ press: KeyPress) -> KeyPress.Result {
    // It confirms what's being put together (Japanese, Chinese).
    guard !UIResponder.composing else { return .ignored }
    switch (press.key, press.held) {
    case (.tab, []): noting = true
    case (.return, .shift):
      // With nothing written, it closes.
      let stays = ready
      add(again: true)
      if stays { typeOn() }
    case (.return, .option):
      keepMark()
      typeOn()
    default: return .ignored
    }
    return .handled
  }

  /// The title has been seen to lose the keyboard at a connected one's Return, though it's answered
  /// here: then it takes it back, unless something else was gone on with.
  private func typeOn() {
    Task {
      for wait in [0, 100, 400] {
        try? await Task.sleep(for: .milliseconds(wait))
        if gone || closing || noting || choosing || Sheets.leaving { return }
        if focus == nil, !UIResponder.typing { focus = .title }
      }
    }
  }

  /// Something lies over the title.
  private var choosing: Bool { dating != nil || tagging || assigning || attaching != nil }

  /// The marked words at the cursor stay words.
  private func keepMark() {
    guard let read = new.read, read.text == text else { return }
    let marks = read.what.spans.map { $0.start..<max($0.start, $0.end) }
    let units = Array(text.utf16)
    guard let mark = KeyMap.mark(at: UIResponder.cursor ?? units.count, of: marks),
      !mark.isEmpty, mark.upperBound <= units.count
    else { return }
    new.keep(asText: String(decoding: units[mark], as: UTF16.self))
  }

  // @feature:tasks.add-again
  private func add(again: Bool = false) {
    guard !closing, !copying else { return }
    NoteEditor.settle()
    guard ready else { return dismiss() }
    let title = text.trimmingCharacters(in: .whitespacesAndNewlines)
    var rest = written
    rest.unnamed = String(localized: "Unnamed task")
    // What closes keeps its text and files until it's gone.
    rest.files = again ? new.takeFiles() : new.files
    // Another list, named in the title: that's no place for the next one.
    let elsewhere = new.goes != nil
    if again { empty() } else { closing = true }
    let before = adding
    adding = Task {
      rest = await new.take(rest)
      await before?.value
      if let id = await session.add(title, from: spot, draft: rest) {
        if !elsewhere { spot = spot.next(after: id) }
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
    NoteEditor.settle()
    guard ready, !closing else { return }
    let title = text
    var rest = written
    rest.files = new.files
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
