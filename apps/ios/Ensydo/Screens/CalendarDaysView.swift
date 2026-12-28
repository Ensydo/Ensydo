import EnsydoKit
import SwiftUI

/// Days beside each other by the hour (Android's DaysGrid): what has no time on top, the rest where
/// its time is. A swipe turns to the days before and after; an empty hour adds a task there.
struct CalendarDaysView: View {
  let hub: ScreenHub
  let count: Int
  let tabs: AnyView
  @Environment(Session.self) private var session
  @Environment(\.layoutDirection) private var direction
  @Environment(\.accessibilityReduceMotion) private var still
  @State private var page: Turning<CalendarDays>
  /// The first day; nil: today, also after midnight.
  @State private var from: String?
  /// Which way the page last turned: 1 on, -1 back.
  @State private var turn = 1
  @State private var at: ScrollPosition
  @State private var spot: Spot?
  @Environment(OpenCard.self) private var card
  @ScaledMetric(relativeTo: .caption2) private var gutter = 46.0
  @ScaledMetric(relativeTo: .caption2) private var chip = 16.0

  /// Where a new task goes.
  private struct Spot: Identifiable, Hashable {
    let date: String
    let minute: Int?
    var id: Self { self }
  }

  /// An hour's height.
  private static let hour: CGFloat = 48
  /// Room at the right edge.
  private static let edge: CGFloat = 4
  /// The most lines without a time before "+2".
  private static let lines = 3

  private var line: Color { Tone.border.opacity(0.8) }

  init(hub: ScreenHub, count: Int, tabs: AnyView) {
    self.hub = hub
    self.count = count
    self.tabs = tabs
    _page = State(initialValue: Turning(hub))
    // It opens an hour and a half before now.
    let now = Self.minute(.now)
    _at = State(
      initialValue: ScrollPosition(
        idType: Int.self, y: max(0, Self.hour * CGFloat(now - 90) / 60 - 10)))
  }

  private static func minute(_ date: Date) -> Int {
    let c = Calendar.current.dateComponents([.hour, .minute], from: date)
    return (c.hour ?? 0) * 60 + (c.minute ?? 0)
  }

  private var name: String {
    guard let days = page.shown?.days, let first = days.first, let last = days.last,
      first.date < last.date
    else { return String(localized: "Calendar") }
    return (Words.date(first.date)..<Words.date(last.date)).formatted(
      .interval.day().month(.abbreviated).locale(Formats.shared.locale))
  }

  var body: some View {
    VStack(spacing: 0) {
      ZStack(alignment: .top) {
        if let shown = page.shown {
          top(shown).id(shown.from).transition(turned)
        }
      }
      .padding(.leading, gutter).padding(.trailing, Self.edge)
      .clipped()
      ScrollView {
        HStack(spacing: 0) {
          hours.frame(width: gutter)
          ZStack(alignment: .topLeading) {
            grid
            if let shown = page.shown {
              columns(shown).id(shown.from).transition(turned)
            }
          }
          .clipped()
          .padding(.trailing, Self.edge)
        }
        .frame(height: Self.hour * 24)
      }
      .scrollPosition($at)
      .accessibilityIdentifier("hours")
    }
    .simultaneousGesture(swipe)
    .animation(.snappy, value: page.shown?.from)
    .background(Tone.background.ignoresSafeArea())
    .header(name, root: true, fixed: true, tools: tools, staying: tabs) {
      Glyph(.calendarRange, 30).foregroundStyle(Tone.red)
    }
    .addButton(from: .calendar(date: day, minute: nil)) { _ in }
    .task(id: from) { await page.run(.calendarDays(from: from, count: count)) }
    .task(id: page.shown?.nextDayAt) {
      guard let at = page.shown?.nextDayAt else { return }
      let left = Double(at) / 1000 + 1 - Date.now.timeIntervalSince1970
      try? await Task.sleep(for: .seconds(max(left, 1)))
      if !Task.isCancelled { session.tick() }
    }
    .sheet(item: $spot) {
      AddSheet(from: .calendar(date: $0.date, minute: $0.minute), session: session) { _ in }
    }
  }

  /// Where the plus adds: today while it's shown, else the first day.
  private var day: String {
    guard let shown = page.shown else { return Words.iso(.now) }
    return shown.days.contains { $0.today } ? shown.today : shown.from
  }

  // MARK: - Turning

  private var turned: AnyTransition {
    still ? .opacity : .push(from: turn > 0 ? .trailing : .leading)
  }

  @ViewBuilder private var tools: some View {
    if let shown = page.shown, !shown.days.contains(where: \.today) {
      Button("Today") {
        turn = shown.from < shown.today ? 1 : -1
        from = nil
      }
      .type(Typography.label).foregroundStyle(Tone.primaryText)
      .buttonStyle(.plain)
      .frame(minWidth: 44, minHeight: 44)
      .padding(.horizontal, 4)
      .accessibilityLabel("Go to today")
    }
  }

  private func go(_ way: Int) {
    guard let shown = page.shown else { return }
    turn = way
    from = way > 0 ? shown.next : shown.prev
  }

  private var swipe: some Gesture {
    DragGesture(minimumDistance: 24).onEnded { drag in
      let x = drag.predictedEndTranslation.width
      guard abs(x) > 90, abs(drag.translation.width) > 1.5 * abs(drag.translation.height)
      else { return }
      go((x < 0) == (direction == .leftToRight) ? 1 : -1)
    }
  }

  // MARK: - The days' names and what has no time

  private func top(_ shown: CalendarDays) -> some View {
    VStack(spacing: 0) {
      HStack(spacing: 0) { ForEach(shown.days) { head($0) } }
      untimed(shown)
    }
  }

  private func head(_ day: CalendarDays.Day) -> some View {
    VStack(spacing: 0) {
      Text(Words.weekday(day.weekday)).type(Typography.micro)
        .foregroundStyle(day.today ? Tone.today : Tone.mutedForeground)
      Text(day.day, format: .number).type(Typography.rowMedium)
        .foregroundStyle(day.today ? Tone.background : Tone.foreground)
        .frame(minWidth: 26, minHeight: 26)
        .background(day.today ? Tone.today : .clear, in: .circle)
    }
    .lineLimit(1)
    .frame(maxWidth: .infinity)
    .padding(.vertical, 4)
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(full(day))
    .accessibilityAddTraits(day.today ? [.isHeader, .isSelected] : .isHeader)
    .accessibilityAction(named: "Next days") { go(1) }
    .accessibilityAction(named: "Previous days") { go(-1) }
  }

  private func full(_ day: CalendarDays.Day) -> String {
    Words.date(day.date).formatted(.dateTime.weekday(.wide).day().month(.wide))
  }

  private func untimed(_ shown: CalendarDays) -> some View {
    let bars = CGFloat((shown.bars.map(\.line).max() ?? -1) + 1) * chip
    return HStack(alignment: .top, spacing: 0) {
      ForEach(shown.days) { day in
        let fits = day.untimed.count > Self.lines ? Self.lines - 1 : day.untimed.count
        VStack(alignment: .leading, spacing: 1) {
          ForEach(day.untimed.prefix(fits)) { item in
            opens(item, on: day) { MonthChip(title: item.title, look: .init(item)) }
              .frame(height: chip - 1)
          }
          if day.untimed.count > fits {
            Button { card.day = .init(id: day.date) } label: {
              Text("+\(day.untimed.count - fits)").type(Typography.chip)
                .foregroundStyle(Tone.mutedForeground)
                .frame(maxWidth: .infinity, minHeight: chip - 1, alignment: .leading)
                .padding(.leading, 3).contentShape(.rect)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("\(day.untimed.count - fits) more")
          }
        }
        .padding(.horizontal, 1).padding(.vertical, 2)
        .frame(maxWidth: .infinity, minHeight: 24, maxHeight: .infinity, alignment: .top)
        .background {
          Button { spot = Spot(date: day.date, minute: nil) } label: {
            Color.clear.contentShape(.rect)
          }
          .buttonStyle(.plain)
          .accessibilityLabel("Add a task on \(full(day))")
          .accessibilityIdentifier("all day \(day.date)")
        }
      }
    }
    .padding(.top, bars)
    .fixedSize(horizontal: false, vertical: true)
    .overlay {
      GeometryReader { room in
        let wide = room.size.width / CGFloat(max(shown.days.count, 1))
        ForEach(shown.bars) { bar in
          opens(bar.taskId, else: { card.event = .init(id: bar.key) }) {
            MonthChip(
              title: bar.title, look: .init(bar), leading: !bar.cutStart, trailing: !bar.cutEnd)
          }
          .frame(width: max(0, wide * CGFloat(bar.end - bar.start + 1) - 2), height: chip - 1)
          .offset(x: wide * CGFloat(bar.start) + 1, y: chip * CGFloat(bar.line))
        }
      }
    }
    .padding(.bottom, 4)
  }

  // MARK: - The hours

  private var hours: some View {
    ZStack(alignment: .topTrailing) {
      Color.clear
      ForEach(1..<24, id: \.self) { h in
        Text(Words.hour(h)).type(Typography.micro).foregroundStyle(Tone.mutedForeground)
          .lineLimit(1).minimumScaleFactor(0.7)
          .frame(height: 14)
          .offset(y: Self.hour * CGFloat(h) - 7)
      }
    }
    .padding(.trailing, 6)
    .accessibilityHidden(true)
  }

  /// Thin lines, as the month's.
  private var grid: some View {
    Canvas { draw, size in
      for h in 1..<24 {
        let y = Self.hour * CGFloat(h)
        draw.fill(Path(CGRect(x: 0, y: y, width: size.width, height: 1)), with: .color(line))
      }
      for i in 0..<count {
        let x = size.width * CGFloat(i) / CGFloat(count)
        draw.fill(Path(CGRect(x: x, y: 0, width: 1, height: size.height)), with: .color(line))
      }
    }
    .accessibilityHidden(true)
  }

  private func columns(_ shown: CalendarDays) -> some View {
    HStack(spacing: 0) {
      ForEach(shown.days) { day in
        GeometryReader { room in
          ZStack(alignment: .topLeading) {
            Color.clear.contentShape(.rect)
              .onTapGesture { spot = Spot(date: day.date, minute: Int($0.y / Self.hour * 60)) }
              .accessibilityHidden(true)
            // Under the blocks, so nothing at this minute is struck through.
            if day.today { NowLine(hour: Self.hour) }
            ForEach(day.blocks) { block($0, on: day, wide: room.size.width) }
          }
        }
      }
    }
  }

  private func block(_ b: CalendarDays.Block, on day: CalendarDays.Day, wide: CGFloat) -> some View {
    let look = ChipLook(b.item)
    let own = wide / CGFloat(max(b.columns, 1))
    let shape = RoundedRectangle(cornerRadius: 3)
    return opens(b.item, on: day) {
      HStack(alignment: .top, spacing: 2) {
        if let icon = look.icon { Glyph(icon, 9).padding(.top, 3) }
        Text(b.item.title.isEmpty ? String(localized: "Untitled") : b.item.title)
          .type(Typography.chip).strikethrough(look.done)
      }
      .foregroundStyle(look.ink)
      .padding(.horizontal, 4).padding(.vertical, b.point ? 0 : 2)
      .frame(
        maxWidth: .infinity, maxHeight: .infinity, alignment: b.point ? .leading : .topLeading)
      .background(look.fill, in: shape)
      .overlay {
        if let ring = look.ring {
          shape.strokeBorder(ring, style: .init(lineWidth: 1, dash: look.dashed ? [2, 2] : []))
        }
      }
      .clipShape(shape)
      .opacity(look.done ? 0.55 : 1)
      .contentShape(.rect)
    }
    .accessibilityLabel(b.item.title.isEmpty ? String(localized: "Untitled") : b.item.title)
    .accessibilityValue(
      [Words.time(b.from), b.to.map(Words.time)].compactMap { $0 }.joined(separator: " – "))
    .frame(
      width: max(0, own - 2),
      height: max(chip, b.point ? 0 : Self.hour * CGFloat(b.end - b.start) / 60)
    )
    .offset(x: own * CGFloat(b.column) + 1, y: Self.hour * CGFloat(b.start) / 60)
  }

  // MARK: - Opening

  private func opens(
    _ item: CalendarMonth.Item, on day: CalendarDays.Day, @ViewBuilder label: () -> some View
  ) -> some View {
    opens(
      item.taskId,
      else: {
        if item.kind == .event { card.event = .init(id: item.key) } else { card.day = .init(id: day.date) }
      }, label: label)
  }

  /// A task opens its card; an event, its sheet.
  private func opens(
    _ task: String?, else other: @escaping () -> Void, @ViewBuilder label: () -> some View
  ) -> some View {
    Opener(task: task, other: other, label: label())
  }
}

private struct Opener<Label: View>: View {
  let task: String?
  let other: () -> Void
  let label: Label
  @Environment(OpenCard.self) private var card

  var body: some View {
    Button { if let task { card.task = .init(id: task) } else { other() } } label: { label }
      .buttonStyle(.plain)
  }
}

/// Where the day is now.
private struct NowLine: View {
  let hour: CGFloat

  var body: some View {
    TimelineView(.everyMinute) { time in
      let c = Calendar.current.dateComponents([.hour, .minute], from: time.date)
      let y = hour * (CGFloat(c.hour ?? 0) + CGFloat(c.minute ?? 0) / 60)
      Rectangle().fill(Tone.today).frame(height: 2)
        .overlay(alignment: .leading) {
          Circle().fill(Tone.today).frame(width: 8, height: 8).offset(x: -4)
        }
        .offset(y: y - 1)
    }
    .allowsHitTesting(false)
    .accessibilityHidden(true)
  }
}
