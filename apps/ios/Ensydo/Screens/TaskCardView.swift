import EnsydoKit
import SwiftUI

/// The task whose card is open. A row opens it, wherever it stands.
@Observable
final class OpenCard {
  struct ID: Identifiable, Hashable { let id: String }
  var task: ID?
  /// A task held in a list, whose dates or tags are changed without its card.
  struct Held: Identifiable, Hashable {
    enum Does: Hashable { case when, tags }
    let id: String
    let does: Does
  }
  var held: Held?
  /// The comment a link asked for, until the card shows it.
  // @feature:comments.links
  struct Aim: Hashable { let task, code: String }
  var aim: Aim?
  /// The notebook on screen: its notes stay notes.
  var notebook: String?
  /// The day whose sheet is open, `YYYY-MM-DD`.
  var day: ID?
  /// The event whose sheet is open, by its key.
  var event: ID?
  /// The task tapped in the day's sheet: its card opens once that's gone, as only one can be there.
  @ObservationIgnored var chosen: String?
  func dayClosed() {
    guard let id = chosen else { return }
    chosen = nil
    task = ID(id: id)
  }
  func open(_ task: TaskRow) { self.task = ID(id: task.id) }
  func open(note id: String) { task = ID(id: id) }
  func open(_ task: String, comment: String?) {
    aim = comment.map { Aim(task: task, code: $0) }
    self.task = ID(id: task)
  }
}

/// A task's card, a sheet: everything about it, edited where it stands. There's no Save: a change
/// is written as it's made.
struct TaskCardView: View {
  private let id: String
  @State private var model: ScreenModel<TaskCard>
  @Environment(\.openURL) private var openURL
  @Environment(Session.self) private var session
  @Environment(OpenCard.self) private var open
  @Environment(\.dismiss) private var dismiss
  @Environment(\.scenePhase) private var scene
  @State private var title = Typed()
  @State private var notes = Typed()
  /// What's typed in "Add item" and "Add a subtask".
  @State private var lines: CardLines
  /// A first subtask is being added.
  @State private var splitting = false
  @State private var dating: WhenPage?
  @State private var tagging = false
  /// What happened to it.
  @State private var looking = false
  @State private var assigning = false
  @State private var attaching: AttachWay?
  @State private var copying = false
  /// Counts up: a comment is to be typed.
  @State private var commenting = 0
  /// The comment a link led to, for a moment.
  @State private var lit: String?
  /// The event for another calendar, as its sheet shows.
  @State private var event: TaskEvent?
  /// Whom it can be given to.
  @State private var others: Assignees
  /// Won't do was picked for one that repeats: just this one or all?
  @State private var giving = false
  /// The title's link that was tapped.
  @State private var tapped: URL?
  /// The title shows as written though the keyboard isn't up yet.
  @State private var rewriting = false
  /// The heights of what it says and of its band: the sheet opens as tall as both.
  @State private var text: CGFloat = 300
  @State private var foot: CGFloat = 112
  /// Room for the handle.
  private static let top: CGFloat = 20
  /// Pulled up to the whole screen.
  @State private var whole = false
  /// Notes and checklist are being swapped, to this: the core writes the body, so the text here is
  /// the old one until it has.
  @State private var turning: Bool?
  /// It's being deleted here: the card closes without saying so.
  @State private var leaving = false
  @FocusState private var focus: Field?
  /// The keyboard is on the notes, which SwiftUI's focus doesn't know.
  @State private var noting = false
  /// The line of the notes that was tapped.
  @State private var noteStart: [Int]?
  @Environment(\.dynamicTypeSize) private var textSize

  private enum Field: Hashable { case title, notes, newLine, subtask }
  private var typing: Field? { noting ? .notes : focus }
  /// The title or notes as they were when the typing in them began.

  init(id: String, hub: ScreenHub) {
    self.id = id
    _model = State(initialValue: ScreenModel(.task(id), hub))
    _others = State(initialValue: Assignees(hub))
    _lines = State(initialValue: CardLines(id, hub))
  }

  /// It's the one the guide is about.
  private var guided: Bool { session.guide.running && session.guide.taskId == id }

  /// A long task starts at two thirds of the screen or so, with the page still seen behind it.
  private var fit: CGFloat { min(max(Self.top + text + foot, 240), 600) }

  var body: some View {
    ScrollViewReader { scroller in
      ScrollView {
        if let card = model.shown.model {
          content(card).onGeometryChange(for: CGFloat.self) { $0.size.height } action: { text = $0 }
            .modifier(Aiming(card: card, scroller: scroller, whole: $whole, lit: $lit))
            .task {
              guard Launch.comments else { return }
              whole = true
              try? await Task.sleep(for: .seconds(1))
              scroller.scrollTo("comments", anchor: .top)
            }
        }
      }
      .scrollDismissesKeyboard(.interactively)
      // What's scrolled fades out before the handle.
      .safeAreaInset(edge: .top, spacing: 0) {
        LinearGradient(
          stops: [
            .init(color: Tone.card, location: 0.6), .init(color: Tone.card.opacity(0), location: 1),
          ], startPoint: .top, endPoint: .bottom
        )
        .frame(height: Self.top)
        .allowsHitTesting(false)
      }
      .safeAreaInset(edge: .bottom, spacing: 0) {
        if let card = model.shown.model {
          VStack(alignment: .leading, spacing: 0) {
            chips(card) { withAnimation(.snappy) { scroller.scrollTo("comments", anchor: .top) } }
              .padding(.horizontal, 12)
              .padding(.vertical, 10)
            band(card) {
              withAnimation(.snappy) { scroller.scrollTo("comments", anchor: .top) }
              commenting += 1
            }
          }
          .background(Tone.card)
          .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { foot = $0 }
        }
      }
    }
    .overlay { GuideHost(card: id, covered: dating != nil) }
    .onAppear {
      session.guide.opened(id)
      // Large text needs the room, else the bubble lies over what it points at.
      if guided, textSize.isAccessibilitySize { whole = true }
    }
    // What it opens is the lesson.
    .onChange(of: dating) { if dating != nil, guided { session.guide.ok(.when) } }
    .background(Tone.card)
    .takesFiles($attaching, off: copying || model.shown.model.map { $0.viewOnly == true } ?? true, corner: 0)
    .presentationDetents(
      [.height(fit), .large],
      selection: Binding { whole ? .large : .height(fit) } set: { whole = $0 == .large })
    .presentationDragIndicator(.visible)
    .presentationBackground(Tone.card)
    .task { await model.run() }
    .task(id: model.shown.model?.row.listId) { await others.run(model.shown.model?.row.listId) }
    .onChange(of: model.shown.model, initial: true) { old, new in
      if let new { follow(new, first: old == nil) }
    }
    .onChange(of: left, initial: true) {
      if left != nil, let card = model.shown.model { session.files.follow(card) }
    }
    .onChange(of: others.people.isEmpty) { if Launch.assign, !others.people.isEmpty { assigning = true } }
    // Deleted for good, here or on another device. (One in the trash says so.)
    .onChange(of: gone, initial: true) { if gone { dismiss() } }
    .onChange(of: typing) { was, now in
      save(was)
      link(was)
      if now == .title { title.enter() } else if now == .notes { notes.enter() }
      // A task keeps its title.
      if was == .title, title.text.allSatisfy(\.isWhitespace), let card = model.shown.model {
        title = Typed(card.row.title)
      }
    }
    .onDisappear {
      session.guide.closed(id)
      save(typing)
      link(typing)
      session.tips.explained(false)
      // Gone or in the trash, there's nothing to add them to: they're there again where it is, once
      // it was moved, or when it's restored.
      if away { lines.keep() } else { addLines() }
    }
    .unsaved(lines.some)
    // The app may be ended any time after it left the screen, or while someone's typing.
    .onChange(of: scene) {
      guard scene != .active else { return }
      // Over it (a call, the Control Centre) someone may still write on.
      save(typing, settled: scene == .background)
      lines.keep()
    }
    .task(id: lines.item + lines.subtask) {
      try? await Task.sleep(for: .seconds(1))
      if !Task.isCancelled { lines.keep() }
    }
    .task(id: takes) { await bring() }
    .task(id: title.text + notes.text) {
      try? await Task.sleep(for: .seconds(1))
      if !Task.isCancelled { save(typing, settled: false) }
    }
    .sheet(item: $dating) { which in
      if let card = model.shown.model { WhenSheet(Dates(card), first: which) { session.when(id, $0) }.says() }
    }
    .sheet(item: $event) { event in
      AddToCalendar(event: event) { self.event = nil }.ignoresSafeArea()
    }
    .sheet(isPresented: $looking) { TaskActivitySheet(id, hub: session.hub).escapes() }
    .sheet(isPresented: $tagging) { TagSheet(tasks: [id], hub: session.hub).says() }
    .sheet(isPresented: $assigning) {
      AssignSheet(people: others.people, current: model.shown.model?.assignee?.id) {
        session.assign([id], to: $0)
      }
      .escapes()
    }
    .confirmationDialog(
      "Won’t do “\(model.shown.model?.row.name ?? "")”?", isPresented: $giving,
      titleVisibility: .visible
    ) {
      Button("Just this one") { leave { session.wontDo([id]) } }
      Button("Stop repeating") { leave { session.wontDo([id], series: true) } }
    } message: {
      Text("Skip just this one (it moves on to the next) or stop the whole series?")
    }
  }

  /// The card as it is now, in the fields too.
  private func follow(_ card: TaskCard, first: Bool) {
    if turning == card.checklistMode {
      turning = nil
      notes = Typed(card.body)
    }
    title.follow(card.row.title, typing: typing == .title)
    notes.follow(card.body, typing: typing == .notes)
    session.files.read(card, by: FileEyes(), sparing: Connection.sparing)
    guard first else { return }
    if let words = Launch.elsewhere { changed(card.row, to: words) }
    if let page = Launch.when.flatMap(WhenPage.init) { dating = page }
    if Launch.tags { tagging = true }
    if let path = Launch.attach {
      Task {
        let purpose = Files.Purpose(task: card.id, comment: false)
        guard let file = await session.files.take(URL(filePath: path), for: purpose) else { return }
        session.files.attach([file], to: card.id)
      }
    }
  }

  /// For the tests: the notes become these as if by another device, while they're written here.
  private func changed(_ row: TaskRow, to words: String) {
    Launch.elsewhere = nil
    Task {
      while !noting { try? await Task.sleep(for: .milliseconds(200)) }
      try? await Task.sleep(for: .seconds(3))
      session.note(row, words)
    }
  }

  /// The card while files picked for it are still at an id it had before it was moved.
  private var left: String? {
    guard let card = model.shown.model, session.files.left(for: card) else { return nil }
    return card.id
  }

  private var gone: Bool {
    if case .missing = model.shown { true } else { false }
  }

  /// Deleted here or elsewhere, or on in another list.
  private var away: Bool { gone || leaving || model.shown.model?.trashed == true }

  /// The fields it has, for a line typed before to be put back in.
  private var takes: Set<CardLines.Field> {
    guard let card = model.shown.model, card.trashed != true, card.viewOnly != true else { return [] }
    var fields: Set<CardLines.Field> = []
    if card.checklistMode { fields.insert(.item) }
    if !card.row.isNote { fields.insert(.subtask) }
    return fields
  }

  private func bring() async {
    let former = model.shown.model?.former ?? []
    for field in takes { await lines.bring(field, former: former) }
    if !lines.subtask.isEmpty { splitting = true }
  }

  /// What's typed in "Add item", also when the card closes over it.
  private func addLine() { lines.take(.item) { session.checklist(id, .add($0)) } }

  private func addSubtask() {
    lines.take(.subtask) { session.addSubtask(of: id, $0.trimmingCharacters(in: .whitespaces)) }
  }

  private func addLines() {
    addLine()
    addSubtask()
  }

  /// What's still being typed, written first: `then` leaves nothing here to write it to.
  private func settled(_ then: @escaping () async -> Void) {
    save(typing)
    addLines()
    leaveField()
    // A line being edited saves itself as it's left, which has to come first.
    UIApplication.shared.sendAction(
      #selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
    Task {
      try? await Task.sleep(for: .milliseconds(100))
      await then()
    }
  }

  private func turn(_ card: TaskCard) {
    let to = !card.checklistMode
    settled {
      turning = to
      session.checklist(id, .mode(to))
      if to, !session.guide.running { session.tips.explain(.checklist, on: id) }
      await model.written()
      // Refused: the notes are saved again as before.
      if turning == to, model.shown.model?.checklistMode != to { turning = nil }
    }
  }

  private func leaveField() { (focus, noting) = (nil, false) }

  /// `settled`: with what the keyboard is still putting together, which ends that.
  private func save(_ field: Field?, settled: Bool = true) {
    guard let card = model.shown.model else { return }
    switch field {
    case .title: if let new = title.take() { session.retitle(card.row, new) }
    case .notes:
      if settled { NoteEditor.settle() }
      let over = notes.over
      if turning == nil, let new = notes.take() { session.note(card.row, new, over: over) }
    case .newLine, .subtask, nil: break
    }
  }

  /// Links typed in what was just left get their pages' titles.
  private func link(_ field: Field?) {
    guard !gone, turning == nil else { return }
    switch field {
    case .title: session.titleLinks(in: id, &title)
    case .notes: session.titleLinks(in: id, &notes)
    case .newLine, .subtask, nil: break
    }
  }

  private func content(_ card: TaskCard) -> some View {
    VStack(alignment: .leading, spacing: 0) {
      if card.trashed == true, !leaving {
        TrashedNote(isNote: card.row.isNote, restore: card.viewOnly == true ? nil : {
          session.restore(task: card.id, in: card.row.listId)
        })
        .padding(.horizontal, 12).padding(.top, 4).padding(.bottom, 8)
      }
      HStack(alignment: .top, spacing: 10) {
        if !card.row.isNote {
          Button {
            card.row.done ? session.reopen([card.id]) : session.complete([card.id])
          } label: {
            TaskBox(done: card.row.done, priority: card.row.priority)
              .onFirstLine(of: Typography.cardTitle)
              .padding(12).contentShape(.rect).padding(-12)
          }
          .buttonStyle(.plain)
          .sensoryFeedback(.success, trigger: card.row.done) { _, now in now }
          .accessibilityLabel(card.row.done ? "Reopen" : "Complete")
          .accessibilityIdentifier("card check")
        }
        titleLine(card)
      }
      .padding(.horizontal, 12)
      .frame(minHeight: 48)
      notes(card).padding(.horizontal, 14).padding(.top, 2)
      if card.checklistMode {
        checklist(card).padding(.horizontal, 12).padding(.top, 16)
        ExplainedTip(what: .checklist)
      }
      if !card.subtasks.isEmpty || splitting {
        subtasks(card).padding(.top, 24)
        ExplainedTip(what: .subtask)
      }
      if AttachmentsView.shown(card, session.files) {
        AttachmentsView(
          card: card,
          edited: card.viewOnly == true ? nil : session.files.edits(on: card.id)
        )
        .padding(.horizontal, 14).padding(.top, 24)
      }
      CommentsView(card: card, writing: commenting, lit: lit).padding(.horizontal, 14).padding(.top, 24).id("comments")
    }
    .padding(.bottom, 8)
    .frame(maxWidth: .infinity, alignment: .leading)
    .animation(.snappy, value: card)
  }

  // MARK: Dates, priority, tags

  /// What the task has; what it hasn't is offered on the band.
  private func chips(_ card: TaskCard, toComments: @escaping () -> Void) -> some View {
    Flow(spacing: 6) {
      FactChips(
        card: card, plan: plan, prioritise: { session.prioritise([card.id], $0) },
        unpin: { session.pin([card.id]) }, assign: others.people.isEmpty ? nil : { assign() }, tag: tag)
      if !card.comments.isEmpty {
        let unread = card.comments.contains(where: \.unread)
        Button(action: toComments) {
          CardChip(
            icon: .comment, text: "\(card.comments.count)",
            iconColor: unread ? Tone.info : Tone.mutedForeground,
            color: unread ? Tone.info : Tone.foreground,
            fill: unread ? Tone.info.opacity(0.1) : Tone.fillQuiet)
        }
        .accessibilityLabel("Comments")
      }
    }
    .buttonStyle(.plain)
  }

  private func tag() {
    save(typing)
    leaveField()
    tagging = true
  }

  private func assign() {
    save(typing)
    leaveField()
    assigning = true
  }

  /// What's typed is kept, then this, and the card closes.
  private func leave(_ act: () -> Void) {
    save(typing)
    addLines()
    act()
    dismiss()
  }

  private func plan(_ page: WhenPage) {
    save(typing)
    leaveField()
    dating = page
  }

  // MARK: Title

  // @feature:tasks.title
  @ViewBuilder private func titleLine(_ card: TaskCard) -> some View {
    if focus != .title, !rewriting, card.row.hasTitleLinks, title.text == card.row.title {
      // Its links by their words. A title can be all link, so a tap on one asks; beside them, or by
      // "Edit title", it's edited as written.
      Text(Words.title(card.row, links: true))
        .type(Typography.cardTitle)
        .foregroundStyle(card.row.done ? Tone.mutedForeground : Tone.foreground)
        .tint(Tone.link)
        .strikethrough(card.row.cancelled)
        .frame(maxWidth: .infinity, alignment: .leading)
        .contentShape(.rect)
        .onTapGesture { if card.viewOnly != true { focus = .title } }
        .environment(\.openURL, OpenURLAction { tapped = $0; return .handled })
        .confirmationDialog(
          tapped?.absoluteString ?? "",
          isPresented: .init(get: { tapped != nil }, set: { if !$0 { tapped = nil } }),
          titleVisibility: .visible, presenting: tapped
        ) { url in
          Button("Open link") { openURL(url) }
          Button("Copy link") { UIPasteboard.general.url = url }
          if card.viewOnly != true { Button("Edit title") { rewrite() } }
        }
        .accessibilityActions {
          if card.viewOnly != true { Button("Edit title") { rewrite() } }
        }
        .accessibilityIdentifier("title")
        .background(alignment: .topLeading) { titleField(card).opacity(0).accessibilityHidden(true) }
    } else {
      titleField(card)
    }
  }

  /// The menu it was chosen in takes the focus with it as it closes: asked for until it's there.
  private func rewrite() {
    rewriting = true
    Task {
      for _ in 0..<15 {
        try? await Task.sleep(for: .milliseconds(200))
        if focus == .title { break }
        focus = .title
      }
      rewriting = false
    }
  }

  private func titleField(_ card: TaskCard) -> some View {
    TextField("Title", text: $title.text, prompt: .quiet("Title"), axis: .vertical)
      .type(Typography.cardTitle)
      .foregroundStyle(card.row.done ? Tone.mutedForeground : Tone.foreground)
      .strikethrough(card.row.cancelled)
      .focused($focus, equals: .title)
      .allowsHitTesting(card.viewOnly != true)
      .submitLabel(.done)
      // @feature:keys.title-fields
      .onKeyPress(keys: [.tab], phases: .down) { press in
        guard press.held.isEmpty, card.viewOnly != true, !UIResponder.composing else {
          return .ignored
        }
        write(nil)
        return .handled
      }
      .onChange(of: title.text) {
        // A title is one line: Return ends it.
        guard title.text.contains(where: \.isNewline) else { return }
        title.text = title.text.split(whereSeparator: \.isNewline).joined(separator: " ")
        focus = nil
      }
      .accessibilityIdentifier("title")
  }

  // MARK: Notes and checklist

  /// Read until a tap on a line, or on the rest, begins writing there. Links stay links, and
  /// boxes are ticked either way.
  @ViewBuilder private func notes(_ card: TaskCard) -> some View {
    if card.viewOnly == true {
      // Someone else's to write.
      if !notes.text.isEmpty { NoteView(markdown: notes.text, linked: card.linked) }
    } else if typing != .notes, !notes.text.isEmpty {
      NoteView(
        markdown: notes.text, linked: card.linked, tick: { tick($0) },
        edit: { write($0) })
    } else {
      NoteEditor(
        text: $notes.text, writing: $noting, prompt: "Add a note", name: "notes", start: noteStart)
    }
  }

  private func write(_ line: [Int]?) {
    (noteStart, noting) = (line, true)
  }

  /// A box in the notes, ticked or no longer.
  private func tick(_ path: [Int]) {
    guard turning == nil,
      let new = NoteText.ticking(path, in: notes.text, server: session.server)
    else { return }
    notes.text = new
    save(.notes)
  }

  private func checklist(_ card: TaskCard) -> some View {
    VStack(alignment: .leading, spacing: 12) {
      OpenLines(lines: card.checklist) { session.checklist(card.id, $0) }
      ForEach(card.checklistDone) { line in
        CheckLine(line: line) { session.checklist(card.id, $0) }
      }
      HStack(spacing: 12) {
        Glyph(.add, 16).foregroundStyle(Tone.primaryText).frame(width: 19)
        TextField("Add item", text: $lines.item, prompt: .quiet("Add item"))
          .type(Typography.body)
          .focused($focus, equals: .newLine)
          .submitLabel(.next)
          .onSubmit {
            // Stays for the next one.
            if !lines.item.allSatisfy(\.isWhitespace) { focus = .newLine }
            addLine()
          }
          .accessibilityIdentifier("add item")
      }
    }
  }

  // MARK: Subtasks

  private func subtasks(_ card: TaskCard) -> some View {
    VStack(alignment: .leading, spacing: 4) {
      HStack(spacing: 6) {
        Text("Subtasks").type(Typography.label).foregroundStyle(Tone.mutedForeground)
        if let p = card.subtaskProgress {
          Text(verbatim: "\(p.done)/\(p.total)").type(Typography.label).monospacedDigit()
            .foregroundStyle(Tone.primaryText)
        }
        Text("tasks of their own, also in \(card.row.listName)").type(Typography.xs)
          .foregroundStyle(Tone.subtleForeground).lineLimit(1)
      }
      .padding(.horizontal, 16)
      .accessibilityElement(children: .combine)
      .accessibilityAddTraits(.isHeader)
      VStack(alignment: .leading, spacing: 0) {
        ForEach(card.subtasks) { sub in
          HStack(spacing: 0) {
            Button {
              sub.done ? session.reopen([sub.id]) : session.complete([sub.id])
            } label: {
              TaskBox(done: sub.done, priority: sub.priority).scaleEffect(16 / 19)
                .frame(width: 34, height: 36, alignment: .center)
                .contentShape(.rect)
            }
            .accessibilityLabel(sub.done ? "Reopen \(sub.name)" : "Complete \(sub.name)")
            Button {
              save(typing)
              open.open(sub)
            } label: {
              HStack(spacing: 8) {
                Text(sub.title.isEmpty ? String(localized: "Untitled") : sub.name)
                  .type(Typography.body).lineLimit(1)
                  .foregroundStyle(sub.done ? Tone.mutedForeground : Tone.foreground)
                  .strikethrough(sub.cancelled)
                Spacer(minLength: 0)
                Glyph(.chevronRight, 14).foregroundStyle(Tone.subtleForeground)
              }
              .frame(minHeight: 36)
              .contentShape(.rect)
            }
            .accessibilityIdentifier("open \(sub.title)")
          }
          .buttonStyle(.plain)
        }
        HStack(spacing: 0) {
          Glyph(.add, 16).foregroundStyle(Tone.primaryText).frame(width: 34)
          TextField("Add a subtask", text: $lines.subtask, prompt: .quiet("Add a subtask"))
            .type(Typography.body)
            .focused($focus, equals: .subtask)
            .submitLabel(.next)
            .onSubmit {
              // Stays for the next one.
              if !lines.subtask.allSatisfy(\.isWhitespace) { focus = .subtask }
              addSubtask()
            }
            .accessibilityIdentifier("add subtask")
        }
        .frame(minHeight: 40)
      }
      .padding(.trailing, 12)
      .padding(.vertical, 2)
      .background(Tone.muted.opacity(0.6), in: .rect(cornerRadius: Corner.tile, style: .continuous))
      .padding(.horizontal, 12)
    }
  }

  // MARK: The band

  private func band(_ card: TaskCard, comment: @escaping () -> Void) -> some View {
    let shown = buttons(card)
    return CardBand(label: "Done", id: "close card") {
      save(typing)
      dismiss()
    } place: {
      HeldMenu { places(card) } label: {
        let place = session.browse.shown.model?.place(card.row.listId)
        PlaceLabel(
          name: card.row.listName, icon: place?.icon ?? .lucide("list"),
          section: card.section?.name, more: true)
      }
      .buttonStyle(.plain)
      .accessibilityLabel("Move to")
      .accessibilityValue(card.row.listName)
      .accessibilityIdentifier("move")
    } tools: {
      BandTools(count: shown.count) {
        ForEach(shown, id: \.self) { quick($0, card, comment: comment) }
      }
      HeldMenu { more(card) } label: { BandIcon(icon: .more) }
        .simultaneousGesture(
          TapGesture().onEnded { session.guide.ok(.more) },
          including: guided && session.guide.beat == .more ? .all : .subviews)
        .guideMark(.more, task: card.id)
        .accessibilityLabel("More")
        .accessibilityIdentifier("more")
        .attaching(
          $attaching, for: .init(task: card.id, comment: false),
          beside: card.attachments.map(\.name), copying: $copying
        ) {
          session.files.attach($0, to: card.id)
        }
    }
    .modifier(
      CardKeys(card: card, can: keys(card), attaching: $attaching) { pressed($0, card, comment) }
        move: { list, section in
          if list == card.row.listId {
            session.move([card.id], to: list, section: section)
          } else {
            settled { session.move([card.id], to: list) }
          }
        })
  }

  // MARK: Keys

  /// What a key can do to it: what its buttons and its menu can.
  private func keys(_ card: TaskCard) -> Set<KeyAct> {
    var keys: Set<KeyAct> = [.comment, .activity]
    if offered(.link, card) { keys.insert(.link) }
    if offered(.follow, card) { keys.insert(.follow) }
    guard card.viewOnly != true, card.trashed != true else { return keys }
    keys.formUnion([.pin, .tag, .move, .duplicate, .delete])
    if !copying { keys.formUnion([.attach, .draw]) }
    if offered(.checklist, card) { keys.insert(.checklist) }
    if card.wontDo { keys.insert(.wontDo) }
    guard !card.row.isNote else { return keys }
    keys.formUnion([
      .complete, .today, .tomorrow, .evening, .when, .deadline, .priority0, .priority1, .priority2,
      .priority3, .subtask,
    ])
    if offered(.assign, card) { keys.insert(.assignee) }
    if !card.row.done { keys.insert(.convert) }
    return keys
  }

  private func pressed(_ act: KeyAct, _ card: TaskCard, _ comment: () -> Void) {
    switch act {
    // @feature:keys.complete-date-priority
    case .complete:
      leave { card.row.done ? session.reopen([card.id]) : session.complete([card.id]) }
    case .today: session.when(card.id, .quick(Words.iso(.now), evening: false))
    case .tomorrow:
      guard let day = Calendar.current.date(byAdding: .day, value: 1, to: .now) else { return }
      session.when(card.id, .quick(Words.iso(day), evening: false))
    case .priority0: session.prioritise([card.id], 0)
    case .priority1: session.prioritise([card.id], 1)
    case .priority2: session.prioritise([card.id], 2)
    case .priority3: session.prioritise([card.id], 3)
    // @feature:keys.task-menu-keys
    case .evening: session.when(card.id, .quick(Words.iso(.now), evening: true))
    case .when: plan(.main)
    case .deadline: plan(.deadline)
    case .subtask: split(card)
    case .checklist: turn(card)
    case .tag: tag()
    case .comment: comment()
    case .draw: attaching = .drawing
    case .assignee: assign()
    case .pin: session.pin([card.id])
    case .link: UIPasteboard.general.url = session.link(to: card.code)
    case .follow: session.follow(card.id, !card.following)
    case .activity: looking = true
    case .duplicate: session.duplicate([card.id])
    case .convert: session.convert([card.id], toNote: true)
    case .wontDo:
      if card.wontDoAsks { giving = true } else { leave { session.wontDo([card.id]) } }
    case .delete: delete(card)
    default: break
    }
  }

  private func delete(_ card: TaskCard) {
    save(typing)
    leaving = true
    session.trash([card.id])
    dismiss()
  }

  // @feature:tasks.detail-actions
  /// The actions chosen in Settings that this task has; the guide points at When.
  private func buttons(_ card: TaskCard) -> [DetailAction] {
    let chosen = session.detailActions
    return (guided && !chosen.contains(.due) ? [.due] + chosen : chosen).filter { offered($0, card) }
  }

  private func offered(_ action: DetailAction, _ card: TaskCard) -> Bool {
    switch action {
    case .due: !card.row.isNote && card.when.chip == nil
    case .deadline, .priority, .subtask: !card.row.isNote
    case .assign: !card.row.isNote && !others.people.isEmpty
    case .checklist: card.checklistAllowed
    case .attach: card.viewOnly != true
    case .follow: others.canFollow
    case .pin: !card.row.done
    case .link: session.link(to: card.code) != nil
    case .tags, .comment, .activity, .duplicate: true
    }
  }

  @ViewBuilder private func quick(
    _ action: DetailAction, _ card: TaskCard, comment: @escaping () -> Void
  ) -> some View {
    switch action {
    case .due:
      press(action, id: "when") { plan(.main) }
        .guideMark(.when, task: card.id)
    case .checklist:
      press(
        action, name: card.checklistMode ? "Back to notes" : "Make a checklist",
        color: card.checklistMode ? Tone.primaryText : Tone.mutedForeground
      ) { turn(card) }
    case .attach:
      HeldMenu { AttachWays { attaching = $0 } } label: {
        BandIcon(icon: .attachment).opacity(copying ? 0 : 1)
          .overlay { if copying { ProgressView() } }
      }
      .disabled(copying)
      .accessibilityLabel(action.name)
      .accessibilityIdentifier("attach")
    case .priority:
      HeldMenu {
        Priorities(on: card.row.priority) { session.prioritise([card.id], $0) }
      } label: {
        BandIcon(icon: .flag, color: Tone.priority(card.row.priority) ?? Tone.mutedForeground)
      }
      .accessibilityLabel(action.name)
      .accessibilityIdentifier("quick priority")
    case .follow:
      press(
        action, name: card.following ? "Unfollow" : "Follow",
        icon: card.following ? .bellOff : .bell
      ) { session.follow(card.id, !card.following) }
    case .pin:
      press(
        action, name: card.row.pinned ? "Unpin" : "Pin", icon: card.row.pinned ? .unpin : .pin
      ) { session.pin([card.id]) }
    case .deadline: press(action) { plan(.deadline) }
    case .assign: press(action) { assign() }
    case .tags: press(action) { tag() }
    case .subtask: press(action) { split(card) }
    case .comment: press(action, act: comment)
    case .activity: press(action) { looking = true }
    case .link: press(action) { UIPasteboard.general.url = session.link(to: card.code) }
    case .duplicate: press(action) { session.duplicate([card.id]) }
    }
  }

  private func press(
    _ action: DetailAction, name: LocalizedStringKey? = nil, id: String? = nil, icon: Icon? = nil,
    color: Color = Tone.mutedForeground, act: @escaping () -> Void
  ) -> some View {
    Button(action: act) { BandIcon(icon: icon ?? action.icon, color: color) }
      .buttonStyle(.plain)
      .accessibilityLabel(name ?? action.name)
      .accessibilityIdentifier(id ?? "quick \(action.rawValue)")
  }

  private func split(_ card: TaskCard) {
    splitting = true
    // Its field is there from the next frame on.
    Task { focus = .subtask }
    if !session.guide.running { session.tips.explain(.subtask, on: card.id) }
  }

  /// The lists it can go to, and its own list's sections.
  @ViewBuilder private func places(_ card: TaskCard) -> some View {
    if !card.sections.isEmpty {
      Section(card.row.listName) {
        ForEach(card.sections) { section in
          Button {
            session.move([card.id], to: card.row.listId, section: section.id)
          } label: {
            if section.id == card.section?.id {
              Label(section.name, systemImage: "checkmark")
            } else {
              Text(section.name)
            }
          }
        }
      }
    }
    if let browse = session.browse.shown.model {
      Section("Move to") {
        ForEach(browse.places) { place in
          if place.id != card.row.listId {
            // It goes on there as another task, and this card closes.
            Button(place.name) { settled { session.move([card.id], to: place.id) } }
          }
        }
      }
    }
  }

  @ViewBuilder private func more(_ card: TaskCard) -> some View {
    if !card.row.isNote {
      Button(card.row.done ? "Reopen" : "task.done", systemImage: card.row.done ? "arrow.uturn.backward" : "checkmark") {
        leave { card.row.done ? session.reopen([card.id]) : session.complete([card.id]) }
      }
    }
    Button(card.row.pinned ? "Unpin" : "Pin", systemImage: card.row.pinned ? "pin.slash" : "pin") {
      session.pin([card.id])
    }
    Menu("Move", systemImage: "folder") { places(card) }
    let shown = buttons(card)
    if offered(.due, card), !shown.contains(.due) {
      Button("When", systemImage: "calendar") { plan(.main) }
    }
    if offered(.checklist, card), !shown.contains(.checklist) {
      Button(
        card.checklistMode ? "Back to notes" : "Make a checklist", systemImage: "checklist"
      ) { turn(card) }
    }
    if offered(.attach, card), !shown.contains(.attach) {
      Menu("Attach a file", systemImage: "paperclip") { AttachWays { attaching = $0 } }
        .disabled(copying)
    }
    Button("Tags", systemImage: "tag") { tag() }
    if !card.row.isNote {
      if !others.people.isEmpty {
        Button("Assign", systemImage: "person") { assign() }
      }
      Menu("Priority", systemImage: "flag") {
        Priorities(on: card.row.priority) { session.prioritise([card.id], $0) }
      }
      Button("Deadline", systemImage: "hourglass") { plan(.deadline) }
      Button("Someday", systemImage: "sofa") { session.when(card.id, .someday) }
      if card.subtasks.isEmpty {
        Button("Add a subtask", systemImage: "plus") { split(card) }
      }
    }
    Button("Duplicate", systemImage: "plus.square.on.square") { session.duplicate([card.id]) }
    if card.row.isNote {
      if open.notebook != card.row.listId {
        Button("Turn into a task", systemImage: "checkmark.square") {
          session.convert([card.id], toNote: false)
        }
      }
    } else if !card.row.done {
      Button("Turn into a note", systemImage: "note") { session.convert([card.id], toNote: true) }
      if card.parentTitle != nil {
        Button("Make it a normal task", systemImage: "decrease.indent") { session.unnest([card.id]) }
      }
    }
    if !card.row.isNote, card.when.chip?.start != nil {
      Button("Add to calendar", systemImage: "calendar.badge.plus") {
        save(typing)
        Task { event = await session.event(of: card.id) }
      }
    }
    Button("Activity", systemImage: "clock.arrow.circlepath") { looking = true }
    // @feature:tasks.follow
    if others.canFollow {
      Button(
        card.following ? "Unfollow" : "Follow", systemImage: card.following ? "bell.slash" : "bell"
      ) { session.follow(card.id, !card.following) }
    }
    if let link = session.link(to: card.code) {
      Button("Copy link", systemImage: "link") { UIPasteboard.general.url = link }
    }
    Divider()
    if card.skip {
      Button("Skip this one", systemImage: "forward.end") {
        save(typing)
        session.skip([card.id])
      }
    }
    if card.wontDo {
      Button("Won’t do", systemImage: "circle.slash") {
        if card.wontDoAsks { giving = true } else { leave { session.wontDo([card.id]) } }
      }
    }
    Button("Delete", systemImage: "trash", role: .destructive) { delete(card) }
  }
}

/// What keys do on a card, with what only they open: a button's menu can't be opened for one.
private struct CardKeys: ViewModifier {
  let card: TaskCard
  let can: Set<KeyAct>
  @Binding var attaching: AttachWay?
  let act: (KeyAct) -> Void
  /// To a list, or to a section of its own.
  let move: (String, String?) -> Void
  @State private var moving = false
  @State private var choosing = false

  func body(content: Content) -> some View {
    content
      .keys(can, .card) { act, _ in
        switch act {
        case .move: moving = true
        case .attach: choosing = true
        default: self.act(act)
        }
      }
      .sheet(isPresented: $moving) { TaskMoveSheet(card: card, move: move).says() }
      .confirmationDialog("Attach a file", isPresented: $choosing, titleVisibility: .visible) {
        AttachWays { attaching = $0 }
      }
  }
}

// @feature:history.trash-note
/// Over the title of a task that's in the trash (opened again from Activity, say): it says so, with
/// the trash's Restore.
private struct TrashedNote: View {
  let isNote: Bool
  /// Nil: it's in a list the user only looks at.
  let restore: (() -> Void)?

  var body: some View {
    HStack(spacing: 8) {
      Glyph(.trash, 16).foregroundStyle(Tone.mutedForeground)
      Text(isNote ? "This note is in the trash" : "This task is in the trash")
        .type(Typography.body).foregroundStyle(Tone.mutedForeground)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.vertical, 8)
        .accessibilityIdentifier("in the trash")
      if let restore {
        Button(action: restore) {
          HStack(spacing: 6) {
            Glyph(.restore, 16)
            Text("Restore").type(Typography.rowMedium)
          }
          .foregroundStyle(Tone.foreground)
          .padding(.horizontal, 10)
          .frame(minHeight: 44)
          .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("restore")
      }
    }
    .padding(.leading, 12)
    .padding(.trailing, 4)
    .background(Tone.fillQuiet, in: .rect(cornerRadius: Corner.control, style: .continuous))
  }
}

/// A checklist's open lines, each dragged by its grip to another place.
private struct OpenLines: View {
  let lines: [TaskCard.CheckItem]
  let edit: (ChecklistEdit) -> Void
  /// The order after a drop, until the card has it.
  @State private var order: [String]?
  @State private var heights: [String: CGFloat] = [:]
  @State private var held: Held?
  /// How far it's dragged.
  @State private var by: CGFloat = 0
  /// The line it would go before.
  @State private var to = 0

  private struct Held: Equatable {
    let id: String
    let from: Int
    let start: CGFloat
  }

  private var shown: [TaskCard.CheckItem] {
    guard let order else { return lines }
    let known = order.compactMap { id in lines.first { $0.id == id } }
    return known + lines.filter { !order.contains($0.id) }
  }

  var body: some View {
    let shown = self.shown
    VStack(spacing: 0) {
      ForEach(Array(shown.enumerated()), id: \.element.id) { at, line in
        HStack(alignment: .top, spacing: 8) {
          CheckLine(line: line, still: held != nil, edit: edit)
          if shown.count > 1 { grip(line, at, of: shown) }
        }
        // The space between two, half each: a place is as tall as its line with it.
        .padding(.vertical, 6)
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { heights[line.id] = $0 }
        .background {
          if held?.id == line.id {
            Tone.card.shadow(color: .black.opacity(0.14), radius: 8, y: 2).padding(.horizontal, -10)
          }
        }
        .offset(y: moved(line, at))
        .zIndex(held?.id == line.id ? 1 : 0)
        // At the finger at once, while the others glide.
        .transaction { if held?.id == line.id { $0.animation = nil } }
      }
    }
    .padding(.vertical, -6)
    .coordinateSpace(.named("checklist"))
    .sensoryFeedback(trigger: held?.id) { _, now in now == nil ? nil : .impact(weight: .medium) }
    .sensoryFeedback(.selection, trigger: to) { _, _ in held != nil }
    .onChange(of: lines.map(\.id)) { if held == nil { order = nil } }
    // Not taken: as it was.
    .task(id: order) {
      guard order != nil else { return }
      try? await Task.sleep(for: .seconds(3))
      if !Task.isCancelled, held == nil { withAnimation(.snappy) { order = nil } }
    }
  }

  private func grip(_ line: TaskCard.CheckItem, _ at: Int, of all: [TaskCard.CheckItem]) -> some View {
    Glyph(.grip, 16).foregroundStyle(Tone.subtleForeground)
      .onFirstLine(of: Typography.body)
      .padding(12).contentShape(.rect)
      .gesture(
        Hold(space: "checklist", after: 0) { phase, finger, _ in
          drag(phase, line, at, finger.y, all)
        }
      )
      .accessibilityElement()
      .accessibilityLabel("Reorder \(line.text)")
      .accessibilityIdentifier("grip \(line.text)")
      .accessibilityAddTraits(.isButton)
      .accessibilityActions {
        if at > 0 { Button("Move up") { move(at, to: at - 1, all) } }
        if at < all.count - 1 { Button("Move down") { move(at, to: at + 1, all) } }
      }
      .padding(-12)
  }

  /// Where a line shows while one is dragged: that one at the finger, the others making room.
  private func moved(_ line: TaskCard.CheckItem, _ at: Int) -> CGFloat {
    guard let held else { return 0 }
    if held.id == line.id { return by }
    let height = heights[held.id] ?? 0
    if at > held.from, at < to { return -height }
    if at < held.from, at >= to { return height }
    return 0
  }

  private func drag(
    _ phase: Hold.Phase, _ line: TaskCard.CheckItem, _ at: Int, _ finger: CGFloat,
    _ all: [TaskCard.CheckItem]
  ) {
    switch phase {
    case .began:
      guard held == nil else { return }
      (by, to) = (0, at)
      held = Held(id: line.id, from: at, start: finger)
    case .moved:
      guard let held, held.id == line.id else { return }
      by = finger - held.start
      let tall = all.map { Double(heights[$0.id] ?? 0) }
      guard tall.indices.contains(held.from) else { return }
      let middle = tall[..<held.from].reduce(0, +) + tall[held.from] / 2 + Double(by)
      let next = Arrange.place(of: held.from, middle: middle, heights: tall)
      if next != to { withAnimation(.snappy(duration: 0.2)) { to = next } }
    case .ended:
      guard let now = held, now.id == line.id else { return }
      withAnimation(.snappy) { held = nil }
      // Gone from the list meanwhile, or another came: it isn't where it was taken.
      guard all.indices.contains(now.from), all[now.from].id == now.id else { return }
      move(now.from, to: to > now.from ? to - 1 : to, all)
    case .cancelled:
      guard held?.id == line.id else { return }
      withAnimation(.snappy) { held = nil }
    }
  }

  private func move(_ from: Int, to: Int, _ all: [TaskCard.CheckItem]) {
    guard from != to else { return }
    var ids = all.map(\.id)
    ids.insert(ids.remove(at: from), at: to)
    withAnimation(.snappy) { order = ids }
    edit(.move(line: all[from].id, to: to))
  }
}

/// One line of a checklist: its box and its text, edited in place.
private struct CheckLine: View {
  let line: TaskCard.CheckItem
  /// One is being dragged: this isn't swiped.
  let still: Bool
  let edit: (ChecklistEdit) -> Void
  @State private var typed: Typed
  @Environment(\.scenePhase) private var scene
  @FocusState private var typing: Bool
  /// How far it's pulled to the left; back by itself when the finger is taken away.
  @GestureState(resetTransaction: Transaction(animation: .snappy)) private var pull: CGFloat = 0
  /// Swiped away: it stays out until the list is without it.
  @State private var gone = false

  init(
    line: TaskCard.CheckItem, still: Bool = false, edit: @escaping (ChecklistEdit) -> Void
  ) {
    self.line = line
    self.still = still
    self.edit = edit
    _typed = State(initialValue: Typed(line.text))
  }

  var body: some View {
    HStack(alignment: .top, spacing: 12) {
      Button {
        edit(.tick(line: line.id, done: !line.done))
      } label: {
        TaskBox(done: line.done, priority: 0)
          .onFirstLine(of: Typography.body)
          .padding(10).contentShape(.rect).padding(-10)
      }
      .buttonStyle(.plain)
      .accessibilityLabel(line.done ? "Reopen \(line.text)" : "Complete \(line.text)")
      .accessibilityAction(named: "Delete item") { edit(.delete(line: line.id)) }
      TextField("Item", text: $typed.text)
        .type(Typography.body)
        .focused($typing)
        .foregroundStyle(line.done ? Tone.mutedForeground : Tone.foreground)
        .submitLabel(.done)
        .accessibilityIdentifier("item \(line.text)")
    }
    .contentShape(.rect)
    .offset(x: gone ? -500 : pull)
    .background(alignment: .trailing) {
      if pull < 0 || gone {
        Glyph(.trash, 18).foregroundStyle(Tone.destructive).padding(.trailing, 12)
          .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .trailing)
          .background(Tone.destructiveSoft, in: .rect(cornerRadius: Corner.control, style: .continuous))
          .mask(alignment: .trailing) {
            Rectangle().frame(width: gone ? 500 : -pull)
          }
          .padding(.vertical, -4)
          .accessibilityHidden(true)
      }
    }
    .clipShape(.rect.inset(by: -10))
    .gesture(swipe, isEnabled: !typing && !gone && !still)
    .sensoryFeedback(.impact(weight: .light), trigger: gone) { $1 }
    // Refused, or taken back before it was gone: it's here again.
    .task(id: gone) {
      guard gone else { return }
      try? await Task.sleep(for: .seconds(1))
      if !Task.isCancelled { withAnimation(.snappy) { gone = false } }
    }
    .onChange(of: line.text) { typed.follow(line.text, typing: typing) }
    .onChange(of: typing) { if !typing { save() } }
    .onDisappear { if typing { save() } }
    // Emptied it may be about to get other words: it goes only once it's left.
    .onChange(of: scene) { if scene != .active, typing, !blank { save() } }
    .task(id: typed.text) {
      try? await Task.sleep(for: .seconds(1))
      if !Task.isCancelled, typing, !blank { save() }
    }
  }

  private var blank: Bool { typed.text.allSatisfy(\.isWhitespace) }

  // @feature:tasks.checklist-swipe
  /// To the left, past a third of the line or quickly: it's deleted, and the toast has Undo.
  private var swipe: some Gesture {
    DragGesture(minimumDistance: 20)
      .updating($pull) { drag, pull, _ in pull = Self.pulled(drag) }
      .onEnded { drag in
        let by = Self.pulled(drag)
        guard by < -110 || by < -40 && drag.predictedEndTranslation.width < -260 else { return }
        withAnimation(.snappy) { gone = true }
        edit(.delete(line: line.id))
      }
  }

  private static func pulled(_ drag: DragGesture.Value) -> CGFloat {
    let by = drag.translation
    return by.width < 0 && -by.width > abs(by.height) ? by.width : 0
  }

  /// An emptied line goes.
  private func save() {
    guard let text = typed.take() else { return }
    edit(blank ? .delete(line: line.id) : .edit(line: line.id, text: text))
  }
}
