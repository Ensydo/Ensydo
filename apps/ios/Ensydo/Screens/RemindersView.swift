import EnsydoKit
import SwiftUI

/// What was missed, then the coming week by day: each day's date on the left, its reminders beside it.
struct RemindersView: View {
  @Environment(Session.self) private var session
  @State private var list: RemindersList
  /// How many were dealt with here, for the tap that's felt.
  @State private var dealt = 0

  /// The choice of what the Updates page shows.
  private let parts: ViewTabs<UpdatesPage.Part>

  init(hub: ScreenHub, parts: ViewTabs<UpdatesPage.Part>) {
    _list = State(initialValue: RemindersList(hub))
    self.parts = parts
  }

  var body: some View {
    List {
      if let page = list.shown {
        missed(page.missed)
        ForEach(page.days) { DayLine(day: $0, done: done).pageRow() }
        if page.missed.isEmpty, page.days.isEmpty {
          if list.kinds.isEmpty {
            EmptyPage(
              title: "Nothing to remind you of this week.",
              text: "Reminders of tasks and routines show up here.")
          } else {
            EmptyPage(title: "No reminders of this kind this week.")
          }
        }
        Color.clear.frame(height: 24).pageRow().accessibilityHidden(true)
      }
    }
    .page()
    .animation(.snappy, value: list.shown)
    .header(
      String(localized: "Updates"), below: AnyView(
        VStack(spacing: 0) {
          parts
          if let kinds = list.shown?.kinds, !kinds.isEmpty {
            KindFilter(kinds: kinds, toggle: list.toggle)
          }
        })
    ) { Glyph(.bell, 30).foregroundStyle(Tone.mutedForeground) }
    .sensoryFeedback(.success, trigger: dealt)
    .sensoryFeedback(.selection, trigger: list.kinds)
    .task(id: list.kinds) { await list.run() }
    .task { session.tick() }
    // One that comes due moves up to the missed ones.
    .task(id: list.shown?.nextChangeAt) {
      guard let at = list.shown?.nextChangeAt else { return }
      let wait = at / 1000 - Date.now.timeIntervalSince1970 + 1
      if wait > 0 { try? await Task.sleep(for: .seconds(wait)) }
      if !Task.isCancelled { session.tick() }
    }
  }

  private func done(_ reminder: RemindersPage.Reminder) {
    dealt += 1
    session.done(reminder)
  }

  @ViewBuilder private func missed(_ all: [RemindersPage.Missed]) -> some View {
    let new = all.filter { !$0.seen }
    if !new.isEmpty {
      HStack(alignment: .top, spacing: 8) {
        MissedCount(count: all.count)
        Spacer(minLength: 0)
        Button { session.seen(new) } label: {
          HStack(spacing: 6) {
            Glyph(.allSeen, 16)
            Text("All seen").type(Typography.bodyMedium)
          }
          .foregroundStyle(Tone.primaryText)
          .padding(.horizontal, 8)
          .frame(minHeight: 44)
          .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Mark all as seen")
        .accessibilityIdentifier("all seen")
      }
      .padding(.leading, 12).padding(.trailing, 8).padding(.top, 12)
      .pageRow()
    }
    ForEach(all) { one in
      MissedLine(missed: one, done: done) {
        // Beside the first when there's no line above them.
        if new.isEmpty, one.id == all.first?.id { MissedCount(count: all.count) }
      }
    }
  }
}

/// Which kinds show: a chosen one with a cross, the others with how many they are.
private struct KindFilter: View {
  let kinds: [RemindersPage.Chip]
  let toggle: (RemindersPage.Kind) -> Void

  var body: some View {
    ScrollView(.horizontal) {
      HStack(spacing: 6) {
        ForEach(kinds) { chip in
          let (name, icon) = Self.says(chip.kind)
          Button { toggle(chip.kind) } label: {
            HStack(spacing: 6) {
              Glyph(icon, 16)
              Text(name).type(Typography.body)
              if chip.on {
                Glyph(.close, 14).foregroundStyle(Tone.mutedForeground)
              } else {
                Text(verbatim: "\(chip.count)").type(Typography.meta)
                  .foregroundStyle(Tone.mutedForeground)
              }
            }
            .foregroundStyle(chip.on ? Tone.foreground : Tone.mutedForeground)
            .padding(.horizontal, 12)
            .frame(minHeight: 32)
            .background(chip.on ? Tone.accent : Tone.fillQuiet, in: .capsule)
            // 44 to the finger.
            .padding(.vertical, 6)
            .contentShape(.rect)
          }
          .buttonStyle(.plain)
          .accessibilityLabel(name)
          .accessibilityValue("\(chip.count)")
          .accessibilityAddTraits(chip.on ? .isSelected : [])
          .accessibilityIdentifier("kind \(chip.kind.rawValue)")
        }
      }
      .padding(.horizontal, 16)
    }
    .scrollIndicators(.hidden)
    .accessibilityElement(children: .contain)
    .accessibilityLabel("Filter reminders")
  }

  private static func says(_ kind: RemindersPage.Kind) -> (String, Icon) {
    switch kind {
    case .task: (String(localized: "Tasks"), .completed)
    case .repeat: (String(localized: "Repeating"), .repeats)
    case .habit: (String(localized: "Routines"), .routines)
    }
  }
}

/// The dates' column.
private let dates: CGFloat = 44

private struct MissedCount: View {
  let count: Int

  var body: some View {
    VStack(spacing: 0) {
      Text("Missed").type(Typography.label).lineLimit(1).minimumScaleFactor(0.6)
      Text(verbatim: "\(count)").type(Typography.section)
    }
    .foregroundStyle(Tone.primaryText)
    .frame(width: dates)
    .padding(.top, 6)
    .accessibilityElement(children: .combine)
    .accessibilityAddTraits(.isHeader)
  }
}

/// A missed one: its box with a dot until it's seen, its name, when it was and what for.
private struct MissedLine<Count: View>: View {
  @Environment(Session.self) private var session
  @Environment(OpenCard.self) private var card
  @Environment(OpenRoutine.self) private var routine
  let missed: RemindersPage.Missed
  let done: (RemindersPage.Reminder) -> Void
  @ViewBuilder let count: Count

  private var one: RemindersPage.Reminder { missed.last }

  var body: some View {
    let when = missed.today ? Words.time(one.time) : Words.weekday(one.date)
    let about =
      missed.occs.count > 1
      ? String(
        localized: "Missed \(missed.occs.map(Words.weekday).joined(separator: ", "))")
      : Words.reminder(one.note)
    HStack(alignment: .top, spacing: 8) {
      ZStack(alignment: .top) { count }.frame(width: dates)
      HStack(alignment: .top, spacing: 0) {
        DoneBox(reminder: one, new: !missed.seen, done: done)
        Button(action: open) {
          VStack(alignment: .leading, spacing: 0) {
            Text(Words.name(one.subject?.title ?? "")).type(Typography.rowTitle)
              .foregroundStyle(Tone.foreground).lineLimit(2)
              .multilineTextAlignment(.leading)
            HStack(spacing: 0) {
              Text(when).foregroundStyle(missed.seen ? Tone.mutedForeground : Tone.primaryText)
                .layoutPriority(1)
              Text(verbatim: " · " + Words.placed(about, one)).foregroundStyle(Tone.mutedForeground)
            }
            .type(Typography.xs).lineLimit(1)
          }
          .padding(.leading, 8)
          .padding(.vertical, 6)
          .frame(maxWidth: .infinity, alignment: .leading)
          .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .accessibilityValue(missed.seen ? "" : String(localized: "New"))
        .accessibilityIdentifier("missed \(one.subject?.title ?? "")")
        HeldMenu {
          if !missed.seen { seen }
          if one.snoozable { snooze }
          Button(action: open) {
            Label { Text("open.it") } icon: { Icon.chevronRight.image() }
          }
        } label: {
          Glyph(.more, 18).foregroundStyle(Tone.mutedForeground)
            .frame(width: 44, height: 44).contentShape(.rect)
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Reminder actions")
        .accessibilityIdentifier("actions \(one.subject?.title ?? "")")
      }
    }
    .frame(minHeight: 48, alignment: .top)
    .padding(.leading, 12).padding(.trailing, 4)
    .swipeActions(edge: .trailing) {
      if !missed.seen { seen.tint(Tone.primary) }
      if one.snoozable { snooze.tint(Tone.neutralSolid) }
    }
    .pageRow()
  }

  private var seen: some View {
    Button { session.seen([missed]) } label: {
      Label { Text("Seen") } icon: { Icon.seen.image() }
    }
  }

  private var snooze: some View {
    Button { session.snooze(one) } label: {
      Label { Text("Snooze 15 min") } icon: { Icon.snooze.image() }
    }
  }

  private func open() {
    if one.habit { routine.open(one.id) } else { card.task = .init(id: one.id) }
  }
}

/// A coming day: its weekday and date, on today the time it is, then its reminders.
private struct DayLine: View {
  let day: RemindersPage.Day
  let done: (RemindersPage.Reminder) -> Void
  @ScaledMetric(relativeTo: .body) private var circle = 32.0

  var body: some View {
    let date = Words.date(day.date)
    HStack(alignment: .top, spacing: 8) {
      VStack(spacing: 0) {
        Text(Words.weekday(day.date)).type(Typography.label).foregroundStyle(Tone.mutedForeground)
        Text(date, format: .dateTime.day()).type(Typography.section)
          .foregroundStyle(day.today ? Tone.background : Tone.foreground)
          .frame(width: circle, height: circle)
          .background(day.today ? Tone.today : .clear, in: .circle)
      }
      .frame(width: dates)
      .padding(.top, 6)
      .accessibilityElement(children: .ignore)
      .accessibilityLabel(Text(date, format: .dateTime.weekday(.wide).day().month(.wide)))
      .accessibilityAddTraits(.isHeader)
      VStack(spacing: 0) {
        if day.today { NowLine() }
        // A routine can remind more than once a day.
        ForEach(day.reminders, id: \.self) { ComingLine(reminder: $0, done: done) }
      }
    }
    .padding(.leading, 12).padding(.trailing, 8).padding(.top, 12)
  }
}

private struct NowLine: View {
  var body: some View {
    TimelineView(.everyMinute) { at in
      HStack(spacing: 8) {
        Circle().fill(Tone.today).frame(width: 8, height: 8)
        Text("Now · \(Words.time(Words.clock(at.date)))").type(Typography.label)
          .foregroundStyle(Tone.today).fixedSize()
        Capsule().fill(Tone.today.opacity(0.4)).frame(height: 2)
      }
    }
    .padding(.vertical, 6)
    .accessibilityElement(children: .combine)
  }
}

/// A coming one: its time, its box, its name, what for and its list.
private struct ComingLine: View {
  @Environment(OpenCard.self) private var card
  @Environment(OpenRoutine.self) private var routine
  let reminder: RemindersPage.Reminder
  let done: (RemindersPage.Reminder) -> Void
  @ScaledMetric(relativeTo: .body) private var scale = 1.0

  /// Wide enough for the longest time, so the boxes stand under one another.
  private var times: CGFloat { (Words.time("13:00").contains("13") ? 44 : 64) * scale }

  var body: some View {
    HStack(spacing: 0) {
      Text(Words.time(reminder.time)).type(Typography.body).foregroundStyle(Tone.mutedForeground)
        .lineLimit(1).fixedSize()
        .frame(minWidth: times, alignment: .leading)
      DoneBox(reminder: reminder, done: done)
      Button {
        if reminder.habit { routine.open(reminder.id) } else { card.task = .init(id: reminder.id) }
      } label: {
        HStack(spacing: 8) {
          VStack(alignment: .leading, spacing: 0) {
            Text(Words.name(reminder.subject?.title ?? "")).type(Typography.rowTitle)
              .foregroundStyle(Tone.foreground)
            HStack(spacing: 6) {
              mark
              Text(Words.placed(Words.reminder(reminder.note), reminder)).type(Typography.xs)
                .foregroundStyle(Tone.mutedForeground)
            }
          }
          .lineLimit(1)
          Spacer(minLength: 0)
          Glyph(.chevronRight, 16).foregroundStyle(Tone.subtleForeground).accessibilityHidden(true)
        }
        .padding(.horizontal, 8)
        .padding(.vertical, 6)
        .contentShape(.rect)
      }
      .buttonStyle(.plain)
      .accessibilityIdentifier("coming \(reminder.subject?.title ?? "")")
    }
    .frame(minHeight: 48)
  }

  @ViewBuilder private var mark: some View {
    let of = reminder.subject
    if reminder.habit {
      if let icon = of?.icon {
        ListIconView(icon: .init(stored: icon), color: RoutineInk(of?.color).icon, size: 14)
      } else {
        Glyph(.routines, 14).foregroundStyle(Tone.mutedForeground)
      }
    } else if let icon = reminder.mark {
      ListIconView(icon: icon, color: Tone.list(of?.color, inbox: of?.inbox == true), size: 14)
    }
  }
}

/// The box that deals with it, where there is one; a dot on it, or in its place, while it's new.
private struct DoneBox: View {
  let reminder: RemindersPage.Reminder
  var new = false
  let done: (RemindersPage.Reminder) -> Void

  var body: some View {
    let name = Words.name(reminder.subject?.title ?? "")
    ZStack {
      if reminder.checkable {
        Button { done(reminder) } label: {
          Group {
            if reminder.habit {
              RoutineCheck(kind: .build, done: false, fraction: 0, ink: .init(reminder.subject?.color))
            } else {
              TaskBox(done: false, priority: 0)
            }
          }
          .frame(width: 28, height: 28)
          // 44 to the finger, without moving the row.
          .padding(8).contentShape(.rect).padding(-8)
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Mark \(name) done")
        .accessibilityIdentifier("deal \(name)")
      }
    }
    .frame(width: 28, height: 28)
    .overlay(alignment: .topTrailing) {
      if new {
        Circle().fill(Tone.primary).frame(width: 8, height: 8)
          .padding(1).background(Tone.background, in: .circle)
          .allowsHitTesting(false).accessibilityHidden(true)
      }
    }
  }
}
