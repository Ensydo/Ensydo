import EnsydoKit
import SwiftUI

/// A task's box: Ensydo's rounded square, its ring in the priority's colour, a tick that draws
/// itself when it's done.
struct TaskBox: View {
  let done: Bool
  let priority: Int
  @ScaledMetric(relativeTo: .body) private var side = 21.0

  var body: some View {
    let shape = RoundedRectangle(cornerRadius: side * 0.32, style: .continuous)
    ZStack {
      shape.strokeBorder(Tone.priority(priority) ?? Tone.foreground.opacity(0.3), lineWidth: 1.6)
        .opacity(done ? 0 : 1)
      shape.fill(Tone.mutedForeground.opacity(0.55)).opacity(done ? 1 : 0)
      Tick().trim(from: 0, to: done ? 1 : 0)
        .stroke(Tone.background, style: .init(lineWidth: 1.9, lineCap: .round, lineJoin: .round))
        .frame(width: side * 0.74, height: side * 0.74)
    }
    .frame(width: side, height: side)
  }

  private struct Tick: Shape {
    nonisolated func path(in r: CGRect) -> Path {
      Path { p in
        p.move(to: CGPoint(x: r.minX + r.width * 4 / 24, y: r.minY + r.height * 12 / 24))
        p.addLine(to: CGPoint(x: r.minX + r.width * 9 / 24, y: r.minY + r.height * 17 / 24))
        p.addLine(to: CGPoint(x: r.minX + r.width * 20 / 24, y: r.minY + r.height * 6 / 24))
      }
    }
  }
}

/// A task in a list: its box, its title and one line of what matters about it.
struct TaskRowView: View {
  @Environment(Session.self) private var session
  @Environment(OpenCard.self) private var card
  @Environment(\.accessibilityReduceMotion) private var still
  let task: TaskRow
  /// Pages that mix lists name each task's.
  var showList = false
  var depth = 0
  /// Ticked here, until the core's screen says so.
  @State private var ticked = false

  private var done: Bool { task.done || ticked }

  var body: some View {
    HStack(alignment: .firstTextBaseline, spacing: 12) {
      Button(action: toggle) {
        TaskBox(done: done, priority: task.priority)
          .scaleEffect(ticked && !still ? 1.12 : 1)
          .alignmentGuide(.firstTextBaseline) { $0[VerticalAlignment.center] + 6 }
          // A finger's worth around the box, without moving the title.
          .padding(12)
          .contentShape(.rect)
          .padding(-12)
      }
      .buttonStyle(.plain)
      .accessibilityLabel(done ? "Reopen \(task.title)" : "Complete \(task.title)")
      .accessibilityValue(task.priority > 0 ? "\(Words.priority(task.priority)) priority" : "")
      .accessibilityIdentifier("check \(task.title)")

      VStack(alignment: .leading, spacing: 3) {
        Text(task.title.isEmpty ? String(localized: "Untitled") : task.title)
          .font(.body)
          .italic(task.title.isEmpty)
          .foregroundStyle(done || task.title.isEmpty ? Tone.mutedForeground : Tone.foreground)
          .strikethrough(task.cancelled)
          .lineLimit(2)
        TaskDetails(task: task, showList: showList)
      }
      .frame(maxWidth: .infinity, alignment: .leading)
      .contentShape(.rect)
      .onTapGesture { card.open(task) }
      .accessibilityElement(children: .combine)
      .accessibilityAddTraits(.isButton)
      .accessibilityIdentifier("open \(task.title)")
    }
    .padding(.leading, CGFloat(depth) * 26)
    .padding(.vertical, 5)
    .sensoryFeedback(.success, trigger: ticked) { _, now in now }
    // Any change of it: a repeating task isn't done, it moves on to its next date.
    .onChange(of: task) { ticked = false }
    .onChange(of: session.problem) { if session.problem != nil { ticked = false } }
    .swipeActions(edge: .trailing) {
      Button("Delete", systemImage: "trash", role: .destructive) { session.trash([task.id]) }
    }
    .swipeActions(edge: .leading, allowsFullSwipe: true) {
      Button(done ? "Reopen" : "Complete", systemImage: done ? "arrow.uturn.left" : "checkmark", action: toggle)
        .tint(Tone.success)
    }
  }

  private func toggle() {
    if task.done { return session.reopen([task.id]) }
    if ticked { return }
    withAnimation(still ? nil : .spring(duration: 0.3, bounce: 0.45)) { ticked = true }
    // Written at once; the tick is seen before the row leaves.
    session.complete([task.id], showing: still ? .zero : .milliseconds(420))
  }
}

/// When, how far, where and what about: one quiet line under a title.
struct TaskDetails: View {
  let task: TaskRow
  let showList: Bool

  private var tone: Color {
    switch task.when?.tone {
    case .late: Tone.destructive
    case .today: Tone.info
    default: Tone.rowDetails
    }
  }

  private var any: Bool {
    task.when.map { !Words.when($0).isEmpty || $0.repeat || $0.bell } == true || task.progress != nil
      || showList || !task.tags.isEmpty || task.comments > 0 || task.attachments > 0 || task.hasNotes
  }

  var body: some View {
    if any {
      HStack(spacing: 10) {
        if let when = task.when {
          HStack(spacing: 4) {
            if when.repeat { Image(systemName: "repeat") }
            if when.bell { Image(systemName: "bell") }
            if when.deadline { Image(systemName: "hourglass") }
            Text(Words.when(when))
              .accessibilityLabel(
                when.tone == .late ? String(localized: "Overdue, \(Words.when(when))") : Words.when(when))
          }
          .foregroundStyle(tone)
          .fontWeight(when.tone == .plain ? .regular : .medium)
        }
        if let p = task.progress, p.total > 0 {
          Label("\(p.done)/\(p.total)", systemImage: "checklist").labelStyle(Tight())
        }
        if showList, !task.listName.isEmpty { Text(task.listName) }
        if let tag = task.tags.first {
          HStack(spacing: 5) {
            Circle().fill(task.tagColor.map { Tints.color($0) } ?? Tone.rowDetails)
              .frame(width: 6, height: 6)
            Text(tag)
            if task.tags.count > 1 { Text("+\(task.tags.count - 1)") }
          }
        }
        if task.comments > 0 { Image(systemName: "bubble").accessibilityLabel("Comments") }
        if task.attachments > 0 { Image(systemName: "paperclip").accessibilityLabel("Files") }
        if task.hasNotes { Image(systemName: "text.alignleft").accessibilityLabel("Notes") }
      }
      .font(.footnote.monospacedDigit())
      .imageScale(.small)
      .foregroundStyle(Tone.rowDetails)
      .lineLimit(1)
    }
  }

  private struct Tight: LabelStyle {
    func makeBody(configuration: Configuration) -> some View {
      HStack(spacing: 3) {
        configuration.icon
        configuration.title
      }
    }
  }
}

/// A heading between rows: solid and scrolling along, not a sticky bar.
struct Heading: View {
  let title: String
  var icon: ListIcon?
  var color: Color = Tone.mutedForeground

  var body: some View {
    HStack(spacing: 8) {
      if let icon { ListIconView(icon: icon, color: color, size: 17) }
      Text(title).font(.subheadline.weight(.semibold))
        .foregroundStyle(icon == nil ? color : Tone.foreground)
    }
    .padding(.top, 18)
    .padding(.bottom, 2)
    .accessibilityAddTraits(.isHeader)
  }
}

extension View {
  /// A row on Ensydo's page: no lines between rows, the page's own colour behind.
  func pageRow() -> some View {
    listRowSeparator(.hidden)
      .listRowBackground(Color.clear)
      .listRowInsets(.init(top: 2, leading: 20, bottom: 2, trailing: 20))
  }

  /// A page of rows.
  func page() -> some View {
    listStyle(.plain)
      .scrollContentBackground(.hidden)
      .background(Tone.background)
      .environment(\.defaultMinListRowHeight, 10)
  }
}
