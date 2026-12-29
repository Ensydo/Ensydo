import SwiftUI

/// A month to pick a day in: today's number in blue, the picked day on a dark disc (a deadline's on
/// a red one), a ring around the task's other date, and a band over the days between the two.
struct MonthGrid: View {
  /// The day picked, `2026-12-23`.
  let selected: String?
  /// The task's other day, ringed: the deadline, or the start while a deadline is picked.
  var marked: String?
  var deadline = false
  /// 0 Sunday … 6 Saturday, in the order the user's week runs.
  let week: [Int]
  let pick: (String) -> Void
  /// The first of the month shown.
  @State private var month: Date
  @Environment(\.layoutDirection) private var direction

  /// Made anew each time, for a phone that has changed its time zone.
  private static var calendar: Calendar { Calendar(identifier: .gregorian) }

  init(
    selected: String?, marked: String? = nil, deadline: Bool = false, week: [Int],
    pick: @escaping (String) -> Void
  ) {
    self.selected = selected
    self.marked = marked
    self.deadline = deadline
    self.week = week.count == 7 ? week : Array(0..<7)
    self.pick = pick
    _month = State(initialValue: Self.first(selected.map(Words.date) ?? .now))
  }

  private static func first(_ day: Date) -> Date {
    calendar.dateInterval(of: .month, for: day)?.start ?? day
  }

  /// Six weeks, so the sheet keeps its height from month to month.
  private var days: [Date] {
    let weekday = Self.calendar.component(.weekday, from: month) - 1
    let before = week.firstIndex(of: weekday) ?? 0
    return (0..<42).compactMap {
      Self.calendar.date(byAdding: .day, value: $0 - before, to: month)
    }
  }

  var body: some View {
    VStack(spacing: 0) {
      HStack(spacing: 0) {
        Text(month, format: .dateTime.month(.wide).year())
          .type(Typography.sheetTitle).foregroundStyle(Tone.foreground)
          .accessibilityAddTraits(.isHeader)
          .accessibilityIdentifier("month")
        Spacer(minLength: 8)
        turn(.chevronLeft, "Previous month", by: -1)
        Button { withAnimation(.snappy) { month = Self.first(.now) } } label: {
          Circle().stroke(Tone.subtleForeground, lineWidth: 1.5).frame(width: 8, height: 8)
            .frame(width: 36, height: 40).contentShape(.rect)
            .opacity(Self.calendar.isDate(month, equalTo: .now, toGranularity: .month) ? 0.4 : 1)
        }
        .accessibilityLabel("This month")
        turn(.chevronRight, "Next month", by: 1)
      }
      .buttonStyle(.plain)
      HStack(spacing: 0) {
        ForEach(week, id: \.self) { day in
          Text(Words.weekday(day).prefix(2)).type(Typography.xs)
            .foregroundStyle(Tone.mutedForeground).frame(maxWidth: .infinity)
        }
      }
      .padding(.vertical, 8)
      .accessibilityHidden(true)
      LazyVGrid(columns: Array(repeating: .init(.flexible(), spacing: 0), count: 7), spacing: 0) {
        ForEach(days, id: \.self) { day in cell(day) }
      }
      .contentShape(.rect)
      // Before the days' taps: the finger may be let go over one.
      .highPriorityGesture(swipe)
    }
    .sensoryFeedback(.selection, trigger: selected)
    .onReceive(NotificationCenter.default.publisher(for: .NSSystemTimeZoneDidChange)) { _ in
      month = Self.first(selected.map(Words.date) ?? .now)
    }
    .onChange(of: selected) {
      // Set another way: the month follows.
      if let selected { withAnimation(.snappy) { month = Self.first(Words.date(selected)) } }
    }
  }

  private func turn(_ icon: Icon, _ label: LocalizedStringKey, by months: Int) -> some View {
    Button { go(by: months) } label: {
      Glyph(icon, 18).foregroundStyle(Tone.mutedForeground)
        .frame(width: 40, height: 40).contentShape(.rect)
    }
    .accessibilityLabel(label)
  }

  private func go(by months: Int) {
    guard let next = Self.calendar.date(byAdding: .month, value: months, to: month) else { return }
    withAnimation(.snappy) { month = next }
  }

  // @feature:tasks.date-picker-swipe
  /// Sideways turns the month; up and down is the sheet's.
  private var swipe: some Gesture {
    DragGesture(minimumDistance: 24).onEnded { drag in
      let x = drag.translation.width
      guard abs(x) >= 40, abs(x) > 1.5 * abs(drag.translation.height) else { return }
      go(by: (x < 0) == (direction == .leftToRight) ? 1 : -1)
    }
  }

  /// Where the band between the start and the deadline covers a day: none, its half, all of it.
  private func band(_ iso: String) -> (before: Bool, after: Bool) {
    guard let selected, let marked else { return (false, false) }
    let (start, end) = deadline ? (marked, selected) : (selected, marked)
    guard start < end, iso >= start, iso <= end else { return (false, false) }
    return (iso > start, iso < end)
  }

  private func cell(_ day: Date) -> some View {
    let iso = Words.iso(day)
    let on = iso == selected
    let ringed = iso == marked && !on
    let ring = deadline ? Tone.warning : Tone.destructive
    let band = band(iso)
    let today = Self.calendar.isDateInToday(day)
    let inMonth = Self.calendar.isDate(day, equalTo: month, toGranularity: .month)
    return Button { pick(iso) } label: {
      Text(verbatim: String(Self.calendar.component(.day, from: day)))
        .type(on || today || ringed ? Typography.rowSemibold : Typography.row).monospacedDigit()
        .foregroundStyle(
          on
            ? (deadline ? Tone.onDestructive : Tone.stateForeground)
            : ringed ? ring : today ? Tone.today : inMonth ? Tone.foreground : Tone.subtleForeground)
        .lineLimit(1).minimumScaleFactor(0.5)
        .frame(width: 36, height: 36)
        .background(on ? (deadline ? Tone.destructive : Tone.state) : .clear, in: .circle)
        .background {
          if ringed {
            Circle().strokeBorder(ring, lineWidth: 1.5).background(ring.opacity(0.1), in: .circle)
          }
        }
        .frame(maxWidth: .infinity)
        .background {
          HStack(spacing: 0) {
            band.before ? Tone.fillQuiet : .clear
            band.after ? Tone.fillQuiet : .clear
          }
          .padding(.vertical, 2)
        }
        .contentShape(.rect)
    }
    .buttonStyle(.plain)
    .accessibilityLabel(day.formatted(date: .complete, time: .omitted))
    .accessibilityAddTraits(on ? .isSelected : [])
  }
}
