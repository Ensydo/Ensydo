import EnsydoKit
import SwiftUI

/// A routine's details: its streak and today's ring, the year's days, three numbers and a month to
/// check past days off in.
struct RoutineSheet: View {
  private let id: String
  @State private var model: ScreenModel<RoutineDetails>
  @State private var editing = false
  @State private var moving = false
  @State private var sharing = Launch.share
  @State private var leaving = false
  @Environment(Session.self) private var session
  @Environment(\.dismiss) private var dismiss

  init(id: String, hub: ScreenHub) {
    self.id = id
    _model = State(initialValue: ScreenModel(.routine(id), hub))
  }

  private var gone: Bool { if case .missing = model.shown { true } else { false } }

  var body: some View {
    VStack(alignment: .leading, spacing: 20) {
      if let model = model.shown.model { details(model) } else { Color.clear.frame(height: 240) }
    }
    .padding(.horizontal, 16)
    .padding(.top, 28)
    .padding(.bottom, 24)
    .fitted()
    .task { await model.run() }
    .onChange(of: gone) { if gone { dismiss() } }
    .sheet(isPresented: $editing) {
      RoutineEditorSheet(session: session, id: id).says().tint(Tone.primaryText)
    }
    .sheet(isPresented: $moving) {
      RoutineMoveSheet(id: id, hub: session.hub).says().tint(Tone.primaryText)
    }
    .sheet(isPresented: $sharing) {
      RoutineShareSheet(id: id, session: session).says().tint(Tone.primaryText)
    }
  }

  @ViewBuilder private func details(_ all: RoutineDetails) -> some View {
    let card = all.card
    let ink = RoutineInk(card.color)
    // The last of the card's days, by the core.
    let today = card.recent?.last?.date ?? Words.iso(.now)
    head(all, ink)
    if !all.description.isEmpty {
      Text(all.description).type(Typography.body).foregroundStyle(Tone.mutedForeground)
    }
    if card.watching {
      Text(
        all.owner.map {
          String(
            localized:
              "\($0)’s routine. You see it and its check-ins, but can’t check off or change anything here."
          )
        }
          ?? String(
            localized:
              "Someone else’s routine. You see it and its check-ins, but can’t check off or change anything here."
          )
      )
      .type(Typography.body).foregroundStyle(Tone.mutedForeground)
    } else if !card.takesPart {
      HStack(spacing: 12) {
        Text("You’re not in. Join to get your own track.")
          .type(Typography.body).foregroundStyle(Tone.mutedForeground)
          .frame(maxWidth: .infinity, alignment: .leading)
        JoinButton(id: id)
      }
    }
    if card.takesPart || card.watching { lead(all, ink, today) }
    if card.takesPart, all.add || all.canSkip { actions(all, today) }
    if let people = all.people { RoutinePeopleView(id: id, people: people, ink: ink) }
    YearGrid(days: all.year, today: today, ink: ink)
    stats(all)
    RoutineMonthView(id: id, name: Words.name(card.name), ink: ink, hub: session.hub)
  }

  private func head(_ all: RoutineDetails, _ ink: RoutineInk) -> some View {
    let card = all.card
    let more = [Words.often(card.often)] + (all.archived ? [String(localized: "Archived")] : [])
    return HStack(spacing: 12) {
      RoutineTile(icon: .init(stored: card.icon), ink: ink)
        .accessibilityElement().accessibilityIdentifier("routine details")
      VStack(alignment: .leading, spacing: 0) {
        Text(Words.name(card.name)).type(Typography.sheetTitle).foregroundStyle(Tone.foreground)
          .accessibilityAddTraits(.isHeader)
        HStack(spacing: 3) {
          Glyph(card.kind.icon, 12).foregroundStyle(card.kind.color)
          Text(
            "\(Text(card.kind.name).foregroundStyle(card.kind.color).fontWeight(.medium))\(Text(verbatim: " · " + more.joined(separator: " · ")))"
          )
          .type(Typography.xs).foregroundStyle(Tone.mutedForeground)
        }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
      // Without an account there's nobody to share it with.
      if session.server != nil || Launch.share, !card.watching { share(all) }
      HeldMenu {
        if card.watching {
          if all.fileIn?.isEmpty == false { file(all) }
        } else {
          Button { editing = true } label: {
            Label { Text("Edit routine") } icon: { Icon.edit.image() }
          }
          Button { moving = true } label: {
            Label { Text("Move to a list…") } icon: { Icon.move.image() }
          }
          .accessibilityIdentifier("move routine")
          Button { session.archiveRoutine(id, !all.archived) } label: {
            Label {
              Text(all.archived ? "Take out of the archive" : "Archive")
            } icon: {
              (all.archived ? Icon.unarchive : .archive).image()
            }
          }
        }
        if card.watching || all.canLeave {
          Button(card.watching ? "Stop watching…" : "Leave routine…", role: .destructive) {
            leaving = true
          }
          .accessibilityIdentifier("leave routine")
        }
        if !card.watching {
          Button(role: .destructive) {
            session.deleteRoutine(id)
            dismiss()
          } label: {
            Label { Text("Delete routine") } icon: { Icon.trash.image() }
          }
        }
      } label: {
        Tool(.more).foregroundStyle(Tone.mutedForeground)
      }
      .buttonStyle(.plain)
      .padding(.trailing, -12)
      .accessibilityLabel("More")
      .accessibilityIdentifier("routine menu")
      .confirmationDialog(
        card.watching
          ? "Stop watching “\(Words.name(card.name))”?" : "Leave “\(Words.name(card.name))”?",
        isPresented: $leaving, titleVisibility: .visible
      ) {
        Button(card.watching ? "Stop watching" : "Leave routine", role: .destructive) {
          session.leaveRoutine(id)
        }
        Button("Cancel", role: .cancel) {}
      } message: {
        if let owner = all.owner {
          Text("It goes from your Routines page. \(owner) can invite you again.")
        } else {
          Text("It goes from your Routines page. Its owner can invite you again.")
        }
      }
    }
  }

  // @feature:habits.share
  /// Who it's shared with, else the button that shares it.
  private func share(_ all: RoutineDetails) -> some View {
    let others = all.sharedWith ?? []
    return Button { sharing = true } label: {
      if others.isEmpty {
        Tool(.share).foregroundStyle(Tone.mutedForeground)
      } else {
        HStack(spacing: -6) { ForEach(others.prefix(3)) { Face(avatar: $0.avatar, size: 24) } }
          .frame(minWidth: 44, minHeight: 44)
          .contentShape(.rect)
      }
    }
    .buttonStyle(.plain)
    .padding(.trailing, -12)
    .accessibilityLabel(
      others.isEmpty ? Text("Share routine") : Text("Shared with \(Words.names(others.map(\.name)))"))
    .accessibilityIdentifier("share routine")
  }

  // @feature:habits.watch
  /// Someone else's has no editor: its category is picked here.
  private func file(_ all: RoutineDetails) -> some View {
    Picker(
      selection: .init(
        get: { all.category ?? "" },
        set: { session.file(routine: id, in: $0.isEmpty ? nil : $0) })
    ) {
      Text(all.shared == true ? "Shared with me" : "No category").tag("")
      ForEach(all.fileIn ?? []) { Text(Words.name($0.name)).tag($0.id) }
    } label: {
      Label { Text("Category") } icon: { Icon.section.image() }
    }
    .pickerStyle(.menu)
  }

  private func lead(_ all: RoutineDetails, _ ink: RoutineInk, _ today: String) -> some View {
    let card = all.card
    let streak = card.stats.streak ?? 0
    let best = card.stats.best ?? 0
    return HStack(spacing: 12) {
      switch card.kind {
      case .build:
        Glyph(.flame, 28).foregroundStyle(Tone.warning)
        VStack(alignment: .leading, spacing: 4) {
          Text("Streak").type(Typography.xs).fontWeight(.medium)
          Text(Words.number(streak)).type(Typography.title).foregroundStyle(Tone.foreground)
            .contentTransition(.numericText())
          Text(verbatim: "\(Words.inARow(streak, card.stats.unit)) · \(String(localized: "Best")) \(Words.number(best))")
            .type(Typography.xs)
        }
        .accessibilityElement(children: .combine)
      case .avoid:
        Glyph(.ban, 28).foregroundStyle(Tone.slip)
        VStack(alignment: .leading, spacing: 4) {
          Text("Streak").type(Typography.xs).fontWeight(.medium)
          Text("\(Int(streak)) days without").type(Typography.section).foregroundStyle(Tone.foreground)
          Text("Best: \(Int(best)) days").type(Typography.xs)
        }
        .accessibilityElement(children: .combine)
      case .chore:
        Glyph(.chore, 28).foregroundStyle(RoutineKind.chore.color)
        if let due = card.dueIn {
          Text(Words.due(in: due)).type(Typography.section)
            .foregroundStyle(due < 0 ? Tone.warning : Tone.foreground)
        }
      }
      Spacer(minLength: 0)
      if all.less {
        Button { session.tap(routine: id, on: today, .less) } label: {
          Glyph(.none, 16).foregroundStyle(Tone.foreground)
            .frame(width: 44, height: 44)
            .background(Tone.fillQuiet, in: .circle)
        }
        .buttonStyle(.plain)
        .disabled(!all.lessOn)
        .opacity(all.lessOn ? 1 : 0.5)
        .accessibilityLabel("One less")
      }
      if card.takesPart { ring(all, ink, today) }
    }
    .foregroundStyle(Tone.mutedForeground)
  }

  /// Today's box, large: a tap checks in, a hold asks how much.
  private func ring(_ all: RoutineDetails, _ ink: RoutineInk, _ today: String) -> some View {
    let card = all.card
    let amount = Words.number(all.todayAmount)
    return ZStack {
      if card.done { Circle().fill(ink.mark) } else { Circle().strokeBorder(ink.mark, lineWidth: 2.5) }
      if card.done, card.kind != .avoid {
        TickMark().stroke(ink.on, style: .init(lineWidth: 3, lineCap: .round, lineJoin: .round))
          .frame(width: 24, height: 24)
      } else if all.todayNeed > 1 {
        // "1500/2000" runs over the ring: then only how much there is.
        ViewThatFits(in: .horizontal) {
          Text(verbatim: "\(amount)/\(Words.number(all.todayNeed))").fixedSize()
          Text(amount)
        }
        .type(Typography.bodyMedium)
        .foregroundStyle(card.done ? ink.on : Tone.foreground)
        .lineLimit(1)
        .minimumScaleFactor(0.6)
        .frame(width: 47)
      }
    }
    .frame(width: 56, height: 56)
    .contentShape(.circle)
    .onTapGesture { session.tap(routine: id, on: today, .ring) }
    .onLongPressGesture { session.routineAsk = RoutineAsk(id, today, .add) }
    .sensoryFeedback(.success, trigger: card.done) { _, now in now }
    .animation(.snappy, value: card.done)
    .accessibilityElement(children: .ignore)
    .accessibilityAddTraits(card.done ? [.isButton, .isSelected] : .isButton)
    .accessibilityLabel(Words.ring(Words.name(card.name), kind: card.kind, more: card.more == true))
    .accessibilityValue(
      all.todayNeed > 1 ? Words.routineState("partial", amount: all.todayAmount, need: all.todayNeed) : "")
    .accessibilityAction { session.tap(routine: id, on: today, .ring) }
    .accessibilityIdentifier("routine ring")
  }

  private func actions(_ all: RoutineDetails, _ today: String) -> some View {
    HStack(spacing: 20) {
      Spacer(minLength: 0)
      if all.add {
        Button { session.routineAsk = RoutineAsk(id, today, .add) } label: {
          HStack(spacing: 4) {
            Glyph(.add, 16)
            Text("Add")
          }
          .frame(minHeight: 44).contentShape(.rect)
        }
        .accessibilityIdentifier("routine add")
      }
      if all.canSkip {
        Button { session.tap(routine: id, on: today, .skip) } label: {
          Text(all.skipped ? "Don’t skip today" : "Skip today").frame(minHeight: 44).contentShape(.rect)
        }
      }
    }
    .buttonStyle(.plain)
    .type(Typography.rowMedium)
    .foregroundStyle(Tone.mutedForeground)
    .padding(.vertical, -10)
  }

  private func stats(_ all: RoutineDetails) -> some View {
    let card = all.card
    let s = card.stats
    let best = (String(localized: "Best"), Words.number(s.best ?? 0))
    let month = String(localized: "stat.thisMonth")
    let checkins = String(localized: "Check-ins")
    var unit = "times"
    if case .amount(_, _, let own) = card.progress { unit = own }
    let cells: [(String, String)]
    switch card.kind {
    case .avoid:
      cells = [
        best, (month, Words.amount(all.month.slips, unit)),
        (String(localized: "Slips"), Words.amount(s.total, unit)),
      ]
    case .chore:
      cells = [
        (
          String(localized: "On time"),
          s.onTime.map { "\(Words.number($0.count))/\(Words.number($0.of))" } ?? "–"
        ),
        (month, "\(all.month.done)"), (checkins, Words.number(s.onTime?.of ?? s.total)),
      ]
    case .build:
      let first =
        s.rate.map {
          (
            all.per == "week"
              ? String(localized: "Last 12 weeks") : String(localized: "Last 30 days"),
            $0.formatted(.percent.precision(.fractionLength(0)))
          )
        } ?? best
      let second =
        switch all.period {
        case .times(let done, let need), .amount(let done, let need, _):
          (
            all.per == "month" ? month : String(localized: "stat.thisWeek"),
            "\(Words.number(done))/\(Words.number(need))"
          )
        case nil: (month, "\(all.month.done)/\(all.month.due)")
        }
      cells = [
        first, second,
        (checkins, unit == "times" ? Words.number(s.total) : Words.amount(s.total, unit)),
      ]
    }
    return HStack(spacing: 8) {
      ForEach(cells.indices, id: \.self) { i in
        VStack(spacing: 0) {
          Text(cells[i].0).type(Typography.micro).foregroundStyle(Tone.mutedForeground)
          Text(cells[i].1).type(Typography.bodyMedium).foregroundStyle(Tone.foreground)
        }
        .lineLimit(1)
        .minimumScaleFactor(0.7)
        .frame(maxWidth: .infinity)
        .padding(8)
        .background(Tone.fillQuiet, in: .rect(cornerRadius: Corner.control, style: .continuous))
        .accessibilityElement(children: .combine)
      }
    }
  }
}

/// The year in small squares, a column a week, today's at the right: as many weeks as fit.
struct YearGrid: View {
  let days: [RoutineDayMark]
  let today: String
  let ink: RoutineInk
  @Environment(\.colorScheme) private var scheme

  private static let side: CGFloat = 10
  private static let step: CGFloat = 13

  var body: some View {
    let dark = scheme == .dark
    Canvas { context, size in
      let weeks = days.count / 7
      let fit = min(weeks, Int((size.width - 2 + 3) / Self.step))
      guard fit > 0 else { return }
      for week in 0..<fit {
        for k in 0..<7 {
          let day = days[(weeks - fit + week) * 7 + k]
          if day.ahead == true { continue }
          let at = CGRect(
            x: size.width - 1 - CGFloat(fit - week) * Self.step + 3, y: 1 + CGFloat(k) * Self.step,
            width: Self.side, height: Self.side)
          let paint = DayPaint(state: day.state, pie: day.pie, ahead: false, ink: ink, dark: dark)
          let now = day.date == today
          let full = ["done", "kept", "over"].contains(day.state)
          // A pie doesn't read at this size: a lighter square.
          let fill = day.state == "partial" ? ink.mark.opacity(dark ? 0.35 : 0.31) : paint.fill
          let inner = now && full && !dark ? at.insetBy(dx: 3, dy: 3) : at
          context.fill(Path(roundedRect: inner, cornerRadius: 2), with: .color(fill))
          let edge: (Color, CGFloat)? =
            if now {
              (dark ? Tone.foreground.opacity(0.6) : ink.mark, dark ? 1 : full ? 1.5 : 2)
            } else {
              paint.edge.map { ($0.color, $0.width) }
            }
          if let (color, width) = edge {
            context.stroke(
              Path(roundedRect: at.insetBy(dx: width / 2, dy: width / 2), cornerRadius: 2),
              with: .color(color), lineWidth: width)
          }
        }
      }
    }
    .frame(height: Self.step * 7 - 3 + 2)
    .accessibilityHidden(true)
  }
}

/// A month of a routine's, whose days are checked off by tapping them.
private struct RoutineMonthView: View {
  let id: String
  let name: String
  let ink: RoutineInk
  let hub: ScreenHub
  @Environment(Session.self) private var session
  /// Nil: this month.
  @State private var month: String?
  @State private var model: ScreenModel<RoutineMonth>
  /// The month last read stays while another is.
  @State private var shown: RoutineMonth?

  init(id: String, name: String, ink: RoutineInk, hub: ScreenHub) {
    self.id = id
    self.name = name
    self.ink = ink
    self.hub = hub
    _model = State(initialValue: ScreenModel(.routineMonth(id, nil), hub))
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      if let shown { grid(shown) }
    }
    .task(id: month) {
      let model = ScreenModel<RoutineMonth>(.routineMonth(id, month), hub)
      self.model = model
      await model.run()
    }
    .onChange(of: model.shown.model) { if let now = model.shown.model { shown = now } }
  }

  @ViewBuilder private func grid(_ m: RoutineMonth) -> some View {
    if m.nav {
      HStack(spacing: 0) {
        Text(title(m)).type(Typography.bodyMedium).foregroundStyle(ink.icon)
          .accessibilityAddTraits(.isHeader)
        Spacer(minLength: 8)
        turn(.chevronLeft, "Previous month", to: m.prev)
        turn(.chevronRight, "Next month", to: m.next)
      }
      .padding(.trailing, -12)
    }
    let columns = Array(repeating: GridItem(.flexible(), spacing: 4), count: 7)
    LazyVGrid(columns: columns, spacing: 4) {
      ForEach(Array(m.weekdays.enumerated()), id: \.offset) { _, day in
        Text(Words.weekdayLetter(day)).type(Typography.micro).foregroundStyle(Tone.mutedForeground)
          .accessibilityHidden(true)
      }
      // Ids of their own, apart from the dates and the letters above.
      ForEach((0..<m.pad).map { "pad \($0)" }, id: \.self) { _ in Color.clear }
      ForEach(m.days) { cell($0, m) }
    }
    .padding(1)
    if let hint = m.hint {
      Text(
        hint == .plain
          ? "Tap a day to check it off, again to skip it, a third time to clear it."
          : "Tap a day to change its count or skip it."
      )
      .type(Typography.xs).foregroundStyle(Tone.mutedForeground)
    }
  }

  private func title(_ m: RoutineMonth) -> String {
    let first = Words.date(m.month + "-01")
    let name = first.formatted(
      m.thisYear ? .dateTime.month(.wide) : .dateTime.month(.wide).year())
    return name.prefix(1).uppercased() + name.dropFirst()
  }

  private func turn(_ icon: Icon, _ label: LocalizedStringKey, to: String?) -> some View {
    Button { month = to } label: {
      Glyph(icon, 16).foregroundStyle(ink.icon.opacity(to == nil ? 0.5 : 1))
        .frame(width: 44, height: 40).contentShape(.rect)
    }
    .buttonStyle(.plain)
    .disabled(to == nil)
    .accessibilityLabel(label)
  }

  private func cell(_ d: RoutineMonth.Day, _ m: RoutineMonth) -> some View {
    let strong = ["missed", "open", "none", "skipped", "partial"].contains(d.state)
    let named = Words.routineDay(d.date, days: d.days, thisYear: m.thisYear)
    // The day shows its number, so today and yesterday say their date too: Voice Control finds a
    // button by what's on it.
    let day = (-1...0).contains(d.days) ? "\(named), \(Words.shortDate(d.date))" : named
    return Button {
      switch d.tap {
      case .cycle: session.tap(routine: id, on: d.date, .day)
      case .edit: session.routineAsk = RoutineAsk(id, d.date, .add)
      case nil: break
      }
    } label: {
      DayMark(
        state: d.state, pie: d.pie, ahead: d.ahead == true, today: d.today == true, ink: ink
      ) {
        Text(verbatim: "\(d.day)").type(Typography.xs)
          .fontWeight(strong ? .medium : .regular)
          .foregroundStyle(
            d.onFill == true ? ink.on : d.ahead == true ? Tone.mutedForeground : Tone.foreground)
      }
      .overlay(alignment: .topTrailing) {
        if d.state == "skipped" { Glyph(.skip, 10).foregroundStyle(Tone.mutedForeground) }
      }
      .contentShape(.rect)
    }
    .buttonStyle(.plain)
    .allowsHitTesting(d.tap != nil)
    .sensoryFeedback(.selection, trigger: d.state)
    .accessibilityLabel(
      "\(name), \(day): \(Words.routineState(d.state, amount: d.of?.amount, need: d.of?.need))")
    .accessibilityRemoveTraits(d.tap == nil ? .isButton : [])
    .accessibilityIdentifier("day \(d.date)")
  }
}

extension Words {
  static func weekdayLetter(_ day: Int) -> String {
    let all = Calendar.current.veryShortStandaloneWeekdaySymbols
    return all.indices.contains(day) ? all[day] : ""
  }
}

struct JoinButton: View {
  @Environment(Session.self) private var session
  let id: String

  var body: some View {
    Button { session.joinRoutine(id) } label: {
      Text("Join").type(Typography.rowMedium).foregroundStyle(Tone.foreground)
        .padding(.horizontal, 12)
        .frame(minHeight: 32)
        .background(Tone.fillQuiet, in: .rect(cornerRadius: Corner.control, style: .continuous))
        .padding(.vertical, 6)
        .contentShape(.rect)
        .padding(.vertical, -6)
    }
    .buttonStyle(.plain)
  }
}
