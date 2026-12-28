import EnsydoKit
import SwiftUI

/// The week over Upcoming's list (Android's WeekStrip): each day with a dot for each thing planned
/// on it, up to three. A swipe sideways shows other weeks; another day selected brings its week.
struct WeekStrip: View {
  let hub: ScreenHub
  /// Today, as the page has it.
  let today: String
  /// The day tapped, else the one the list is at.
  let selected: String
  let pick: (Week.Day) -> Void
  /// Weeks from this one.
  @State private var shown: Int? = 0
  /// This week's first day.
  @State private var first: String?
  @ScaledMetric(relativeTo: .body) private var circle: CGFloat = 34

  var body: some View {
    ScrollView(.horizontal) {
      LazyHStack(spacing: 0) {
        ForEach(-52...104, id: \.self) { n in
          WeekPage(
            hub: hub, day: n == 0 ? nil : Words.iso(Words.date(today), plus: 7 * n),
            selected: selected, circle: circle, pick: pick
          ) { if n == 0 { first = $0 } }
          .containerRelativeFrame(.horizontal)
        }
      }
      .scrollTargetLayout()
    }
    // Tomorrow, this week may be another.
    .id(today)
    .scrollTargetBehavior(.paging)
    .scrollPosition(id: $shown)
    .scrollIndicators(.hidden)
    .frame(height: 20 + 4 + circle + 3 + 4)
    .padding(.bottom, 12)
    .onChange(of: selected) { _, day in
      guard let first else { return }
      let days = Words.days(from: first, to: day)
      let week = Int((Double(days) / 7).rounded(.down))
      if week != shown { withAnimation(.snappy) { shown = week } }
    }
    .onChange(of: today) { shown = 0 }
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("week")
  }
}

private struct WeekPage: View {
  let selected: String
  let circle: CGFloat
  let pick: (Week.Day) -> Void
  let onFirst: (String) -> Void
  @State private var model: ScreenModel<Week>

  init(
    hub: ScreenHub, day: String?, selected: String, circle: CGFloat,
    pick: @escaping (Week.Day) -> Void, onFirst: @escaping (String) -> Void
  ) {
    self.selected = selected
    self.circle = circle
    self.pick = pick
    self.onFirst = onFirst
    _model = State(initialValue: ScreenModel(.week(day), hub))
  }

  var body: some View {
    HStack(spacing: 0) {
      ForEach(model.shown.model?.days ?? []) { day in
        Button { pick(day) } label: { cell(day) }
          .buttonStyle(.plain)
          .accessibilityLabel(
            Words.date(day.date).formatted(.dateTime.weekday(.wide).day().month(.wide)))
          .accessibilityValue(
            day.planned == 0
              ? String(localized: "Nothing planned") : String(localized: "\(day.planned) items"))
          .accessibilityAddTraits(day.date == selected ? .isSelected : [])
          .accessibilityIdentifier("day \(day.date)")
      }
    }
    .padding(.horizontal, 8)
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
    .onChange(of: model.shown.model?.from, initial: true) { if let from = $1 { onFirst(from) } }
    .task { await model.run() }
  }

  private func cell(_ day: Week.Day) -> some View {
    let on = day.date == selected
    return VStack(spacing: 0) {
      Text(Calendar.current.veryShortStandaloneWeekdaySymbols[day.weekday])
        .type(Typography.xs)
        .foregroundStyle(day.today ? Tone.today : Tone.mutedForeground)
        .frame(height: 20)
      Text(day.day, format: .number)
        .type(Typography.rowMedium).monospacedDigit()
        .foregroundStyle(on ? Tone.background : day.today ? Tone.today : Tone.foreground)
        .frame(width: circle, height: circle)
        .background { if on { Circle().fill(Tone.today) } }
        .padding(.top, 4)
      HStack(spacing: 3) {
        ForEach(0..<min(day.planned, 3), id: \.self) { _ in
          Circle().fill(Tone.mutedForeground).frame(width: 4, height: 4)
        }
      }
      .frame(height: 4)
      .padding(.top, 3)
    }
    .frame(maxWidth: .infinity)
    .contentShape(.rect)
  }
}
