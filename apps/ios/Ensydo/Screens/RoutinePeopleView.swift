import EnsydoKit
import SwiftUI

// @feature:habits.share
/// Who did what of a routine in a list: Together's last days and how often each did it, or each
/// one's own week with Join and Leave.
struct RoutinePeopleView: View {
  let id: String
  let people: RoutinePeople
  let ink: RoutineInk
  @Environment(Session.self) private var session
  @Environment(\.colorScheme) private var scheme
  @ScaledMetric(relativeTo: .footnote) private var dayWidth: CGFloat = 56

  var body: some View {
    VStack(alignment: .leading, spacing: 12) {
      if people.list != nil || people.mode != nil {
        Text(verbatim: [people.list.map(Words.name), mode].compactMap(\.self).joined(separator: " · "))
          .type(Typography.meta).foregroundStyle(Tone.mutedForeground)
      }
      if people.together { together } else { eachOfUs }
      Text("Reminders are yours alone: the others set their own.")
        .type(Typography.meta).foregroundStyle(Tone.mutedForeground)
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("routine people")
  }

  private var mode: String? {
    switch people.mode {
    case .together: String(localized: "Together")
    case .each: String(localized: "Each of us")
    case nil: nil
    }
  }

  private func name(_ who: RoutinePerson) -> String {
    who.you ? String(localized: "You") : Words.name(who.name)
  }

  private func heading(_ text: LocalizedStringKey) -> some View {
    Text(text).type(Typography.bodyMedium).foregroundStyle(Tone.foreground)
      .accessibilityAddTraits(.isHeader)
  }

  // MARK: Together

  @ViewBuilder private var together: some View {
    VStack(alignment: .leading, spacing: 8) {
      heading("Last 7 days")
      ForEach(people.days) { day($0) }
    }
    VStack(alignment: .leading, spacing: 8) {
      heading("Last 3 weeks, by person")
      ForEach(people.byPerson) { one in
        HStack(spacing: 8) {
          Face(avatar: one.person.avatar, size: 24)
          Text(name(one.person)).type(Typography.body).foregroundStyle(Tone.foreground)
            .frame(maxWidth: .infinity, alignment: .leading)
          Text("\(Int(one.count)) check-ins").type(Typography.meta)
            .foregroundStyle(Tone.mutedForeground)
        }
        .accessibilityElement(children: .combine)
      }
    }
  }

  private func day(_ day: RoutinePeople.Day) -> some View {
    let missed = DayPaint(state: "missed", pie: nil, ahead: false, ink: ink, dark: scheme == .dark)
    let named =
      day.days == 0
      ? String(localized: "Today")
      : Words.date(day.date).formatted(.dateTime.weekday(.abbreviated).day())
    let who = day.people.map { one in
      one.count > 1 ? "\(name(one.person)) ×\(Words.number(one.count))" : name(one.person)
    }
    return HStack(spacing: 8) {
      Text(named).type(Typography.meta).foregroundStyle(Tone.mutedForeground)
        .frame(width: dayWidth, alignment: .leading)
      HStack(spacing: 2) {
        ForEach(0..<day.marks, id: \.self) { i in
          RoundedRectangle(cornerRadius: 2).fill(Double(i) < day.count ? ink.mark : missed.fill)
            .frame(width: 12, height: 12)
        }
      }
      Spacer(minLength: 0)
      ForEach(day.people) { one in
        HStack(spacing: 2) {
          Face(avatar: one.person.avatar, size: 20)
          if one.count > 1 {
            Text(verbatim: "×\(Words.number(one.count))").type(Typography.meta)
              .foregroundStyle(Tone.mutedForeground)
          }
        }
      }
    }
    .frame(minHeight: 20)
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(Text(verbatim: named))
    .accessibilityValue(
      Text(verbatim: who.isEmpty ? Words.number(day.count) : who.joined(separator: ", ")))
  }

  // MARK: Each of us

  @ViewBuilder private var eachOfUs: some View {
    VStack(alignment: .leading, spacing: 12) {
      heading("stat.thisWeek")
      ForEach(people.joined) { week($0) }
      ForEach(people.notIn) { who in
        HStack(spacing: 8) {
          Face(avatar: who.avatar, size: 24).opacity(0.5)
          Text("\(name(who)): not in").type(Typography.body).foregroundStyle(Tone.mutedForeground)
            .frame(maxWidth: .infinity, alignment: .leading)
          if who.you { JoinButton(id: id) }
        }
      }
    }
    if people.canLeave {
      Button { session.joinRoutine(id, false) } label: {
        Text("Leave (your check-ins stay in the history)")
          .type(Typography.meta).foregroundStyle(Tone.mutedForeground)
          .multilineTextAlignment(.leading)
          .frame(minHeight: 44)
          .contentShape(.rect)
      }
      .buttonStyle(.plain)
      .padding(.vertical, -10)
      .accessibilityIdentifier("leave the track")
    }
  }

  private func week(_ one: RoutinePeople.Week) -> some View {
    let past = one.week.filter { $0.ahead != true }.map { day in
      Words.date(day.date).formatted(.dateTime.weekday(.wide)) + ": " + Words.routineState(day.state)
    }
    return VStack(alignment: .leading, spacing: 4) {
      HStack(spacing: 8) {
        Face(avatar: one.person.avatar, size: 24)
        Text(name(one.person)).type(Typography.body).foregroundStyle(Tone.foreground)
          .frame(maxWidth: .infinity, alignment: .leading)
        if one.streak > 0 {
          HStack(spacing: 3) {
            Glyph(.flame, 12)
            Text(Words.number(one.streak)).type(Typography.meta)
          }
          .foregroundStyle(Tone.mutedForeground)
          .accessibilityElement(children: .ignore)
          .accessibilityLabel("Streak")
          .accessibilityValue(Text(verbatim: Words.number(one.streak)))
        }
      }
      HStack(spacing: 4) { ForEach(one.week) { bar($0) } }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(verbatim: past.joined(separator: ", ")))
    }
  }

  /// A bar's too low for a pie: a part-done day is lighter, as in the year's squares.
  private func bar(_ day: RoutineDayMark) -> some View {
    let dark = scheme == .dark
    let paint = DayPaint(
      state: day.state, pie: day.pie, ahead: day.ahead == true, ink: ink, dark: dark)
    let shape = RoundedRectangle(cornerRadius: 3, style: .continuous)
    return shape
      .fill(day.state == "partial" ? ink.mark.opacity(dark ? 0.35 : 0.31) : paint.fill)
      .overlay {
        if let edge = paint.edge { shape.strokeBorder(edge.color, lineWidth: edge.width) }
      }
      .frame(maxWidth: .infinity)
      .frame(height: 10)
  }
}
