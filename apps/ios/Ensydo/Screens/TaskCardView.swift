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
  @Environment(\.dismiss) private var dismiss
  @Environment(\.scenePhase) private var scene
  @State private var title = ""
  @State private var notes = ""
  @State private var newLine = ""
  @State private var dating: Dating?
  @FocusState private var focus: Field?

  private enum Field: Hashable { case title, notes, newLine }

  init(id: String, hub: ScreenHub) {
    _model = State(initialValue: ScreenModel(.task(id), hub))
  }

  var body: some View {
    NavigationStack {
      ScrollView {
        if let card = model.shown.model { content(card) }
      }
      .scrollDismissesKeyboard(.interactively)
      .background(Tone.card)
      .navigationTitle(model.shown.model?.row.listName ?? "")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar { if let card = model.shown.model { bar(card) } }
    }
    .presentationDetents([.medium, .large])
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
    case .newLine, nil: break
    }
  }

  private func content(_ card: TaskCard) -> some View {
    VStack(alignment: .leading, spacing: 20) {
      HStack(alignment: .firstTextBaseline, spacing: 14) {
        if !card.row.isNote {
          Button {
            card.row.done ? session.reopen([card.id]) : session.complete([card.id])
          } label: {
            TaskBox(done: card.row.done, priority: card.row.priority)
              .alignmentGuide(.firstTextBaseline) { $0[VerticalAlignment.center] + 8 }
              .padding(12).contentShape(.rect).padding(-12)
          }
          .buttonStyle(.plain)
          .sensoryFeedback(.success, trigger: card.row.done) { _, now in now }
          .accessibilityLabel(card.row.done ? "Reopen" : "Complete")
          .accessibilityIdentifier("card check")
        }
        TextField("Title", text: $title, axis: .vertical)
          .font(.title2.weight(.semibold))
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
      chips(card)
      if card.checklistMode { checklist(card) }
      notes(card)
      if !card.subtasks.isEmpty {
        VStack(alignment: .leading, spacing: 4) {
          Heading(title: String(localized: "Subtasks"))
          ForEach(card.subtasks) { TaskRowView(task: $0) }
        }
      }
      if !card.comments.isEmpty { comments(card.comments) }
    }
    .padding(.horizontal, 20)
    .padding(.top, 12)
    .padding(.bottom, 40)
    .frame(maxWidth: .infinity, alignment: .leading)
    .animation(.snappy, value: card)
  }

  // MARK: Dates, priority, tags

  private func chips(_ card: TaskCard) -> some View {
    Flow(spacing: 8) {
      if !card.row.isNote {
        Menu {
          ForEach(card.picker.quick) { day in
            Button {
              session.when(card.id, .quick(day.date, evening: day.kind == "evening"))
            } label: {
              Label(Words.quick(day.kind), systemImage: day.on ? "checkmark" : Words.symbol(day.kind))
            }
          }
          Button("Pick a date…", systemImage: "calendar") { dating = .start }
          Button("Someday", systemImage: "sofa") { session.when(card.id, .someday) }
          if card.when.chip != nil {
            Button("Clear dates", systemImage: "xmark", role: .destructive) {
              session.when(card.id, .clear)
            }
          }
        } label: {
          CardChip(
            icon: card.when.chip?.someday == true ? "sofa" : "calendar",
            text: card.when.chip.flatMap(Words.start) ?? String(localized: "When"),
            color: card.when.tone == .late
              ? Tone.destructive : card.when.tone == .now ? Tone.info : Tone.foreground,
            set: card.when.chip.flatMap(Words.start) != nil)
        }
        .accessibilityIdentifier("when")
        Button {
          dating = .deadline
        } label: {
          CardChip(
            icon: "hourglass", text: card.when.chip.flatMap(Words.deadline) ?? String(localized: "Deadline"),
            color: Tone.foreground, set: card.when.chip?.deadline != nil)
        }
        Menu {
          ForEach([3, 2, 1, 0], id: \.self) { level in
            Button {
              session.prioritise([card.id], level)
            } label: {
              Label(
                Words.priority(level),
                systemImage: level == card.row.priority ? "checkmark" : level == 0 ? "flag.slash" : "flag")
            }
          }
        } label: {
          CardChip(
            icon: card.row.priority > 0 ? "flag.fill" : "flag",
            text: card.row.priority > 0 ? Words.priority(card.row.priority) : String(localized: "Priority"),
            color: Tone.priority(card.row.priority) ?? Tone.foreground, set: card.row.priority > 0)
        }
      }
      ForEach(card.row.tags, id: \.self) {
        CardChip(icon: "number", text: $0, color: Tone.foreground, set: true)
      }
    }
    .buttonStyle(.plain)
  }

  // MARK: Notes and checklist

  @ViewBuilder private func notes(_ card: TaskCard) -> some View {
    if focus != .notes, !notes.isEmpty {
      // Read as text; a tap edits its Markdown. Links stay links.
      Text(Self.marked(notes))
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
    TextField("Notes", text: $notes, axis: .vertical)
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
        Image(systemName: "plus").foregroundStyle(Tone.mutedForeground).frame(width: 21)
        TextField("Add item", text: $newLine)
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

  private func comments(_ comments: [TaskCard.Comment]) -> some View {
    VStack(alignment: .leading, spacing: 12) {
      Heading(title: String(localized: "Comments"))
      ForEach(comments) { comment in
        VStack(alignment: .leading, spacing: 3) {
          Text(comment.own ? String(localized: "You") : comment.name)
            .font(.footnote.weight(.semibold)).foregroundStyle(Tone.mutedForeground)
          Text(Self.marked(comment.body))
        }
        .accessibilityElement(children: .combine)
      }
    }
  }

  // MARK: The bar

  @ToolbarContentBuilder private func bar(_ card: TaskCard) -> some ToolbarContent {
    ToolbarItem(placement: .topBarLeading) {
      Menu("More", systemImage: "ellipsis") {
        Button(card.row.pinned ? "Unpin" : "Pin", systemImage: card.row.pinned ? "pin.slash" : "pin") {
          session.pin([card.id])
        }
        if card.checklistAllowed {
          Button(card.checklistMode ? "Back to notes" : "Make a checklist", systemImage: "checklist") {
            save(focus)
            session.checklist(card.id, .mode(!card.checklistMode))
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
    ToolbarItem(placement: .topBarTrailing) {
      Button("Done") { dismiss() }.fontWeight(.semibold).accessibilityIdentifier("close card")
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

private struct CardChip: View {
  let icon: String
  let text: String
  let color: Color
  /// The task has it; else it's offered, quietly.
  let set: Bool

  var body: some View {
    HStack(spacing: 6) {
      Image(systemName: icon).imageScale(.small)
      Text(text).lineLimit(1)
    }
    .font(.subheadline.weight(.medium))
    .foregroundStyle(set ? color : Tone.mutedForeground)
    .padding(.horizontal, 12)
    .padding(.vertical, 8)
    .background(Tone.muted, in: .capsule)
    .contentShape(.capsule)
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

/// Chips side by side, on as many lines as they need.
private struct Flow: Layout {
  let spacing: CGFloat

  nonisolated func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ())
    -> CGSize
  {
    let places = place(subviews, width: proposal.width ?? .infinity)
    return CGSize(
      width: proposal.width ?? places.map(\.maxX).max() ?? 0, height: places.map(\.maxY).max() ?? 0)
  }

  nonisolated func placeSubviews(
    in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()
  ) {
    for (view, at) in zip(subviews, place(subviews, width: bounds.width)) {
      view.place(
        at: CGPoint(x: bounds.minX + at.minX, y: bounds.minY + at.minY), proposal: .init(at.size))
    }
  }

  nonisolated private func place(_ subviews: Subviews, width: CGFloat) -> [CGRect] {
    var (x, y, line) = (CGFloat(0), CGFloat(0), CGFloat(0))
    return subviews.map { view in
      var size = view.sizeThatFits(.unspecified)
      size.width = min(size.width, width)
      if x > 0, x + size.width > width {
        x = 0
        y += line + spacing
        line = 0
      }
      defer {
        x += size.width + spacing
        line = max(line, size.height)
      }
      return CGRect(origin: CGPoint(x: x, y: y), size: size)
    }
  }
}
