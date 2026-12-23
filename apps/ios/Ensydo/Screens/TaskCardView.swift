import EnsydoKit
import SwiftUI

/// The task whose card is open. A row opens it, wherever it stands.
@Observable
final class OpenCard {
  struct ID: Identifiable, Hashable { let id: String }
  var task: ID?
  func open(_ task: TaskRow) { self.task = ID(id: task.id) }
}

/// A task's card, a sheet: everything about it, edited where it stands. There's no Save: a change
/// is written as it's made.
struct TaskCardView: View {
  @State private var model: ScreenModel<TaskCard>
  @Environment(Session.self) private var session
  @Environment(OpenCard.self) private var open
  @Environment(\.dismiss) private var dismiss
  @Environment(\.scenePhase) private var scene
  @State private var title = ""
  @State private var notes = ""
  @State private var newLine = ""
  @State private var subtask = ""
  /// A first subtask is being added.
  @State private var splitting = false
  @State private var comment = ""
  @State private var dating: Dating?
  @FocusState private var focus: Field?

  private enum Field: Hashable { case title, notes, newLine, subtask, comment }

  init(id: String, hub: ScreenHub) {
    _model = State(initialValue: ScreenModel(.task(id), hub))
  }

  var body: some View {
    ScrollViewReader { scroller in
      ScrollView {
        if let card = model.shown.model { content(card) }
      }
      .scrollDismissesKeyboard(.interactively)
      .safeAreaInset(edge: .bottom, spacing: 0) {
        if let card = model.shown.model {
          VStack(alignment: .leading, spacing: 0) {
            chips(card) { withAnimation(.snappy) { scroller.scrollTo("comments", anchor: .top) } }
              .padding(.horizontal, 12)
              .padding(.vertical, 10)
            band(card)
          }
          .background(Tone.card)
        }
      }
    }
    .background(Tone.card)
    .presentationDetents([.medium, .large])
    .presentationDragIndicator(.visible)
    .presentationBackground(Tone.card)
    .task { await model.run() }
    .onChange(of: model.shown.model, initial: true) { old, new in
      guard let new else {
        // Deleted, here or on another device.
        if case .missing = model.shown { dismiss() }
        return
      }
      // What's being typed stays.
      if focus != .title { title = new.row.title }
      if focus != .notes { notes = new.body }
    }
    .onChange(of: focus) { was, _ in save(was) }
    .onDisappear { save(focus) }
    // The app may be ended any time after it left the screen, or while someone's typing.
    .onChange(of: scene) { if scene != .active { save(focus) } }
    .task(id: title + notes) {
      try? await Task.sleep(for: .seconds(1))
      if !Task.isCancelled { save(focus) }
    }
    .sheet(item: $dating) { which in
      if let card = model.shown.model { DateSheet(card: card, which: which) }
    }
  }

  private func save(_ field: Field?) {
    guard let card = model.shown.model else { return }
    switch field {
    case .title: session.retitle(card.row, title)
    case .notes: if notes != card.body { session.note(card.row, notes) }
    case .newLine, .subtask, .comment, nil: break
    }
  }

  private func content(_ card: TaskCard) -> some View {
    VStack(alignment: .leading, spacing: 0) {
      HStack(alignment: .firstTextBaseline, spacing: 10) {
        if !card.row.isNote {
          Button {
            card.row.done ? session.reopen([card.id]) : session.complete([card.id])
          } label: {
            TaskBox(done: card.row.done, priority: card.row.priority)
              .alignmentGuide(.firstTextBaseline) { $0[VerticalAlignment.center] + 6 }
              .padding(12).contentShape(.rect).padding(-12)
          }
          .buttonStyle(.plain)
          .sensoryFeedback(.success, trigger: card.row.done) { _, now in now }
          .accessibilityLabel(card.row.done ? "Reopen" : "Complete")
          .accessibilityIdentifier("card check")
        }
        TextField("Title", text: $title, axis: .vertical)
          .type(Typography.cardTitle)
          .foregroundStyle(card.row.done ? Tone.mutedForeground : Tone.foreground)
          .strikethrough(card.row.cancelled)
          .focused($focus, equals: .title)
          .submitLabel(.done)
          .onChange(of: title) {
            // A title is one line: Return ends it.
            guard title.contains(where: \.isNewline) else { return }
            title = title.split(whereSeparator: \.isNewline).joined(separator: " ")
            focus = nil
          }
          .accessibilityIdentifier("title")
      }
      .padding(.horizontal, 12)
      .frame(minHeight: 48)
      notes(card).padding(.horizontal, 14).padding(.top, 2)
      if card.checklistMode { checklist(card).padding(.horizontal, 12).padding(.top, 16) }
      if !card.subtasks.isEmpty || splitting { subtasks(card).padding(.top, 24) }
      comments(card).padding(.horizontal, 14).padding(.top, 24).id("comments")
    }
    .padding(.top, 20)
    .padding(.bottom, 8)
    .frame(maxWidth: .infinity, alignment: .leading)
    .animation(.snappy, value: card)
  }

  // MARK: Dates, priority, tags

  /// What the task has; what it hasn't is offered on the band.
  private func chips(_ card: TaskCard, toComments: @escaping () -> Void) -> some View {
    Flow(spacing: 6) {
      if !card.row.isNote {
        if let chip = card.when.chip, let start = Words.start(chip) {
          let icon: Icon = chip.someday ? .someday : chip.repeat ? .repeats : .calendar
          Menu { whenMenu(card) } label: { CardChip.date(icon, start, tone: card.when.tone) }
            .accessibilityIdentifier("when")
        }
        if let chip = card.when.chip, let deadline = Words.deadline(chip) {
          Button { dating = .deadline } label: {
            CardChip.date(.deadline, deadline, tone: chip.start == nil ? card.when.tone : nil)
          }
        }
        if card.row.priority > 0 {
          Menu { priorities(card) } label: { CardChip.priority(card.row.priority) }
        }
      }
      if card.row.pinned {
        Button { session.pin([card.id]) } label: {
          CardChip(icon: .pin, text: String(localized: "Pinned"), iconColor: Tone.pin, filled: 0.25)
        }
        .accessibilityLabel("Unpin")
      }
      if !card.row.tags.isEmpty {
        CardChip(
          icon: .tag, text: card.row.tags.joined(separator: ", "), iconColor: Tone.mutedForeground)
      }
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

  @ViewBuilder private func whenMenu(_ card: TaskCard) -> some View {
    ForEach(card.picker.quick) { day in
      Button {
        session.when(card.id, .quick(day.date, evening: day.kind == "evening"))
      } label: {
        Label(Words.quick(day.kind), systemImage: day.on ? "checkmark" : Words.symbol(day.kind))
      }
    }
    Button("Pick a date…", systemImage: "calendar") { dating = .start }
    Button {
      session.when(card.id, .someday)
    } label: {
      Label { Text("Someday") } icon: { Icon.someday.image() }
    }
    Button {
      dating = .deadline
    } label: {
      Label { Text("Deadline") } icon: { Icon.deadline.image() }
    }
    if card.when.chip != nil {
      Button("Clear dates", systemImage: "xmark", role: .destructive) {
        session.when(card.id, .clear)
      }
    }
  }

  private func priorities(_ card: TaskCard) -> some View {
    ForEach([3, 2, 1, 0], id: \.self) { level in
      Button {
        session.prioritise([card.id], level)
      } label: {
        Label(
          Words.priority(level),
          systemImage: level == card.row.priority ? "checkmark" : level == 0 ? "flag.slash" : "flag")
      }
    }
  }

  // MARK: Notes and checklist

  @ViewBuilder private func notes(_ card: TaskCard) -> some View {
    if focus != .notes, !notes.isEmpty {
      // Read as text; a tap edits its Markdown. Links stay links.
      Text(Self.marked(notes))
        .type(Typography.body)
        .foregroundStyle(Tone.foreground)
        .tint(Tone.link)
        .frame(maxWidth: .infinity, alignment: .leading)
        .contentShape(.rect)
        .onTapGesture { focus = .notes }
        .accessibilityAddTraits(.isButton)
        .accessibilityHint("Edits the notes")
        .background(alignment: .topLeading) { editor.opacity(0).accessibilityHidden(true) }
    } else {
      editor
    }
  }

  /// Always there, so a tap on the text can focus it.
  private var editor: some View {
    TextField("Add a note", text: $notes, axis: .vertical)
      .type(Typography.body)
      .focused($focus, equals: .notes)
      .accessibilityIdentifier("notes")
  }

  private static func marked(_ text: String) -> AttributedString {
    (try? AttributedString(
      markdown: text, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace)))
      ?? AttributedString(text)
  }

  private func checklist(_ card: TaskCard) -> some View {
    VStack(alignment: .leading, spacing: 12) {
      ForEach(card.checklist + card.checklistDone) { line in
        CheckLine(line: line) { session.checklist(card.id, $0) }
      }
      HStack(spacing: 12) {
        Glyph(.add, 16).foregroundStyle(Tone.primaryText).frame(width: 19)
        TextField("Add item", text: $newLine)
          .type(Typography.body)
          .focused($focus, equals: .newLine)
          .submitLabel(.next)
          .onSubmit {
            let text = newLine
            newLine = ""
            if text.trimmingCharacters(in: .whitespaces).isEmpty { return }
            session.checklist(card.id, .add(text))
            // Stays for the next one.
            focus = .newLine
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
            .accessibilityLabel(sub.done ? "Reopen \(sub.title)" : "Complete \(sub.title)")
            Button {
              save(focus)
              open.open(sub)
            } label: {
              HStack(spacing: 8) {
                Text(sub.title.isEmpty ? String(localized: "Untitled") : sub.title)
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
          TextField("Add a subtask", text: $subtask)
            .type(Typography.body)
            .focused($focus, equals: .subtask)
            .submitLabel(.next)
            .onSubmit {
              let text = subtask.trimmingCharacters(in: .whitespaces)
              subtask = ""
              if text.isEmpty { return }
              session.addSubtask(of: card.id, text)
              // Stays for the next one.
              focus = .subtask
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

  // MARK: Comments

  private func comments(_ card: TaskCard) -> some View {
    VStack(alignment: .leading, spacing: 12) {
      Text("Comments").type(Typography.label).foregroundStyle(Tone.mutedForeground)
        .accessibilityAddTraits(.isHeader)
      ForEach(card.comments) { comment in
        HStack(alignment: .top, spacing: 10) {
          Face(avatar: comment.avatar, size: 28)
          VStack(alignment: .leading, spacing: 2) {
            HStack(spacing: 6) {
              Text(comment.own ? String(localized: "You") : comment.name)
                .type(Typography.label).foregroundStyle(Tone.foreground)
              if let at = comment.createdAt.flatMap(Words.moment) {
                Text(at, format: .relative(presentation: .named)).type(Typography.xs)
                  .foregroundStyle(Tone.mutedForeground)
              }
            }
            Text(Self.marked(comment.body)).type(Typography.body).foregroundStyle(Tone.foreground)
              .tint(Tone.link)
          }
        }
        .accessibilityElement(children: .combine)
      }
      HStack(alignment: .bottom, spacing: 8) {
        TextField(
          card.comments.isEmpty ? "Add a comment" : "Reply…", text: $comment, axis: .vertical
        )
        .type(Typography.body)
        .focused($focus, equals: .comment)
        .padding(.vertical, 4)
        .accessibilityIdentifier("add comment")
        SendButton(ready: !comment.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty) {
          session.comment(on: card.id, comment.trimmingCharacters(in: .whitespacesAndNewlines))
          comment = ""
          focus = nil
        }
        .accessibilityLabel("Send comment")
      }
      .padding(.leading, 10)
      .padding(4)
      .background(Tone.muted, in: .rect(cornerRadius: Corner.tile, style: .continuous))
    }
  }

  // MARK: The band

  private func band(_ card: TaskCard) -> some View {
    CardBand(label: "Done", id: "close card") {
      save(focus)
      dismiss()
    } place: {
      Menu { places(card) } label: {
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
      if !card.row.isNote, card.when.chip == nil {
        Menu { whenMenu(card) } label: { BandIcon(icon: .calendar) }
          .accessibilityLabel("When")
          .accessibilityIdentifier("when")
      }
      if card.checklistAllowed {
        Button {
          save(focus)
          session.checklist(card.id, .mode(!card.checklistMode))
        } label: {
          BandIcon(icon: .checklist, color: card.checklistMode ? Tone.primaryText : Tone.mutedForeground)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(card.checklistMode ? "Back to notes" : "Make a checklist")
      }
      Menu { more(card) } label: { BandIcon(icon: .more) }
        .accessibilityLabel("More")
        .accessibilityIdentifier("more")
    }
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
        ForEach([browse.inbox].compactMap { $0 } + browse.areas.flatMap(\.lists)) { place in
          if place.id != card.row.listId {
            Button(place.name) { session.move([card.id], to: place.id) }
          }
        }
      }
    }
  }

  @ViewBuilder private func more(_ card: TaskCard) -> some View {
    Button(card.row.pinned ? "Unpin" : "Pin", systemImage: card.row.pinned ? "pin.slash" : "pin") {
      session.pin([card.id])
    }
    if !card.row.isNote {
      Menu("Priority", systemImage: "flag") { priorities(card) }
      Button("Deadline", systemImage: "hourglass") { dating = .deadline }
      if card.subtasks.isEmpty {
        Button("Add a subtask", systemImage: "plus") {
          splitting = true
          // Its field is there from the next frame on.
          Task { focus = .subtask }
        }
      }
    }
    Button("Duplicate", systemImage: "plus.square.on.square") { session.duplicate([card.id]) }
    Divider()
    Button("Delete", systemImage: "trash", role: .destructive) {
      session.trash([card.id])
      dismiss()
    }
  }
}

/// One line of a checklist: its box and its text, edited in place.
private struct CheckLine: View {
  let line: TaskCard.CheckItem
  let edit: (ChecklistEdit) -> Void
  @State private var text: String
  @FocusState private var typing: Bool

  init(line: TaskCard.CheckItem, edit: @escaping (ChecklistEdit) -> Void) {
    self.line = line
    self.edit = edit
    _text = State(initialValue: line.text)
  }

  var body: some View {
    HStack(alignment: .firstTextBaseline, spacing: 12) {
      Button {
        edit(.tick(line: line.id, done: !line.done))
      } label: {
        TaskBox(done: line.done, priority: 0)
          .alignmentGuide(.firstTextBaseline) { $0[VerticalAlignment.center] + 6 }
          .padding(10).contentShape(.rect).padding(-10)
      }
      .buttonStyle(.plain)
      .accessibilityLabel(line.done ? "Reopen \(line.text)" : "Complete \(line.text)")
      TextField("Item", text: $text)
        .type(Typography.body)
        .focused($typing)
        .foregroundStyle(line.done ? Tone.mutedForeground : Tone.foreground)
        .submitLabel(.done)
    }
    .onChange(of: line.text) { if !typing { text = line.text } }
    .onChange(of: typing) { if !typing { save() } }
    .onDisappear { if typing { save() } }
  }

  /// An emptied line goes.
  private func save() {
    if text == line.text { return }
    edit(
      text.trimmingCharacters(in: .whitespaces).isEmpty
        ? .delete(line: line.id) : .edit(line: line.id, text: text))
  }
}

/// Which date a `DateSheet` sets.
enum Dating: Identifiable {
  case start, deadline
  var id: Self { self }
}

/// The system's calendar for a start or a deadline, with a time if wanted. A tap sets it at once.
struct DateSheet: View {
  let card: TaskCard
  let which: Dating
  @Environment(Session.self) private var session
  @Environment(\.dismiss) private var dismiss
  @State private var day: Date
  @State private var time: Date
  @State private var timed: Bool

  init(card: TaskCard, which: Dating) {
    self.card = card
    self.which = which
    let has = which == .start ? card.when.chip?.start : card.when.chip?.deadline
    _day = State(initialValue: has.map { Words.date($0.date) } ?? .now)
    _timed = State(initialValue: has?.time != nil)
    _time = State(
      initialValue: has?.time.flatMap(Words.clock)
        ?? Calendar.current.date(bySettingHour: 9, minute: 0, second: 0, of: .now) ?? .now)
  }

  private var set: Bool {
    (which == .start ? card.when.chip?.start : card.when.chip?.deadline) != nil
  }

  var body: some View {
    NavigationStack {
      ScrollView {
        DatePicker("Date", selection: $day, displayedComponents: .date)
          .datePickerStyle(.graphical)
        HStack {
          Toggle("Time", isOn: $timed.animation(.snappy)).disabled(!set)
          if timed {
            DatePicker("Time", selection: $time, displayedComponents: .hourAndMinute).labelsHidden()
          }
        }
        .padding(.horizontal, 8)
        if which == .deadline, set {
          Button("Remove deadline", role: .destructive) {
            session.when(card.id, .deadline(nil))
            dismiss()
          }
          .padding(.top, 12)
        }
      }
      .padding(.horizontal, 16)
      .background(Tone.card)
      .navigationTitle(which == .start ? "When" : "Deadline")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        Button("Done") {
          // Opened and left as it is: the day shown is what's meant.
          if !set { setDay() }
          dismiss()
        }
        .fontWeight(.semibold)
      }
    }
    .presentationDetents([.height(520), .large])
    .presentationBackground(Tone.card)
    .onChange(of: day) { setDay() }
    .onChange(of: timed) { setTime() }
    .onChange(of: time) { if timed { setTime() } }
  }

  private func setDay() {
    let iso = Words.iso(day)
    session.when(card.id, which == .start ? .start(iso) : .deadline(iso))
  }

  private func setTime() {
    session.when(
      card.id, .time(timed ? Words.clock(time) : nil, ofDeadline: which == .deadline))
  }
}
