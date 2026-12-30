import EnsydoKit
import SwiftUI

// @feature:calendar.plan-mode
// Plan mode (Android's Plan.kt): a bar over the calendar with what's left to schedule, the hours
// booked under each day's number and the free stretches in its column. A task chosen from the bar's
// sheet waits for a tap on an hour or a day.

extension View {
  /// The calendar with Plan mode's bar while it's on, which takes the plus's place. Goes around
  /// `addButton`.
  func planning(_ planning: Planning, hub: ScreenHub) -> some View {
    modifier(PlanMode(planning: planning, hub: hub))
  }
}

private struct PlanMode: ViewModifier {
  let planning: Planning
  let hub: ScreenHub
  /// How tall the bar is.
  @State private var tall: CGFloat = 0
  @Environment(Ways.self) private var ways: Ways?

  func body(content: Content) -> some View {
    content
      .safeAreaInset(edge: .bottom, spacing: 0) {
        if planning.on {
          PlanBar(planning: planning, hub: hub) { tall = $0 }
            .transition(.move(edge: .bottom).combined(with: .opacity))
        }
      }
      .environment(planning)
      .animation(.snappy, value: planning.on)
      .animation(.snappy, value: planning.waiting)
      .sensoryFeedback(.selection, trigger: planning.on)
      .onChange(of: planning.on ? tall : 0) { _, now in ways?.bar = now }
      .onAppear { ways?.bar = planning.on ? tall : 0 }
      .onDisappear { ways?.bar = 0 }
  }
}

/// "Planning · 5 to schedule" with Open and Done; while a task waits, where to tap for it.
private struct PlanBar: View {
  @Bindable var planning: Planning
  @State private var left: ScreenModel<CalendarPlan>
  let tall: (CGFloat) -> Void
  @Environment(\.dynamicTypeSize) private var size

  init(planning: Planning, hub: ScreenHub, tall: @escaping (CGFloat) -> Void) {
    self.planning = planning
    self.tall = tall
    _left = State(initialValue: ScreenModel(.page(.calendarPlan), hub))
  }

  var body: some View {
    // In large text the words have the width to themselves.
    let large = size.isAccessibilitySize
    let layout =
      large
      ? AnyLayout(VStackLayout(alignment: .leading, spacing: 8))
      : AnyLayout(HStackLayout(spacing: 16))
    layout {
      HStack(spacing: 12) {
        Glyph(planning.waiting == nil ? .plan : .calendarClock, 18).accessibilityHidden(true)
        words.lineLimit(large ? nil : 2).frame(maxWidth: .infinity, alignment: .leading)
          .contentTransition(.opacity)
      }
      HStack(spacing: 20) {
        if planning.waiting != nil {
          action("Cancel", "plan cancel") { planning.cancel() }
        } else {
          action("open.it", "plan open") { planning.choosing = true }
          action("Done", "plan done") { planning.turn(false) }
        }
      }
    }
    .type(Typography.body)
    .foregroundStyle(Tone.stateForeground)
    .padding(.horizontal, 18)
    .padding(.vertical, large ? 12 : 4)
    .background(Tone.state, in: .rect(cornerRadius: Corner.card, style: .continuous))
    .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { tall($0 + 8) }
    .padding(.horizontal, 12)
    .padding(.bottom, 8)
    .task { await left.run() }
    .onChange(of: left.shown.model) { if let now = left.shown.model { planning.told(now) } }
    .onChange(of: planning.waiting) {
      if let task = planning.waiting { AccessibilityNotification.Announcement(place(task)).post() }
    }
    .sheet(isPresented: $planning.choosing) {
      PlanSheet(plan: left.shown.model) { planning.pick($0) }.says().tint(Tone.primaryText)
    }
  }

  private func place(_ task: CalendarPlan.Item) -> String {
    String(
      localized:
        "Tap an hour or a day for \(task.title.isEmpty ? String(localized: "Untitled") : task.title)")
  }

  private var words: Text {
    if let task = planning.waiting { return Text(place(task)) }
    let name = Text("Planning").fontWeight(.semibold)
    guard let count = left.shown.model?.count else { return name }
    let rest = Text("\(count) to schedule")
    return Text("\(name) · \(rest)")
  }

  private func action(
    _ name: LocalizedStringKey, _ id: String, _ act: @escaping () -> Void
  ) -> some View {
    Button(action: act) {
      Text(name).fontWeight(.semibold).lineLimit(1).fixedSize()
        .frame(minHeight: 44).contentShape(.rect)
    }
    .buttonStyle(.plain)
    .accessibilityIdentifier(id)
  }
}

/// What's left to schedule, the overdue first: the one tapped then waits for its hour or day.
private struct PlanSheet: View {
  let plan: CalendarPlan?
  let pick: (CalendarPlan.Item) -> Void

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 0) {
        Text(plan?.tasks.isEmpty == true ? "Nothing left here." : "Tap a task, then an hour or a day.")
          .type(Typography.body).foregroundStyle(Tone.mutedForeground)
          .padding(.horizontal, 8).padding(.bottom, 16)
        LazyVStack(spacing: 2) {
          ForEach(plan?.tasks ?? []) { row($0) }
        }
        .clipShape(.rect(cornerRadius: Corner.card, style: .continuous))
      }
      .padding(.horizontal, 12)
      .padding(.bottom, 20)
    }
    .safeAreaInset(edge: .top, spacing: 0) { SheetTitle("To schedule") }
    .presentationDetents([.medium, .large])
    .presentationDragIndicator(.visible)
    .presentationBackground(Tone.ground)
  }

  private func row(_ task: CalendarPlan.Item) -> some View {
    PickRow(
      verbatim: task.title.isEmpty ? String(localized: "Untitled") : task.title,
      note: task.overdue.map { Words.past($0, today: plan?.today ?? $0) }, late: true,
      value: task.duration.map(Words.minutes), id: "schedule \(task.title)"
    ) { pick(task) }
  }
}

/// How much of a day is taken: a line that fills against 8 hours, red past them, and the hours.
struct BookedLine: View {
  let plan: DayPlan
  /// The hours under the line, where the days are narrow.
  let narrow: Bool

  var body: some View {
    let ink = plan.over ? Tone.destructive : Tone.mutedForeground
    let layout =
      narrow ? AnyLayout(VStackLayout(spacing: 2)) : AnyLayout(HStackLayout(spacing: 6))
    layout {
      GeometryReader { room in
        Capsule().fill(Tone.fillQuiet)
          .overlay(alignment: .leading) {
            Capsule().fill(ink).frame(width: room.size.width * plan.filled)
          }
      }
      .frame(minWidth: 4).frame(height: 4)
      Text(hours).type(Typography.micro).foregroundStyle(ink)
        .lineLimit(1).minimumScaleFactor(0.7).layoutPriority(1)
    }
    .padding(.horizontal, 4).padding(.vertical, 2)
    .animation(.snappy, value: plan)
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(
      plan.booked > 0 ? Text("\(Words.minutes(plan.booked)) booked") : Text("day.free"))
    .accessibilityIdentifier("booked")
  }

  private var hours: String {
    if plan.booked == 0 { return String(localized: "day.free") }
    return narrow ? Words.hours(plan.booked) : Words.minutes(plan.booked)
  }
}

/// A day's free stretches, quiet and green in its column: grey hours would read as taken.
struct FreeStretches: View {
  let day: String
  /// The day as it's said.
  let name: String
  let gaps: [DayPlan.Gap]
  let hour: CGFloat
  let planning: Planning
  @Environment(Session.self) private var session

  var body: some View {
    ZStack(alignment: .top) {
      Color.clear
      ForEach(gaps, id: \.start) { stretch($0) }
    }
    .padding(.horizontal, 4)
    // A tap is the hour's under it.
    .allowsHitTesting(false)
  }

  private func stretch(_ gap: DayPlan.Gap) -> some View {
    let minutes = gap.end - gap.start
    let height: CGFloat = hour * CGFloat(minutes) / 60 - 2
    let top: CGFloat = hour * CGFloat(gap.start) / 60 + 1
    let label = Text("Free from \(time(gap.start)) to \(time(gap.end)), \(Words.minutes(minutes))")
    let places = Places(gap: gap, on: planning.waiting != nil) { planning.place(on: day, at: $0, session) }
    return RoundedRectangle(cornerRadius: 6).fill(Tone.success.opacity(0.08))
      .frame(height: max(0, height))
      .accessibilityElement()
      .accessibilityLabel(label)
      .accessibilityValue(name)
      .accessibilityIdentifier("free \(day) \(gap.start)")
      .modifier(places)
      .offset(y: top)
  }

  private func time(_ minute: Int) -> String { Words.time(CalendarDays.Block.clock(minute)) }
}

/// The hours of a free stretch for the task that waits, as VoiceOver's actions.
private struct Places: ViewModifier {
  let gap: DayPlan.Gap
  let on: Bool
  let place: (Int) -> Void

  func body(content: Content) -> some View {
    if on {
      content
        .accessibilityAddTraits(.isButton)
        .accessibilityAction { place(gap.start) }
        .accessibilityActions {
          ForEach(gap.places, id: \.self) { at in
            Button("Place at \(Words.time(CalendarDays.Block.clock(at)))") { place(at) }
          }
        }
    } else {
      content
    }
  }
}
