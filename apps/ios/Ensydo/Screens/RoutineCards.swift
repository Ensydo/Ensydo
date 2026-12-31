import EnsydoKit
import SwiftUI

// The Routines page's cards, each with its week, month or year, and its lines without days
// (Android's RoutineCards.kt).

/// How many cards stand side by side, and whether they have to be brief.
struct CardColumns: Equatable {
  let count: Int
  /// Two on a phone: one thing under the name, and days without ticks.
  let dense: Bool

  /// `scale`: how much larger than normal the text is.
  init(_ look: RoutinesPage.Look, width: CGFloat, scale: CGFloat) {
    if look == .month, width < 600 {
      count = scale > 1.3 ? 1 : 2
      dense = true
    } else {
      let least = look == .year ? 352 : 256 * scale
      count = max(1, Int((width - 16 + 8) / (least + 8)))
      dense = false
    }
  }
}

/// Today's round box: a tap checks in, holding it asks for how much.
struct RoutineRing: View {
  let card: RoutineCard
  let today: String
  let side: CGFloat
  @Environment(Session.self) private var session

  var body: some View {
    let done = card.done && card.kind != .avoid
    let check = { session.tap(routine: card.id, on: today, .ring) }
    RoutineCheck(
      kind: card.kind, done: card.done, fraction: card.fraction, ink: .init(card.color), side: side
    )
    .frame(minWidth: 44, minHeight: 44)
    .contentShape(.rect)
    .onTapGesture(perform: check)
    .onLongPressGesture { session.routineAsk = RoutineAsk(card.id, today, .add) }
    .sensoryFeedback(.success, trigger: done) { _, now in now }
    .animation(.easeOut(duration: Seconds.fade), value: card.fraction)
    .animation(.easeOut(duration: Seconds.fade), value: done)
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(
      Words.ring(Words.name(card.name), kind: card.kind, more: card.more == true))
    .accessibilityValue(
      card.progress.map { Words.progress($0) } ?? (done ? String(localized: "notice.done") : ""))
    .accessibilityAddTraits(done ? [.isButton, .isSelected] : .isButton)
    .accessibilityAction(.default, check)
    .accessibilityAction(named: "Add") {
      session.routineAsk = RoutineAsk(card.id, today, .add)
    }
    .accessibilityIdentifier("check \(card.name)")
  }
}

/// How many times in a row.
struct Streak: View {
  let card: RoutineCard

  var body: some View {
    if card.kind == .build, let streak = card.stats.streak, streak > 0 {
      HStack(spacing: 2) {
        Glyph(.flame, 12).foregroundStyle(Tone.warning)
        Text(Words.number(streak)).type(Typography.xs).foregroundStyle(Tone.foreground)
      }
      .fixedSize()
      .accessibilityElement(children: .ignore)
      .accessibilityLabel("\(Words.number(streak)) \(Words.inARow(streak, card.stats.unit))")
    }
  }
}

/// A routine on a wash of its colour: what it is, today's round box and its days.
struct RoutineCardView: View {
  let card: RoutineCard
  let page: RoutinesPage
  let dense: Bool
  /// It has others beside it, so the List can't drag it by itself.
  var beside = false
  let show: () -> Void
  @Environment(\.colorScheme) private var scheme
  @Environment(RoutineFiling.self) private var filing: RoutineFiling?

  var body: some View {
    let ink = RoutineInk(card.color)
    let gap: CGFloat = dense ? 8 : 12
    VStack(alignment: .leading, spacing: gap) {
      HStack(spacing: gap) {
        HStack(spacing: gap) {
          RoutineTile(icon: .init(stored: card.icon), ink: ink, side: 32)
          VStack(alignment: .leading, spacing: 0) {
            Text(Words.name(card.name)).type(Typography.bodyMedium).foregroundStyle(Tone.foreground)
              .lineLimit(1)
            if dense { brief } else { facts }
          }
          .frame(maxWidth: .infinity, alignment: .leading)
        }
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
        .accessibilityAction(.default, show)
        .accessibilityIdentifier("open \(card.name)")
        .contentShape(.rect)
        .files(card)
        .lifts(card, on: beside)
        if card.takesPart {
          // Its circle at the days' right edge; the room for a finger reaches past it.
          RoutineRing(card: card, today: page.today, side: 28).padding(-8)
        }
      }
      if !card.takesPart, !card.watching {
        Text("You’re not in. Join to get your own track.")
          .type(Typography.xs).foregroundStyle(Tone.mutedForeground)
      } else {
        // All of the card but its ring, whose hold is its own.
        days(ink).contentShape(.rect).lifts(card, on: beside)
      }
    }
    .padding(dense ? 8 : 12)
    .frame(maxWidth: .infinity, alignment: .leading)
    .background(
      ink.mark.opacity(scheme == .dark ? 0.07 : 0.04),
      in: .rect(cornerRadius: Corner.surface, style: .continuous)
    )
    .contentShape(.rect)
    .onTapGesture(perform: show)
    .toldApart(card, on: beside)
    .opacity(filing?.moving?.id == card.id ? 0.3 : 1)
  }

  // MARK: What it is

  private var due: Text? {
    card.dueIn.map {
      Text(Words.due(in: $0)).foregroundStyle($0 < 0 ? Tone.warning : Tone.mutedForeground)
    }
  }

  private var without: Text {
    Text("\(Int(card.stats.streak ?? 0)) days without").foregroundStyle(Tone.foreground)
  }

  private var often: Text { Text(Words.often(card.often)).foregroundStyle(Tone.mutedForeground) }

  private var facts: some View {
    VStack(alignment: .leading, spacing: 0) {
      HStack(spacing: 8) {
        Glyph(card.kind.icon, 12).foregroundStyle(card.kind.color)
          .accessibilityLabel(card.kind.name)
        due ?? (card.kind == .avoid ? without : often)
        if let progress = card.progress {
          Text(Words.progress(progress)).foregroundStyle(Tone.foreground)
        }
        Streak(card: card)
        if let label = card.label {
          Text(Words.name(label.name)).foregroundStyle(Tone.mutedForeground)
        }
      }
      if card.kind == .chore {
        HStack(spacing: 8) {
          if let turn { Text(turn).foregroundStyle(Tone.foreground) }
          if let last { Text(last).foregroundStyle(Tone.mutedForeground) }
        }
      }
    }
    .type(Typography.xs)
    .lineLimit(1)
  }

  /// Only what says most about now.
  @ViewBuilder private var brief: some View {
    Group {
      if let due {
        due
      } else if card.kind == .avoid {
        without
      } else if let progress = card.progress {
        Text(Words.progress(progress)).foregroundStyle(Tone.foreground)
      } else if (card.stats.streak ?? 0) > 0 {
        Streak(card: card)
      } else {
        often
      }
    }
    .type(Typography.xs)
    .lineLimit(1)
  }

  private var turn: String? {
    if card.yourTurn == true { return String(localized: "Your turn") }
    return card.turnName.map { String(localized: "\($0)’s turn") }
  }

  private var last: String? {
    guard let last = card.last else { return nil }
    let ago = Words.daysAgo(last.days)
    if last.you { return String(localized: "Last: you, \(ago)") }
    return last.name.map { String(localized: "Last: \($0), \(ago)") }
  }

  // MARK: Its days

  @ViewBuilder private func days(_ ink: RoutineInk) -> some View {
    switch page.view {
    case .week: week(ink)
    case .month: month(ink)
    case .year:
      if let year = card.year { YearGrid(days: year, today: page.today, ink: ink) }
    case .table, .compact: EmptyView()
    }
  }

  private func week(_ ink: RoutineInk) -> some View {
    let days = Array(zip(page.days, card.week ?? []))
    return HStack(spacing: 0) {
      ForEach(Array(days.enumerated()), id: \.element.0.id) { i, day in
        if i > 0 { Spacer(minLength: 0) }
        VStack(spacing: 4) {
          Text(Words.weekdayLetter(day.0.weekday)).type(Typography.micro)
            .foregroundStyle(Tone.mutedForeground)
            .accessibilityHidden(true)
          CardDay(
            card: card, day: day.1, back: i - days.count + 1, ink: ink, tick: true,
            reach: 8
          )
          .frame(width: 28, height: 28)
        }
      }
    }
    .padding(1)
  }

  @ViewBuilder private func month(_ ink: RoutineInk) -> some View {
    if let head = page.month, let all = card.month {
      let gap: CGFloat = dense ? 2 : 4
      let now = all.firstIndex { $0.date == page.today } ?? 0
      let weeks = (head.pad + all.count + 6) / 7
      VStack(spacing: gap) {
        HStack(spacing: gap) {
          ForEach(head.weekdays, id: \.self) {
            Text(Words.weekdayLetter($0)).type(Typography.micro)
              .foregroundStyle(Tone.mutedForeground)
              .frame(maxWidth: .infinity)
          }
        }
        .accessibilityHidden(true)
        ForEach(0..<weeks, id: \.self) { week in
          HStack(spacing: gap) {
            ForEach(0..<7, id: \.self) { k in
              let i = week * 7 + k - head.pad
              if all.indices.contains(i) {
                CardDay(card: card, day: all[i], back: i - now, ink: ink, tick: !dense, reach: 0)
                  .frame(maxWidth: .infinity)
              } else {
                Color.clear.aspectRatio(1, contentMode: .fit).frame(maxWidth: .infinity)
              }
            }
          }
        }
      }
      .padding(1)
    }
  }
}

/// A day on a card, which a tap checks off.
private struct CardDay: View {
  let card: RoutineCard
  let day: RoutineDayMark
  /// Days from today: -1 yesterday.
  let back: Int
  let ink: RoutineInk
  let tick: Bool
  /// How far beyond its mark a finger may be.
  let reach: CGFloat
  @Environment(Session.self) private var session

  var body: some View {
    let off = card.watching || day.ahead == true
    Button { session.tap(routine: card.id, on: day.date, .day) } label: {
      DayMark(
        state: day.state, pie: day.pie, ahead: day.ahead == true, today: back == 0,
        tick: tick && card.kind != .avoid, ink: ink
      ) {}
      .contentShape(Rectangle().inset(by: -reach))
    }
    .buttonStyle(.plain)
    .allowsHitTesting(!off)
    .accessibilityRemoveTraits(off ? .isButton : [])
    .accessibilityHidden(day.ahead == true)
    .sensoryFeedback(.selection, trigger: day.state)
    .accessibilityLabel(
      "\(Words.name(card.name)), \(Words.routineDay(day.date, days: back, thisYear: true)): \(Words.routineState(day.state))"
    )
    .accessibilityIdentifier("\(card.name) \(day.date)")
  }
}

/// A routine as a line: today's round box, its name and how far today is.
struct RoutineBrief: View {
  let card: RoutineCard
  let today: String
  let show: () -> Void

  var body: some View {
    let ink = RoutineInk(card.color)
    HStack(spacing: 0) {
      if card.takesPart {
        RoutineRing(card: card, today: today, side: 21)
      } else {
        ListIconView(icon: .init(stored: card.icon), color: ink.icon, size: 16)
          .frame(width: 44, height: 44)
      }
      HStack(spacing: 8) {
        Text(Words.name(card.name)).type(Typography.body).foregroundStyle(Tone.foreground)
          .lineLimit(1)
          .frame(maxWidth: .infinity, alignment: .leading)
        if card.takesPart, let progress = card.progress {
          Text(Words.progress(progress)).type(Typography.xs).foregroundStyle(Tone.mutedForeground)
        }
      }
      .frame(minHeight: 44)
      .contentShape(.rect)
      .onTapGesture(perform: show)
      .accessibilityElement(children: .combine)
      .accessibilityAddTraits(.isButton)
      .accessibilityAction(.default, show)
      .accessibilityIdentifier("open \(card.name)")
      .files(card)
    }
    .padding(.leading, 5)
    .padding(.trailing, 16)
    .pageRow()
  }
}
