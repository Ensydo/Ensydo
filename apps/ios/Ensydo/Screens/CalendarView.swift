import EnsydoKit
import SwiftUI
import UniformTypeIdentifiers

/// The calendar's month: every day's tasks, deadlines and events; a tap on a day opens it.
struct CalendarView: View {
  @Environment(Session.self) private var session
  @Environment(\.layoutDirection) private var direction
  @Environment(\.accessibilityReduceMotion) private var still
  @State private var page: Turning<CalendarMonth>
  /// `2026-12`; nil: this one, also after midnight on the last.
  @State private var month: String?
  @Environment(OpenCard.self) private var card
  @Environment(Planning.self) private var planning: Planning?
  /// A task is being dragged: no swipe to another month.
  @State private var holding = false
  /// Where the plus was let go.
  @State private var spot: AddedFrom?
  /// Which way the page last turned: 1 on, -1 back.
  @State private var turn = 1
  private let hub: ScreenHub
  /// Upcoming's switch between its views, when it's one of them.
  private let tabs: AnyView?

  init(hub: ScreenHub, tabs: AnyView? = nil) {
    self.hub = hub
    self.tabs = tabs
    _page = State(initialValue: Turning(hub))
  }

  /// This one until the page is there: what's under its name doesn't move then.
  private var shownMonth: String { page.shown?.month ?? String(Words.iso(.now).prefix(7)) }

  var body: some View {
    VStack(spacing: 0) {
      if let shown = page.shown {
        MonthWeeks(month: shown) { card.day = .init(id: $0) } move: {
          session.schedule($0, keepingItsTimeOn: $1)
          await page.written()
        } holds: { holding = $0 } adds: { spot = .calendar(date: $0, minute: nil) }
          .id(shown.month)
          .transition(still ? .opacity : .push(from: turn > 0 ? .trailing : .leading))
          .contentShape(.rect)
          .gesture(swipe(shown))
          .accessibilityAction(named: "Previous month") { go(to: shown.prev, shown, -1) }
          .accessibilityAction(named: "Next month") { go(to: shown.next, shown, 1) }
      } else {
        Spacer(minLength: 0)
      }
    }
    .clipped()
    .animation(.snappy, value: page.shown?.month)
    .background(Tone.background.ignoresSafeArea())
    .header(
      Words.month(of: shownMonth + "-01"), about: String(shownMonth.prefix(4)), root: tabs != nil,
      pulls: false, tools: tools, staying: tabs
    ) {
      Glyph(tabs == nil ? .calendar : .calendarRange, 30).foregroundStyle(Tone.view("upcoming"))
    }
    .addButton(from: .calendar(date: day, minute: nil), over: true, spot: $spot) { _ in }
    .keys([.later, .earlier]) { act, _ in
      guard let shown = page.shown else { return }
      go(to: act == .later ? shown.next : shown.prev, shown, act == .later ? 1 : -1)
    }
    .task(id: month) { [month] in await page.run(.calendar(month: month)) }
    .task(id: page.shown?.nextDayAt) {
      guard let at = page.shown?.nextDayAt else { return }
      let left = Double(at) / 1000 + 1 - Date.now.timeIntervalSince1970
      try? await Task.sleep(for: .seconds(max(left, 1)))
      if !Task.isCancelled { session.tick() }
    }
  }

  /// Where the plus adds: today in its month, else the month's first day.
  private var day: String {
    guard let shown = page.shown, shown.month != shown.thisMonth else { return Words.iso(.now) }
    return shown.month + "-01"
  }

  /// There from the first frame, so that the header stays as it is from one view to the next.
  private var tools: some View {
    HStack(spacing: 0) {
      TodayButton(there: page.shown.map { $0.month == $0.thisMonth } ?? true) {
        guard let shown = page.shown else { return }
        turn = shown.month < shown.thisMonth ? 1 : -1
        month = nil
      }
      // Beside Upcoming's search there's room for the swipe only.
      if tabs == nil, let shown = page.shown {
        step(.chevronLeft, "Previous month") { go(to: shown.prev, shown, -1) }
        step(.chevronRight, "Next month") { go(to: shown.next, shown, 1) }
      }
      CalendarMenu(hub: hub, planning: planning)
    }
  }

  private func step(_ icon: Icon, _ name: LocalizedStringKey, _ action: @escaping () -> Void) -> some View {
    Button(action: action) {
      Glyph(icon, 20).foregroundStyle(Tone.mutedForeground)
        .flipsForRightToLeftLayoutDirection(true)
        .frame(width: 44, height: 44).contentShape(.rect)
    }
    .buttonStyle(.plain)
    .accessibilityLabel(name)
  }

  private func go(to next: String, _ shown: CalendarMonth, _ way: Int) {
    turn = way
    month = next == shown.thisMonth ? nil : next
  }

  private func swipe(_ shown: CalendarMonth) -> some Gesture {
    DragGesture(minimumDistance: 24).onEnded { drag in
      let x = drag.predictedEndTranslation.width
      guard !holding, abs(x) > 90, abs(x) > 1.5 * abs(drag.translation.height) else { return }
      let on = (x < 0) == (direction == .leftToRight)
      go(to: on ? shown.next : shown.prev, shown, on ? 1 : -1)
    }
  }
}

/// Back to today, whose date it shows; faint while today is there.
struct TodayButton: View {
  let there: Bool
  let action: () -> Void

  var body: some View {
    Button(action: action) {
      Glyph(.calendarBlank, 22)
        .overlay(alignment: .bottom) {
          // Part of the icon: as large whatever the text size.
          Text(Date.now, format: .dateTime.day())
            .font(.system(size: Typography.todayIcon.size, weight: Typography.todayIcon.weight))
            .padding(.bottom, 3.5)
        }
        .foregroundStyle(Tone.foreground)
        .frame(width: 44, height: 44).contentShape(.rect)
    }
    .buttonStyle(.plain)
    .disabled(there)
    .accessibilityLabel("Go to today")
  }
}

/// A month's weeks, all as tall as each other, with thin lines between the days: the one place
/// that has them (DESIGN.md). A task held is dragged to another day, where it keeps its time.
struct MonthWeeks: View {
  let month: CalendarMonth
  let open: (String) -> Void
  /// A task's id and the day it was dragged to; returns once the month has it.
  let move: (String, String) async -> Void
  let holds: (Bool) -> Void
  /// The plus was let go on a day.
  let adds: (String) -> Void
  /// The day the plus is over.
  @State private var over: String?
  @State private var held: Held?

  private struct Held: Equatable {
    let item: CalendarMonth.Item
    let from: String
    var to: String?
    var loose = false
    var moved: Bool { to != nil && to != from }
  }

  @ScaledMetric(relativeTo: .caption2) private var head = 22.0
  @ScaledMetric(relativeTo: .caption2) private var chip = 16.0

  @Environment(\.layoutDirection) private var direction

  private var line: Color { Tone.border.opacity(0.8) }

  var body: some View {
    VStack(spacing: 0) {
      HStack(spacing: 0) {
        ForEach(month.weekdays, id: \.self) { day in
          Text(Words.weekday(day).prefix(2)).type(Typography.micro)
            .foregroundStyle(Tone.mutedForeground)
            .frame(maxWidth: .infinity)
        }
      }
      .padding(.vertical, 4)
      .accessibilityHidden(true)
      GeometryReader { room in weeks(room.size) }
    }
    // Another month came in the middle of a drag, as at midnight.
    .onDisappear { if held != nil { holds(false) } }
  }

  private func weeks(_ size: CGSize) -> some View {
    let tall = size.height / CGFloat(max(month.weeks.count, 1))
    let wide = size.width / 7
    return VStack(spacing: 0) {
      ForEach(month.weeks) { week in
        self.week(week, wide: wide, tall: tall)
          .overlay(alignment: .top) { line.frame(height: 1) }
      }
    }
    .gesture(Hold(space: "weeks") { phase, at, _ in drag(phase, at, size) })
    .coordinateSpace(.named("weeks"))
    .onDrop(of: [.text], delegate: plus(size))
    .sensoryFeedback(trigger: over) { $1 == nil ? nil : .selection }
    .sensoryFeedback(trigger: held) { old, new in
      new?.loose != false ? nil : old == nil ? .impact(weight: .medium) : .selection
    }
  }

  // @feature:tasks.add-drag-plus
  private func plus(_ size: CGSize) -> PlusDrop {
    PlusDrop { at in
      let now: String? = at.flatMap { day($0, size)?.date }
      if now != over { over = now }
    } letGo: { at in
      if let day = day(at, size) { adds(day.date) }
    }
  }

  /// A task or the plus is over it.
  private func under(_ day: CalendarMonth.Day) -> Bool {
    if over == day.date { return true }
    guard let held, held.moved else { return false }
    return held.to == day.date
  }

  private func lines(_ tall: CGFloat) -> Int { max(2, Int((tall - head - 2) / chip)) }

  /// The day at a point of the weeks; nil beside them.
  private func day(_ at: CGPoint, _ size: CGSize) -> CalendarMonth.Day? {
    guard CGRect(origin: .zero, size: size).contains(at) else { return nil }
    let week = Int(at.y / size.height * CGFloat(month.weeks.count))
    guard month.weeks.indices.contains(week) else { return nil }
    let days = month.weeks[week].days
    let column = Int(at.x / size.width * 7)
    let day = direction == .rightToLeft ? 6 - column : column
    return days.indices.contains(day) ? days[day] : nil
  }

  /// The task held: the one under the finger, or on the line beside it, so small they are.
  private func task(_ at: CGPoint, _ size: CGSize, on day: CalendarMonth.Day) -> CalendarMonth.Item? {
    let tall = size.height / CGFloat(max(month.weeks.count, 1))
    let line = (at.y.truncatingRemainder(dividingBy: tall) - head) / chip - 0.5
    return day.fit(lines(tall)).items
      .filter { $0.item.kind == .task && $0.item.taskId != nil && abs(CGFloat($0.line) - line) <= 1 }
      .min { abs(CGFloat($0.line) - line) < abs(CGFloat($1.line) - line) }?.item
  }

  // @feature:calendar.drag-move
  private func drag(_ phase: Hold.Phase, _ at: CGPoint, _ size: CGSize) {
    let day = day(at, size)
    switch phase {
    case .began:
      guard let day, let item = task(at, size, on: day) else { return }
      held = Held(item: item, from: day.date, to: day.date)
      holds(true)
    case .moved:
      if held != nil, held?.to != day?.date { held?.to = day?.date }
    case .ended, .cancelled:
      guard var now = held, !now.loose else { return }
      if phase == .cancelled { now.to = nil }
      // Still held for a moment: it's shown there until the core has it, and a hold is no tap.
      now.loose = true
      held = now
      let moved = now.moved
      Task {
        if moved, let id = now.item.taskId, let to = now.to { await move(id, to) } else {
          try? await Task.sleep(for: .milliseconds(50))
        }
        if held?.loose == true {
          held = nil
          holds(false)
        }
      }
    }
  }

  private func week(_ week: CalendarMonth.Week, wide: CGFloat, tall: CGFloat) -> some View {
    let lines = lines(tall)
    return ZStack(alignment: .topLeading) {
      HStack(spacing: 0) {
        ForEach(Array(week.days.enumerated()), id: \.element.id) { at, day in
          cell(day, week.bars.filter { $0.start <= at && at <= $0.end }, lines: lines)
            .frame(width: wide, height: tall, alignment: .top)
            .background(day.inMonth ? Color.clear : Tone.muted.opacity(0.4))
            .overlay(alignment: .leading) { if at > 0 { line.frame(width: 1) } }
        }
      }
      // A day whose last line says how many are left has no room for a bar on it.
      ForEach(week.bars.filter { bar in
        bar.line < lines && !week.days[bar.start...min(bar.end, week.days.count - 1)]
          .contains { bar.line == lines - 1 && $0.fit(lines).more > 0 }
      }) { bar in
        MonthChip(
          title: bar.title, look: .init(bar), leading: !bar.cutStart, trailing: !bar.cutEnd)
          .frame(
            width: wide * CGFloat(bar.end - bar.start + 1)
              - (bar.cutStart ? 0 : 1) - (bar.cutEnd ? 0 : 1),
            height: chip - 1)
          .padding(.leading, bar.cutStart ? 0 : 1)
          .offset(x: wide * CGFloat(bar.start), y: head + chip * CGFloat(bar.line))
          .allowsHitTesting(false)
          .accessibilityHidden(true)
      }
    }
    .frame(height: tall, alignment: .top)
    .clipped()
  }

  private func cell(_ day: CalendarMonth.Day, _ bars: [CalendarMonth.Bar], lines: Int) -> some View {
    let fit = day.fit(lines)
    return Button { if held == nil { open(day.date) } } label: {
      ZStack(alignment: .top) {
        Text(day.day, format: .number).type(Typography.microNumber)
          .foregroundStyle(
            day.today ? Tone.background : day.inMonth ? Tone.foreground : Tone.subtleForeground)
          .frame(width: head - 2, height: head - 2)
          .background(day.today ? Tone.today : .clear, in: .circle)
          .padding(.top, 1)
        ForEach(fit.items, id: \.item.id) { at in
          MonthChip(title: at.item.title, look: .init(at.item))
            .frame(height: chip - 1).padding(.horizontal, 1)
            .opacity(held?.moved == true && held?.item.key == at.item.key ? 0.35 : 1)
            .offset(y: head + chip * CGFloat(at.line))
        }
        if fit.more > 0 {
          Text("+\(fit.more)").type(Typography.chip).foregroundStyle(Tone.mutedForeground)
            .frame(maxWidth: .infinity, alignment: .leading).padding(.leading, 3)
            .frame(height: chip - 1)
            .offset(y: head + chip * CGFloat(lines - 1))
        }
        if let held, held.moved, held.to == day.date {
          MonthChip(title: held.item.title, look: .init(held.item))
            .background(Tone.background, in: .rect(cornerRadius: 2))
            .frame(height: chip - 1).padding(.horizontal, 1)
            .shadow(color: .black.opacity(0.2), radius: 4, y: 1)
            .offset(y: head)
        }
      }
      .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
      .background(under(day) ? Tone.selection : .clear)
      .contentShape(.rect)
    }
    .buttonStyle(.plain)
    .accessibilityLabel(
      Words.date(day.date).formatted(.dateTime.weekday(.wide).day().month(.wide)))
    .accessibilityValue(
      (bars.map(\.title) + day.items.map(\.title)
        + (day.more > 0 ? [String(localized: "\(day.more) more")] : [])).joined(separator: ", "))
    .accessibilityAddTraits(day.today ? .isSelected : [])
    .accessibilityIdentifier("day \(day.date)")
  }
}

/// How something in the calendar is drawn: solid in its colour; a free event, a deadline and a
/// repeat still to come lighter.
struct ChipLook {
  var fill = Color.clear
  var ink = Color.white
  var ring: Color?
  var dashed = false
  var icon: Icon?
  var done = false

  init(_ item: CalendarMonth.Item) {
    switch item.kind {
    case .deadline:
      ink = item.due ? Tone.today : Tone.mutedForeground
      icon = .deadline
    case .ghost:
      ink = Tone.mutedForeground
      ring = Tone.border
      dashed = true
      icon = .repeats
    case .event: paint(item.color, event: true, free: item.free)
    case .task: paint(item.color, event: false, free: item.free)
    }
    done = item.done
  }

  init(_ bar: CalendarMonth.Bar) { paint(bar.color, event: bar.taskId == nil, free: bar.free) }

  private mutating func paint(_ color: String?, event: Bool, free: Bool) {
    let tone = color.map { Tints.color($0) } ?? (event ? Tints.color("blue") : Tone.neutralSolid)
    if free {
      fill = tone.opacity(0.1)
      ink = tone
      ring = tone.opacity(0.4)
    } else {
      fill = tone
    }
  }
}

struct MonthChip: View {
  let title: String
  let look: ChipLook
  var leading = true
  var trailing = true

  var body: some View {
    let shape = UnevenRoundedRectangle(
      topLeadingRadius: leading ? 2 : 0, bottomLeadingRadius: leading ? 2 : 0,
      bottomTrailingRadius: trailing ? 2 : 0, topTrailingRadius: trailing ? 2 : 0)
    HStack(spacing: 2) {
      if let icon = look.icon { Glyph(icon, 9) }
      Text(title.isEmpty ? String(localized: "Untitled") : title)
        .type(look.icon == .deadline ? Typography.chipMedium : Typography.chip)
        .strikethrough(look.done)
        .lineLimit(1).truncationMode(.tail)
        .fixedSize(horizontal: false, vertical: true)
    }
    .foregroundStyle(look.ink)
    .padding(.horizontal, 2)
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
    .background(look.fill, in: shape)
    .overlay {
      if let ring = look.ring {
        shape.strokeBorder(ring, style: .init(lineWidth: 1, dash: look.dashed ? [2, 2] : []))
      }
    }
    .clipShape(shape)
    .opacity(look.done ? 0.55 : 1)
  }
}

/// A day of the calendar: what covers it, what has no time, and the rest by its time.
struct DaySheet: View {
  /// A task was tapped; the sheet closes for its card.
  let choose: (String) -> Void
  @Environment(\.dismiss) private var dismiss
  @State private var page: Turning<CalendarDays>
  @State private var from: String
  @State private var event: OpenCard.ID?
  @Environment(Session.self) private var session

  init(day: String, hub: ScreenHub, choose: @escaping (String) -> Void) {
    self.choose = choose
    _from = State(initialValue: day)
    _page = State(initialValue: Turning(hub))
  }

  var body: some View {
    let shown = page.shown
    let day = shown?.days.first
    VStack(alignment: .leading, spacing: 0) {
      HStack(spacing: 0) {
        VStack(alignment: .leading, spacing: 0) {
          Text(Words.date(day?.date ?? from).formatted(.dateTime.weekday(.wide)))
            .type(Typography.sheetTitle).foregroundStyle(Tone.foreground)
          Text(
            Words.date(day?.date ?? from).formatted(.dateTime.day().month(.wide).year())
          )
          .type(Typography.xs)
          .foregroundStyle(day?.today == true ? Tone.today : Tone.mutedForeground)
        }
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isHeader)
        Spacer(minLength: 8)
        if let shown {
          if let day { DayRingView(day: day, routines: shown.routines) }
          step(.chevronLeft, "Previous day") { from = shown.prev }
          step(.chevronRight, "Next day") { from = shown.next }
        }
      }
      .padding(.leading, 20).padding(.trailing, 8).padding(.top, 20).padding(.bottom, 8)
      ScrollView {
        LazyVStack(alignment: .leading, spacing: 0) {
          if let day {
            if day.empty {
              Text("Nothing planned.").type(Typography.body).foregroundStyle(Tone.mutedForeground)
                .padding(.horizontal, 20).padding(.vertical, 12)
            }
            ForEach(day.spans) { row($0, time: nil) }
            ForEach(day.untimed) { row($0, time: nil) }
            ForEach(day.blocks) { block in row(block.item, time: block) }
          }
        }
        .padding(.bottom, 24)
      }
    }
    .task(id: from) { [from] in await page.run(.calendarDays(from: from, count: 1)) }
    .sheet(item: $event) {
      EventSheet(key: $0.id, hub: session.hub).says().tint(Tone.primaryText)
    }
    .presentationDetents([.medium, .large])
    .presentationDragIndicator(.visible)
    .presentationBackground(Tone.card)
  }

  private func step(_ icon: Icon, _ name: LocalizedStringKey, _ action: @escaping () -> Void) -> some View {
    Button(action: action) {
      Glyph(icon, 20).foregroundStyle(Tone.mutedForeground)
        .flipsForRightToLeftLayoutDirection(true)
        .frame(width: 44, height: 44).contentShape(.rect)
    }
    .buttonStyle(.plain)
    .accessibilityLabel(name)
  }

  @ViewBuilder private func row(_ item: CalendarMonth.Item, time: CalendarDays.Block?) -> some View {
    if let task = item.taskId {
      Button {
        choose(task)
        dismiss()
      } label: {
        facts(item, time)
      }
      .buttonStyle(.plain)
    } else if item.kind == .event {
      Button { event = .init(id: item.key) } label: { facts(item, time) }
        .buttonStyle(.plain)
        .accessibilityIdentifier("event")
    } else {
      facts(item, time).accessibilityElement(children: .combine)
    }
  }

  private func facts(_ item: CalendarMonth.Item, _ time: CalendarDays.Block?) -> some View {
    let color =
      item.color.map { Tints.color($0) } ?? (item.kind == .event ? Tints.color("blue") : Tone.neutralSolid)
    return HStack(alignment: .top, spacing: 12) {
      Group {
        switch item.kind {
        case .deadline:
          Glyph(.deadline, 14).foregroundStyle(item.due ? Tone.today : Tone.mutedForeground)
        case .ghost: Glyph(.repeats, 14).foregroundStyle(Tone.mutedForeground)
        default: Capsule().fill(color).frame(width: 4)
        }
      }
      .frame(width: 16).frame(minHeight: 24)
      VStack(alignment: .leading, spacing: 0) {
        Text(item.title.isEmpty ? String(localized: "Untitled") : item.title)
          .type(Typography.rowTitle)
          .foregroundStyle(item.done || item.kind == .ghost ? Tone.mutedForeground : Tone.foreground)
          .strikethrough(item.done)
          .lineLimit(2)
        if let words = words(item, time) {
          Text(words).type(Typography.xs).foregroundStyle(Tone.mutedForeground)
        }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
    }
    .fixedSize(horizontal: false, vertical: true)
    .padding(.horizontal, 20).padding(.vertical, 6)
    .frame(minHeight: 44)
    .contentShape(.rect)
  }

  private func words(_ item: CalendarMonth.Item, _ time: CalendarDays.Block?) -> String? {
    let clock = time.map { [Words.time($0.from), $0.to.map(Words.time)].compactMap { $0 }.joined(separator: " – ") }
    let kind: String? =
      switch item.kind {
      case .deadline: String(localized: "Deadline")
      case .ghost: String(localized: "Repeats; not a task yet")
      case .event: time == nil ? String(localized: "All day") : nil
      case .task: nil
      }
    let all = [clock, kind].compactMap { $0 }
    return all.isEmpty ? nil : all.joined(separator: " · ")
  }
}
