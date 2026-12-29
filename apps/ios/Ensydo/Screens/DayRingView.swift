import EnsydoKit
import SwiftUI

/// A day's routines as one ring: a segment for each that counts that day, in its colour once kept.
/// A tap lists them, to check them off there.
// @feature:calendar.routine-rings
struct DayRingView: View {
  let day: CalendarDays.Day
  let routines: [DayRing.Routine]
  @State private var open = false
  @Environment(Session.self) private var session

  var body: some View {
    if let ring = day.ring, ring.count > 0 {
      Button { open = true } label: {
        segments(ring)
          .frame(width: 16, height: 16)
          .frame(minWidth: 40, minHeight: 32)
          .contentShape(.rect)
      }
      .buttonStyle(.plain)
      .accessibilityLabel("Routines: \(ring.done) of \(ring.count)")
      .accessibilityIdentifier("routines \(day.date)")
      .popover(isPresented: $open) {
        list(ring).presentationCompactAdaptation(.popover)
      }
      // How much, or who: that sheet can't come over this.
      .onChange(of: session.routineAsk) { if session.routineAsk != nil { open = false } }
    }
  }

  private func segments(_ ring: DayRing) -> some View {
    let counted = zip(routines, ring.states).filter { DayRing.counts($1) }
    let each = 1 / Double(counted.count)
    let gap = counted.count > 1 ? 0.07 : 0
    return ZStack {
      ForEach(Array(counted.enumerated()), id: \.element.0.id) { i, one in
        Circle().inset(by: 1.5)
          .trim(from: Double(i) * each, to: Double(i + 1) * each - gap)
          .stroke(color(one.0, one.1), style: .init(lineWidth: 3))
      }
    }
    .rotationEffect(.degrees(-90))
    .animation(.snappy, value: ring)
  }

  private func color(_ routine: DayRing.Routine, _ state: String) -> Color {
    let ink = RoutineInk(routine.color)
    return switch state {
    case "done": ink.mark
    case "partial": ink.mark.opacity(0.45)
    default: Tone.foreground.opacity(0.12)
    }
  }

  private func list(_ ring: DayRing) -> some View {
    ScrollView {
      VStack(spacing: 0) {
        ForEach(Array(zip(routines, ring.states)), id: \.0.id) { routine, state in
          row(routine, state)
        }
      }
      .padding(8)
    }
    .scrollBounceBehavior(.basedOnSize)
    .frame(minWidth: 260, maxWidth: 320, maxHeight: 420)
    .fixedSize(horizontal: false, vertical: true)
  }

  private func row(_ routine: DayRing.Routine, _ state: String) -> some View {
    let ink = RoutineInk(routine.color)
    return Button { session.tap(routine, on: day) } label: {
      HStack(spacing: 12) {
        ListIconView(icon: ListIcon(stored: routine.icon), color: ink.icon, size: 18)
        Text(Words.name(routine.name)).type(Typography.row).foregroundStyle(Tone.foreground)
          .lineLimit(1)
          .frame(maxWidth: .infinity, alignment: .leading)
        DayMark(state: state, pie: 180, tick: true, ink: ink) {}
          .frame(width: 22, height: 22)
          .animation(.snappy, value: state)
      }
      .padding(.horizontal, 12)
      .frame(minHeight: 44)
      .contentShape(.rect)
    }
    .buttonStyle(.plain)
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(Words.name(routine.name))
    .accessibilityValue(Words.routineState(state))
    .accessibilityAddTraits(state == "done" ? [.isButton, .isSelected] : .isButton)
    .accessibilityIdentifier("routine \(routine.name)")
  }
}
