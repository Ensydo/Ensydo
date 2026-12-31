import EnsydoKit
import SwiftUI

/// A list's routines above its tasks, each a row like a task's (Android's ListRoutines).
struct ListRoutines: View {
  let list: ListScreen
  @Environment(OpenRoutine.self) private var open

  // @feature:habits.in-list
  var body: some View {
    if !list.routines.isEmpty {
      Heading(String(localized: "Routines"))
      ForEach(list.routines) { ListRoutineRow(routine: $0, today: list.today) }
        // An area's come from its lists, and the Inbox has none of its own.
        .takesPlus(list.routines.map(\.id), off: list.area == true || list.inbox || list.archived) {
          open.add(at: $0)
        }
      // The first tasks may have no heading: room, so they don't read as routines.
      if list.parts.first?.head == nil {
        Color.clear.frame(height: 12).pageRow().accessibilityHidden(true)
      }
    }
  }
}

/// Today's check, the name and how far it is; a tap opens its details.
struct ListRoutineRow: View {
  let routine: RoutineRow
  let today: String
  @Environment(Session.self) private var session
  @Environment(OpenRoutine.self) private var open

  private var name: String { Words.name(routine.name) }
  private var done: Bool { routine.done && routine.kind != .avoid }
  private var far: String? { routine.progress.map { Words.progress($0) } }

  var body: some View {
    HStack(spacing: 0) {
      if routine.takesPart {
        check
      } else {
        ListIconView(
          icon: .init(stored: routine.icon), color: RoutineInk(routine.color).icon, size: 16
        )
        .frame(width: 30, alignment: .leading)
      }
      Button { open.open(routine.id) } label: {
        HStack(spacing: 8) {
          Text(name).type(Typography.rowTitle).foregroundStyle(Tone.foreground).lineLimit(1)
          if routine.takesPart, let far {
            Text(far).type(Typography.xs).foregroundStyle(Tone.mutedForeground).lineLimit(1)
              .layoutPriority(1)
          }
          Spacer(minLength: 0)
        }
        .frame(minHeight: 44)
        .contentShape(.rect)
      }
      .buttonStyle(.plain)
      .accessibilityIdentifier("open \(routine.name)")
      if routine.join { JoinButton(id: routine.id) }
    }
    .padding(.horizontal, 16)
    .animation(.easeOut(duration: Seconds.fade), value: routine.fraction)
    .animation(.easeOut(duration: Seconds.fade), value: done)
    .pageRow()
  }

  private var check: some View {
    let tap = { session.tap(routine: routine.id, on: today, .ring) }
    return RoutineCheck(
      kind: routine.kind, done: routine.done, fraction: routine.fraction, ink: .init(routine.color)
    )
    .frame(width: 30, alignment: .leading)
    .frame(minHeight: 44)
    // A finger's worth, without moving the name.
    .padding(.leading, 16).contentShape(.rect).padding(.leading, -16)
    .onTapGesture(perform: tap)
    .sensoryFeedback(.success, trigger: done) { _, now in now }
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(Words.ring(name, kind: routine.kind, more: routine.more == true))
    .accessibilityValue(far ?? (done ? String(localized: "notice.done") : ""))
    .accessibilityAddTraits(done ? [.isButton, .isSelected] : .isButton)
    .accessibilityAction(.default, tap)
    .accessibilityIdentifier("check \(routine.name)")
  }
}
