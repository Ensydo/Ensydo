import EnsydoKit
import SwiftUI

/// A task's box: Ensydo's rounded square, its ring in the priority's colour, a tick that draws
/// itself when it's done.
struct TaskBox: View {
  let done: Bool
  let priority: Int
  @ScaledMetric(relativeTo: .body) private var side = 19.0

  var body: some View {
    let shape = RoundedRectangle(cornerRadius: side * 0.32, style: .continuous)
    ZStack {
      shape.strokeBorder(Tone.priority(priority) ?? Tone.foreground.opacity(0.3), lineWidth: 1.5)
        .opacity(done ? 0 : 1)
      shape.fill(Tone.mutedForeground.opacity(0.55)).opacity(done ? 1 : 0)
      Tick().trim(from: 0, to: done ? 1 : 0)
        .stroke(Tone.background, style: .init(lineWidth: 1.75, lineCap: .round, lineJoin: .round))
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

/// A task in a list: its box, its title and, beside or under it, what matters about it.
struct TaskRowView: View {
  @Environment(Session.self) private var session
  @Environment(OpenCard.self) private var card
  @Environment(Picking.self) private var picking: Picking?
  @Environment(\.accessibilityReduceMotion) private var still
  @Environment(\.density) private var density
  let task: TaskRow
  /// Pages that mix lists name each task's.
  var showList = false
  var depth = 0
  /// Its notes' first lines, where a list shows them.
  var description: String?
  /// Its most lines.
  var described = 2
  /// Its title's most lines, 0 for all.
  var lines = 2
  /// Its subtasks are folded; nil: nothing to fold.
  var fold: Bool?
  /// Held, it shows its menu; not on a card, which has the menu itself.
  var menu = true
  var onFold: () -> Void = {}
  /// Ticked here, until the core's screen says so.
  @State private var ticked = false
  /// The box's place: as high as the title's first line with the air around it.
  @ScaledMetric(relativeTo: .body) private var place = 30.0

  private var done: Bool { task.done || ticked }
  private var selecting: Bool { picking?.on == true }
  private var selected: Bool { selecting && picking?.ids.contains(task.id) == true }

  var body: some View {
    HStack(alignment: .top, spacing: 0) {
      if selecting {
        SelectionMark(on: selected).frame(width: place, height: place, alignment: .leading)
          .transition(.opacity)
      } else if task.isNote {
        // A note has nothing to tick.
        Glyph(.notes, 18).foregroundStyle(Tone.mutedForeground)
          .frame(width: place, height: place, alignment: .leading)
      } else {
        Button(action: toggle) {
          TaskBox(done: done, priority: task.priority)
            .guideMark(.check, task: task.id)
            .scaleEffect(ticked && !still ? 1.12 : 1)
            .frame(width: place, height: place, alignment: .leading)
            // A finger's worth around the box, without moving the title.
            .padding(.vertical, 7).padding(.leading, 16)
            .contentShape(.rect)
            .padding(.vertical, -7).padding(.leading, -16)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(done ? "Reopen \(task.name)" : "Complete \(task.name)")
        .accessibilityValue(task.priority > 0 ? "\(Words.priority(task.priority)) priority" : "")
        .accessibilityIdentifier("check \(task.title)")
      }

      VStack(alignment: .leading, spacing: 0) {
        TitleAndDetails(gap: 8, spare: 40) {
          Text(task.title.isEmpty ? String(localized: "Untitled") : task.name)
            .type(Typography.rowTitle)
            .italic(task.title.isEmpty)
            .foregroundStyle(done || task.title.isEmpty ? Tone.mutedForeground : Tone.foreground)
            .strikethrough(task.cancelled)
            .lineLimit(lines == 0 ? nil : lines)
          TaskDetails(task: task, showList: showList, described: description != nil,
            onFold: fold == nil ? nil : onFold)
        }
        if let description, !description.isEmpty {
          Text(description).type(Typography.meta).foregroundStyle(Tone.mutedForeground).lineLimit(described)
        }
      }
      .padding(.vertical, 4)
      .frame(maxWidth: .infinity, alignment: .leading)
      .guideMark(.row, task: task.id, used: selecting)
      .contentShape(.rect)
      .onTapGesture { card.open(task) }
      .accessibilityElement(children: .combine)
      .accessibilityAddTraits(selected ? [.isButton, .isSelected] : .isButton)
      .accessibilityAction { if selecting { picking?.toggle(task.id) } else { card.open(task) } }
      .accessibilityIdentifier("open \(task.title)")

      if let fold {
        FoldArrow(title: task.name, progress: task.progress, folded: fold, action: onFold)
          .frame(width: place, height: place)
          .padding(.trailing, -8)
          .accessibilityHidden(selecting)
      }
    }
    .padding(.leading, 16 + CGFloat(depth) * 24)
    .padding(.trailing, 16)
    .padding(.vertical, density.air)
    .background {
      if selected {
        RoundedRectangle(cornerRadius: Corner.control, style: .continuous).fill(Tone.selection)
          .padding(.horizontal, 8)
      }
    }
    // The whole row selects it, its box too.
    .overlay {
      if selecting {
        Color.clear.contentShape(.rect).onTapGesture { picking?.toggle(task.id) }
          .accessibilityHidden(true)
      }
    }
    .sensoryFeedback(.success, trigger: ticked) { _, now in now }
    // Any change of it: a repeating task isn't done, it moves on to its next date.
    .onChange(of: task) { ticked = false }
    // Undone, it may come back as the same row, and just as it was before the tick.
    .onChange(of: session.undos) { ticked = false }
    .onAppear { ticked = false }
    .onChange(of: session.problem) { if session.problem != nil { ticked = false } }
    .modifier(TaskSwipes(task: task, done: done, toggle: toggle))
    .modifier(Holding(task: selecting ? nil : task, own: menu))
    .pageRow()
  }

  private func toggle() {
    if task.done { return session.reopen([task.id]) }
    if ticked { return }
    withAnimation(still ? nil : .spring(duration: 0.3, bounce: 0.45)) { ticked = true }
    // Written at once; the tick is seen before the row leaves.
    session.complete([task.id], showing: still ? .zero : .milliseconds(420))
  }
}

/// Held, a task shows its menu; nil: while tasks are being selected it has none.
struct PlainMenu: View {
  var body: some View {
    let _ = RedrawLog.drawn("a row's menu")
    Button("Section", systemImage: "flag.slash") {}
  }
}

struct Holding: ViewModifier {
  let task: TaskRow?
  /// Not where something around it has the menu: an empty one here would take the hold, and
  /// nothing would open.
  var own = true

  func body(content: Content) -> some View {
    let _ = RedrawLog.drawn("a row")
    if own, UserDefaults.standard.bool(forKey: "plainmenus") {
      content.contextMenu { PlainMenu() }
    } else if own {
      content.contextMenu { if let task { TaskMenu(task: task) } }
    } else {
      content
    }
  }
}

/// Shows a task's subtasks or puts them away: at the end of its row, pointing down while they show.
private struct FoldArrow: View {
  let title: String
  let progress: TaskRow.Progress?
  let folded: Bool
  let action: () -> Void
  @Environment(\.accessibilityReduceMotion) private var still

  var body: some View {
    Button(action: action) {
      Glyph(.chevronRight, 16).foregroundStyle(Tone.rowDetails)
        .rotationEffect(.degrees(folded ? 0 : 90))
        .animation(still ? nil : .easeOut(duration: 0.18), value: folded)
        .frame(width: 44, height: 44)
        .contentShape(.rect)
    }
    .buttonStyle(.plain)
    .accessibilityLabel("Subtasks of \(title)")
    .accessibilityValue(state)
    .accessibilityIdentifier("fold \(title)")
  }

  private var state: String {
    let shown = folded ? String(localized: "Collapsed") : String(localized: "Expanded")
    guard let progress, progress.total > 0 else { return shown }
    return String(localized: "\(progress.done) of \(progress.total) done") + ", " + shown
  }
}

/// Whether a row is selected, in its box's place while tasks are being selected.
private struct SelectionMark: View {
  let on: Bool
  @ScaledMetric(relativeTo: .body) private var side = 22.0

  var body: some View {
    ZStack {
      Circle().strokeBorder(Tone.foreground.opacity(0.3), lineWidth: 1.5).opacity(on ? 0 : 1)
      Circle().fill(Tone.state).opacity(on ? 1 : 0)
      Glyph(.check, 13).foregroundStyle(Tone.stateForeground).opacity(on ? 1 : 0)
    }
    .frame(width: side, height: side)
    .accessibilityHidden(true)
  }
}

/// A title and what's said about it: right after a title of one line where there's room (at most
/// three things, `spare` left over), else on a line of its own under it.
private struct TitleAndDetails: Layout {
  let gap: CGFloat
  let spare: CGFloat

  nonisolated private func places(_ width: CGFloat?, _ subviews: Subviews) -> (title: CGRect, details: CGRect) {
    let whole = subviews[0].sizeThatFits(.unspecified)
    let width = width ?? .infinity
    let title = subviews[0].sizeThatFits(.init(width: min(width, whole.width), height: nil))
    guard subviews.count > 1 else { return (CGRect(origin: .zero, size: title), .zero) }
    let details = subviews[1].sizeThatFits(.unspecified)
    if details.width == 0 { return (CGRect(origin: .zero, size: title), .zero) }
    if subviews[1][Parts.self] <= 3, whole.width + gap + details.width + spare <= width {
      let y = (whole.height - details.height) / 2
      return (
        CGRect(origin: .zero, size: whole),
        CGRect(x: whole.width + gap, y: max(0, y), width: details.width, height: details.height)
      )
    }
    return (
      CGRect(origin: .zero, size: title),
      CGRect(x: 0, y: title.height, width: min(width, details.width), height: details.height)
    )
  }

  nonisolated func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ())
    -> CGSize
  {
    let at = places(proposal.width, subviews)
    return at.title.union(at.details).size
  }

  nonisolated func placeSubviews(
    in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()
  ) {
    let at = places(bounds.width == 0 ? proposal.width : proposal.width ?? bounds.width, subviews)
    for (view, r) in zip(subviews, [at.title, at.details]) {
      view.place(
        at: CGPoint(x: bounds.minX + r.minX, y: bounds.minY + r.minY), proposal: .init(r.size))
    }
  }
}

/// How many things a row's details say.
nonisolated private struct Parts: LayoutValueKey { static let defaultValue = 0 }

/// When, how far, where and what about: a task's facts, quiet and in one line.
struct TaskDetails: View {
  let task: TaskRow
  let showList: Bool
  /// Its notes are shown, so no icon says that there are some.
  var described = false
  /// A tap on the count shows or folds the subtasks, as the arrow at the row's end does.
  var onFold: (() -> Void)?
  @ScaledMetric(relativeTo: .footnote) private var line = 22.0

  private var tone: Color {
    switch task.when?.tone {
    case .late: Tone.destructive
    case .today: Tone.info
    default: Tone.rowDetails
    }
  }

  private var when: RowDate? {
    task.when.flatMap {
      !Words.when($0).isEmpty || $0.repeat || $0.bell || $0.deadline || $0.calendar ? $0 : nil
    }
  }
  private var progress: TaskRow.Progress? { task.progress.flatMap { $0.total > 0 ? $0 : nil } }
  private var place: String? {
    guard showList else { return nil }
    let area: String? =
      switch task.area?.kind {
      case "named": task.area?.name
      case "sharedWithYou": String(localized: "Shared with you")
      case nil: nil
      default: String(localized: "Personal")
      }
    let list = task.area?.listName ?? task.listName
    let words = [area, list].compactMap { $0 }.filter { !$0.isEmpty }
    return words.isEmpty ? nil : words.joined(separator: " › ")
  }
  private var section: String? { task.sectionName.flatMap { $0.isEmpty ? nil : $0 } }
  private var notes: Bool { task.hasNotes && !described && !task.isNote }

  private var count: Int {
    [
      when != nil, place != nil, section != nil, !task.tags.isEmpty, task.comments > 0,
      task.attachments > 0, notes, progress != nil, task.who != nil,
    ].filter { $0 }.count
  }

  var body: some View {
    let count = count
    Line(spacing: 10) {
      if let when { whenView(when) }
      if let p = progress {
        HStack(spacing: 2) {
          ProgressRing(progress: p)
          Text(verbatim: "\(p.done)/\(p.total)")
        }
        .contentShape(.rect.inset(by: -8))
        .gesture(TapGesture().onEnded { onFold?() }, isEnabled: onFold != nil)
      }
      if let place {
        AtMost(width: 128) {
          HStack(spacing: 4) {
            if let mark = task.listMark {
              ListIconView(icon: mark.icon, color: Tone.list(mark.color, inbox: mark.inbox), size: 12)
            }
            Text(place)
          }
        }
        .layoutPriority(-1)
      }
      if let section {
        AtMost(width: 128) {
          HStack(spacing: 4) {
            Glyph(.section, 12).opacity(0.7)
            Text(section)
          }
        }
        .layoutPriority(-1)
      }
      if let tag = task.tags.first {
        HStack(spacing: 4) {
          Circle().fill(task.tagColor.map { Tints.color($0) } ?? Tone.rowDetails)
            .frame(width: 6, height: 6)
          AtMost(width: 128) { Text(tag) }
          if task.tags.count > 1 { Text(verbatim: "+\(task.tags.count - 1)").fixedSize() }
        }
        .layoutPriority(-1)
      }
      if let who = task.who {
        Face(avatar: who.avatar, size: 18).accessibilityElement().accessibilityLabel(Words.assigned(who))
      }
      if task.comments > 0 {
        Group {
          if task.unread > 0 {
            Glyph(.commentUnread, 12).foregroundStyle(Tone.info)
          } else {
            Glyph(.comment, 12).opacity(0.7)
          }
        }
        .accessibilityElement().accessibilityLabel("Comments")
      }
      if task.attachments > 0 {
        Glyph(.file, 12).opacity(0.7).accessibilityElement().accessibilityLabel("Files")
      }
      if notes {
        Glyph(.notes, 12).opacity(0.7).accessibilityElement().accessibilityLabel("Notes")
      }
    }
    .type(Typography.rowMeta)
    .monospacedDigit()
    .foregroundStyle(Tone.rowDetails)
    .lineLimit(1)
    .frame(height: count > 0 ? line : 0)
    .layoutValue(key: Parts.self, value: count)
  }

  private func whenView(_ when: RowDate) -> some View {
    HStack(spacing: 4) {
      if when.repeat {
        Glyph(.repeats, 12).opacity(0.7)
      } else if when.calendar {
        Glyph(.calendar, 12).opacity(0.7)
      }
      if when.bell { Glyph(.bell, 12).opacity(0.7) }
      if when.deadline { Glyph(.deadline, 12).opacity(0.7) }
      let words = Words.when(when)
      if !words.isEmpty {
        Text(words)
          .accessibilityLabel(
            when.tone == .late ? String(localized: "Overdue, \(words)") : words)
      }
    }
    .foregroundStyle(tone)
    .fontWeight(when.tone == .plain ? .regular : .medium)
  }
}
