import EnsydoKit
import SwiftUI

extension View {
  /// The round plus at the bottom of a page: a task added with it lands on that page.
  /// `added` hears of each, by its id.
  func addButton(from: AddedFrom, added: @escaping (String) -> Void) -> some View {
    modifier(AddButton(from: from, added: added))
  }
}

private struct AddButton: ViewModifier {
  let from: AddedFrom
  let added: (String) -> Void
  @State private var adding = false

  func body(content: Content) -> some View {
    content
      .safeAreaInset(edge: .bottom, alignment: .trailing) {
        Button {
          adding = true
        } label: {
          Glyph(.add, 28)
            .foregroundStyle(Tone.primaryForeground)
            .frame(width: 60, height: 60)
            .background(Tone.primary, in: .circle)
            .shadow(color: .black.opacity(0.22), radius: 10, y: 5)
        }
        .buttonStyle(Press())
        .accessibilityLabel("Add task")
        .accessibilityIdentifier("add")
        .padding(.trailing, 20)
        .padding(.bottom, 12)
      }
      .sensoryFeedback(.impact(weight: .light), trigger: adding) { _, now in now }
      .sheet(isPresented: $adding) { AddSheet(from: from, onAdd: added) }
      .onAppear { if Launch.add != nil, from == .today { adding = true } }
  }

  private struct Press: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
      configuration.label.scaleEffect(configuration.isPressed ? 0.93 : 1)
        .animation(.snappy(duration: 0.15), value: configuration.isPressed)
    }
  }
}

/// Quick add: type a task, dates and tags in it are read as you go. Stays open for the next one.
/// Shaped like the card the task gets.
struct AddSheet: View {
  let from: AddedFrom
  let onAdd: (String) -> Void
  @Environment(Session.self) private var session
  @Environment(\.dismiss) private var dismiss
  @State private var text = Launch.add ?? ""
  /// What was read, and out of what.
  @State private var read: (text: String, what: QuickAdd)?
  @State private var added = 0
  @State private var failed = false
  @State private var height: CGFloat = 170
  @FocusState private var typing: Bool

  private var blank: Bool { text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      HStack(alignment: .firstTextBaseline, spacing: 10) {
        TaskBox(done: false, priority: read?.what.priority ?? 0)
          .alignmentGuide(.firstTextBaseline) { $0[VerticalAlignment.center] + 6 }
          .accessibilityHidden(true)
        TextField("New task", text: $text, prompt: .quiet("New task"), axis: .vertical)
          .type(Typography.cardTitle)
          .focused($typing)
          .submitLabel(.done)
          .lineLimit(4)
          // Before the marks, or their text goes by this name too.
          .accessibilityIdentifier("new task")
          .background(alignment: .topLeading) { marks }
          .onChange(of: text) {
            // A title is one line: Return adds it.
            guard text.contains(where: \.isNewline) else { return }
            text = text.split(whereSeparator: \.isNewline).joined(separator: " ")
            add()
          }
      }
      .padding(.horizontal, 12)
      .frame(minHeight: 48)
      Group {
        if failed {
          Text("That wasn’t added. Try again.").type(Typography.body)
            .foregroundStyle(Tone.destructive)
        } else if let read, !blank, says(read.what) {
          chips(read.what)
        } else {
          Text("Try “tomorrow 9:00 #tag !high”").type(Typography.body)
            .foregroundStyle(Tone.mutedForeground)
        }
      }
      .frame(minHeight: 32)
      .padding(.horizontal, 12)
      .padding(.top, 4)
      .padding(.bottom, 10)
      CardBand(ready: !blank, label: "Add", id: "add it", done: add) {
        if let place { PlaceLabel(name: place.name, icon: place.icon) }
      } tools: {
      }
    }
    .padding(.top, 20)
    .fixedSize(horizontal: false, vertical: true)
    .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 }
    .frame(maxHeight: .infinity, alignment: .top)
    .presentationDetents([.height(height)])
    .presentationDragIndicator(.visible)
    .presentationBackground(Tone.card)
    .sensoryFeedback(.success, trigger: added)
    .onAppear { typing = true }
    .onChange(of: text) { if !blank { failed = false } }
    .task(id: text) {
      let typed = text
      let next = blank ? nil : await session.preview(typed)
      if !Task.isCancelled { withAnimation(.snappy) { read = next.map { (typed, $0) } } }
    }
  }

  /// The list it lands in: one named in the text, the page's, else the Inbox.
  private var place: Browse.Place? {
    let browse = session.browse.shown.model
    if let named = read?.what.listId, !blank { return browse?.place(named) }
    if case .list(let id) = from { return browse?.place(id) }
    return browse?.inbox
  }

  /// The words read as a date, marked behind the field: the same text, only its marks seen.
  private var marks: some View {
    var shown = AttributedString(text)
    if let read, read.text == text {
      for span in read.what.spans {
        let units = text.utf16
        guard span.start < span.end, span.end <= units.count,
          let range = Range(
            NSRange(location: span.start, length: span.end - span.start), in: shown)
        else { continue }
        shown[range].backgroundColor = Tone.info.opacity(0.14)
      }
    }
    return Text(shown).type(Typography.cardTitle).foregroundStyle(.clear)
      .accessibilityHidden(true)
      .allowsHitTesting(false)
  }

  private func says(_ read: QuickAdd) -> Bool {
    read.start != nil || read.deadline != nil || read.priority > 0 || !read.tags.isEmpty
  }

  private func chips(_ read: QuickAdd) -> some View {
    Flow(spacing: 6) {
      if let start = read.start {
        let now = Calendar.current.isDateInToday(Words.date(start.date))
        CardChip.date(
          read.evening ? .moon : .calendar, Words.due(start, evening: read.evening),
          tone: now ? .now : nil)
      }
      if let deadline = read.deadline { CardChip.date(.deadline, Words.due(deadline), tone: nil) }
      if read.priority > 0 { CardChip.priority(read.priority) }
      if !read.tags.isEmpty {
        CardChip(
          icon: .tag, text: read.tags.joined(separator: ", "), iconColor: Tone.mutedForeground)
      }
    }
  }

  private func add() {
    guard !blank else { return dismiss() }
    let title = text.trimmingCharacters(in: .whitespacesAndNewlines)
    text = ""
    typing = true
    Task {
      if let id = await session.add(title, from: from) {
        onAdd(id)
        added += 1
        return
      }
      // Said here, over the page; what was typed comes back, in front of anything new.
      session.problem = nil
      text = blank ? title : "\(title) \(text)"
      await Task.yield()
      failed = true
    }
  }
}
