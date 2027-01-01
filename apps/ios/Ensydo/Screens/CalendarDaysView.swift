import EnsydoKit
import SwiftUI
import UniformTypeIdentifiers

/// Days beside each other by the hour (Android's DaysGrid): what has no time on top, the rest where
/// its time is. A swipe turns to the days before and after; an empty hour adds a task there. A task
/// held is dragged to another time or day, or by its bottom edge to another end.
struct CalendarDaysView: View {
  let hub: ScreenHub
  let count: Int
  let tabs: AnyView
  @Environment(Session.self) private var session
  @Environment(\.layoutDirection) private var direction
  @Environment(\.accessibilityReduceMotion) private var still
  @Environment(\.dynamicTypeSize) private var size
  @State private var page: Turning<CalendarDays>
  /// The first day; nil: today, also after midnight.
  @State private var from: String?
  /// Which way the page last turned: 1 on, -1 back.
  @State private var turn = 1
  @State private var at: ScrollPosition
  /// Where a new task goes: an hour tapped, or where the plus was let go.
  @State private var spot: AddedFrom?
  /// The plus is over it.
  @State private var over: CalendarDrag.Place?
  @Environment(OpenCard.self) private var card
  @Environment(Planning.self) private var planning: Planning?
  @ScaledMetric(relativeTo: .caption2) private var gutter = 46.0
  @ScaledMetric(relativeTo: .caption2) private var chip = 16.0
  /// How wide the circle around a day's number is, as large as the number's own size.
  @ScaledMetric(relativeTo: .body) private var round = 26.0

  /// The task being dragged, and for a moment after it's let go.
  @State private var held: Held?
  @State private var room = Room()
  /// Two fingers are on the hours.
  @GestureState private var fingers = false
  /// They are, or were just now.
  @State private var pinched = false
  /// A finger goes sideways over the days.
  @GestureState private var slides = false
  /// It does, or did just now: where it's let go isn't tapped.
  @State private var slid = false
  /// Held near the hours' upper (-1) or lower (1) edge: they scroll.
  @State private var edge = 0

  /// A task held: where it would go is all that's drawn anew.
  private struct Held: Equatable {
    let item: CalendarMonth.Item
    let from: CalendarDrag.Place
    /// Where its block ends; nil: it has no length.
    let end: Int?
    /// By its bottom edge.
    let stretching: Bool
    /// The finger from its top, or from its bottom edge.
    let grab: CGFloat
    var to: CalendarDrag.Place
    var newEnd: Int?
    var loose = false
    var moved: Bool { stretching ? newEnd != nil && newEnd != end : to != from }
  }

  /// Where things are, in `Self.space`: read while dragging, so nothing is drawn anew for them.
  private final class Room {
    var hours = CGRect.zero
    var grid = CGRect.zero
    var start = CGPoint.zero
    var finger = CGPoint.zero
  }

  private static let space = "days"

  /// How tall an hour is.
  @State private var zoom: HourZoom
  private var hour: CGFloat { zoom.hour }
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
    let zoom = HourZoom(kept: Launch.looks)
    _zoom = State(initialValue: zoom)
    // It opens an hour and a half before now.
    let now = Self.minute(.now)
    _at = State(
      initialValue: ScrollPosition(
        idType: Int.self, y: max(0, zoom.hour * CGFloat(now - 90) / 60 - 10)))
  }

  private static func minute(_ date: Date) -> Int {
    let c = Calendar.current.dateComponents([.hour, .minute], from: date)
    return (c.hour ?? 0) * 60 + (c.minute ?? 0)
  }

  /// Several days are named by themselves, one by its month.
  private var name: String {
    guard let shown = page.shown else {
      // Not a month first that turns into the days; the line keeps its height.
      return count > 1 ? " " : Words.month(of: Words.iso(.now))
    }
    if count > 1, let first = shown.days.first, let last = shown.days.last {
      return daysSpan(first.date, last.date, locale: Formats.shared.locale)
    }
    return Words.month(of: shown.from, year: shown.from.prefix(4) != shown.today.prefix(4))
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
            if let held, held.moved, let minute = held.to.minute { ghost(held, at: minute) }
            if let over, let minute = over.minute { new(on: over.day, at: minute) }
          }
          .clipped()
          .onGeometryChange(for: CGRect.self) { $0.frame(in: .named(Self.space)) } action: {
            room.grid = $0
            if let held, !held.loose { aim() }
            if over != nil { aimPlus() }
          }
          .padding(.trailing, Self.edge)
        }
        .frame(height: hour * 24)
      }
      .scrollPosition($at)
      .simultaneousGesture(pinch)
      .onChange(of: fingers) { if !fingers { pinchEnded() } }
      .onGeometryChange(for: CGRect.self) { $0.frame(in: .named(Self.space)) } action: {
        room.hours = $0
      }
      .accessibilityIdentifier("hours")
      .overlay(alignment: .top) {
        if Launch.pinch {
          Color.clear.frame(height: 320).allowsHitTesting(false)
            .accessibilityElement().accessibilityIdentifier("hours in view")
        }
      }
    }
    .coordinateSpace(.named(Self.space))
    .onDrop(of: [.text], delegate: plus)
    .sensoryFeedback(trigger: over) { $1 == nil ? nil : .selection }
    .simultaneousGesture(swipe)
    .onChange(of: slides) { if !slides { slideEnded() } }
    .sensoryFeedback(trigger: held) { old, new in
      guard let new, !new.loose else { return nil }
      return old == nil ? .impact(weight: .medium) : .selection
    }
    .task(id: edge) { await scroll() }
    .onChange(of: page.shown) { old, new in
      guard let held else { return }
      // What's held is gone (done or deleted elsewhere), or it's other days now.
      let there = new?.days.contains {
        $0.untimed.contains { $0.key == held.item.key }
          || $0.blocks.contains { $0.item.key == held.item.key }
      }
      if held.loose || there != true || old?.from != new?.from {
        self.held = nil
        edge = 0
      }
    }
    .animation(.snappy, value: page.shown?.from)
    .background(Tone.background.ignoresSafeArea())
    .header(name, root: true, fixed: true, tools: tools, staying: tabs) {
      Glyph(.calendarRange, 30).foregroundStyle(Tone.view("upcoming"))
    }
    .addButton(from: .calendar(date: day, minute: nil), spot: $spot) { _ in }
    .task(id: from) { [from] in await page.run(.calendarDays(from: from, count: count)) }
    .task(id: page.shown?.changesAt) {
      guard let at = page.shown?.changesAt else { return }
      let left = Double(at) / 1000 + 1 - Date.now.timeIntervalSince1970
      try? await Task.sleep(for: .seconds(max(left, 1)))
      if !Task.isCancelled { session.tick() }
    }
  }

  // @feature:tasks.add-drag-plus
  private var plus: PlusDrop {
    PlusDrop { at in
      if let at {
        room.finger = at
        aimPlus()
      } else {
        over = nil
        edge = 0
      }
    } letGo: { at in
      guard let shown = page.shown else { return }
      let to = place(at, grab: 0)
      guard shown.days.indices.contains(to.day) else { return }
      spot = .calendar(date: shown.days[to.day].date, minute: to.minute, quarter: true)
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

  /// There from the first frame, so that the header stays as it is from one view to the next.
  private var tools: some View {
    HStack(spacing: 0) {
      TodayButton(there: page.shown?.days.contains(where: \.today) ?? true) {
        guard let shown = page.shown else { return }
        turn = shown.from < shown.today ? 1 : -1
        from = nil
      }
      CalendarMenu(hub: hub, planning: planning)
    }
  }

  private func go(_ way: Int) {
    guard let shown = page.shown else { return }
    turn = way
    from = way > 0 ? shown.next : shown.prev
  }

  // @feature:calendar.pinch-zoom
  private var pinch: some Gesture {
    MagnifyGesture()
      .updating($fingers) { _, down, _ in down = true }
      .onChanged { now in
        guard held == nil else { return }
        if !zoom.pinching {
          pinched = true
          zoom.begin(
            y: now.startLocation.y, scrolled: room.hours.minY - room.grid.minY)
        }
        at.scrollTo(y: zoom.pinch(by: now.magnification, tall: room.hours.height))
      }
  }

  /// Also one that iOS took away.
  private func pinchEnded() {
    guard zoom.pinching else { return }
    zoom.end()
    zoom.keep(in: Launch.looks)
    // The fingers don't leave at once: the last one turns no page.
    Task {
      try? await Task.sleep(for: .milliseconds(300))
      if !zoom.pinching { pinched = false }
    }
  }

  private var swipe: some Gesture {
    DragGesture(minimumDistance: 24)
      .updating($slides) { _, down, _ in down = true }
      .onChanged { if !slid, Self.sideways($0) { slid = true } }
      .onEnded { drag in
        slideEnded()
        let x = drag.predictedEndTranslation.width
        guard held == nil, !pinched, abs(x) > 90, Self.sideways(drag) else { return }
        go((x < 0) == (direction == .leftToRight) ? 1 : -1)
      }
  }

  private static func sideways(_ drag: DragGesture.Value) -> Bool {
    abs(drag.translation.width) > 1.5 * abs(drag.translation.height)
  }

  /// Also one that iOS took away. What's under the finger hears of its end at the same moment, so
  /// it isn't over at once.
  private func slideEnded() {
    guard slid else { return }
    Task {
      try? await Task.sleep(for: .milliseconds(300))
      if !slides { slid = false }
    }
  }

  // MARK: - The days' names and what has no time

  private func top(_ shown: CalendarDays) -> some View {
    VStack(spacing: 0) {
      HStack(alignment: .top, spacing: 0) {
        ForEach(shown.days) { day in
          VStack(spacing: 0) {
            head(day)
            DayRingView(day: day, routines: shown.routines)
            if planning?.on == true, let plan = day.plan { BookedLine(plan: plan, narrow: count > 3) }
          }
        }
      }
      untimed(shown)
    }
  }

  /// A tap on a day, or on an hour of it: the task that waits goes there, else a new one.
  private func tap(_ day: CalendarDays.Day, _ minute: Int?) {
    if slid { return }
    if planning?.tap(day.date, minute: minute, session) == true { return }
    spot = .calendar(date: day.date, minute: minute)
  }

  @ViewBuilder private func head(_ day: CalendarDays.Day) -> some View {
    if planning?.waiting != nil {
      Button { tap(day, nil) } label: { number(day).contentShape(.rect) }.buttonStyle(.plain)
        .accessibilityHidden(true)
    } else {
      number(day)
    }
  }

  private func number(_ day: CalendarDays.Day) -> some View {
    let name = Words.weekday(day.weekday)
    return VStack(spacing: 0) {
      // A week has room for a letter each at the largest sizes, rather than for "W…".
      Text(count > 3 && size.isAccessibilitySize ? String(name.prefix(1)) : name).type(Typography.micro)
        .foregroundStyle(day.today ? Tone.today : Tone.mutedForeground)
      Text(day.day, format: .number).type(Typography.rowMedium)
        .foregroundStyle(day.today ? Tone.background : Tone.foreground)
        .minimumScaleFactor(0.5)
        // Always as high as it's wide, and never wider than its day.
        .frame(maxWidth: round, maxHeight: round)
        .aspectRatio(1, contentMode: .fit)
        .fixedSize(horizontal: false, vertical: true)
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
              .opacity(dim(item))
              .modifier(Drags(item: item, space: Self.space) { phase, at, _ in
                drag(phase, at) {
                  Held(
                    item: item, from: .init(day: index(day), minute: nil), end: nil,
                    stretching: false, grab: chip / 2, to: .init(day: index(day), minute: nil))
                }
              })
              .modifier(Moves(item: item, day: day.date, block: nil))
          }
          if day.untimed.count > fits {
            Button { if !slid { card.day = .init(id: day.date) } } label: {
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
        .overlay {
          if let held, held.moved, held.to == .init(day: index(day), minute: nil) {
            RoundedRectangle(cornerRadius: 6).fill(Tone.selection)
              .overlay(alignment: .top) {
                MonthChip(title: held.item.title, look: .init(held.item))
                  .frame(height: chip - 1).padding(.horizontal, 1).padding(.top, 2)
              }
              .allowsHitTesting(false).accessibilityHidden(true)
          }
          if over == .init(day: index(day), minute: nil) {
            RoundedRectangle(cornerRadius: 6).fill(Tone.selection)
              .allowsHitTesting(false).accessibilityHidden(true)
          }
        }
        .background {
          Button { tap(day, nil) } label: {
            Color.clear.contentShape(.rect)
          }
          .buttonStyle(.plain)
          .accessibilityLabel(
            planning?.waiting == nil
              ? "Add a task on \(full(day))" : "Place on \(full(day)), all day")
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
          .offset(y: hour * CGFloat(h) - 7)
      }
    }
    .padding(.trailing, 6)
    .accessibilityHidden(true)
  }

  /// Thin lines, as the month's.
  private var grid: some View {
    Canvas { draw, size in
      for h in 1..<24 {
        let y = hour * CGFloat(h)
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
              .onTapGesture { tap(day, Int($0.y / hour * 60)) }
              .accessibilityHidden(true)
            if let planning, planning.on, let gaps = day.plan?.gaps {
              FreeStretches(
                day: day.date, name: full(day), gaps: gaps, hour: hour, planning: planning
              )
              .transition(.opacity)
            }
            // Under the blocks, so nothing at this minute is struck through.
            if day.today { NowLine(hour: hour) }
            ForEach(day.blocks) { block($0, on: day, wide: room.size.width) }
          }
        }
      }
    }
  }

  private func block(_ b: CalendarDays.Block, on day: CalendarDays.Day, wide: CGFloat) -> some View {
    let own = wide / CGFloat(max(b.columns, 1))
    let tall = height(b.start, b.point ? nil : b.end)
    return opens(b.item, on: day) {
      BlockFace(item: b.item, time: nil, low: b.point).contentShape(.rect)
    }
    .opacity(dim(b.item))
    .accessibilityLabel(b.item.title.isEmpty ? String(localized: "Untitled") : b.item.title)
    .accessibilityValue(
      [Words.time(b.from), b.to.map(Words.time)].compactMap { $0 }.joined(separator: " – "))
    .modifier(Moves(item: b.item, day: day.date, block: b))
    .frame(width: max(0, own - 2), height: tall)
    .modifier(Drags(item: b.item, space: Self.space) { phase, at, own in
      drag(phase, at) {
        let stretching = own.y >= tall - min(10, tall / 3)
        let place = CalendarDrag.Place(day: index(day), minute: b.start)
        return Held(
          item: b.item, from: place, end: b.point ? nil : b.end, stretching: stretching,
          grab: stretching ? own.y - tall : own.y, to: place)
      }
    })
    .offset(x: own * CGFloat(b.column) + 1, y: hour * CGFloat(b.start) / 60)
  }

  private func height(_ start: Int, _ end: Int?) -> CGFloat {
    max(chip, end.map { hour * CGFloat($0 - start) / 60 } ?? 0)
  }

  // MARK: - Dragging

  private func index(_ day: CalendarDays.Day) -> Int {
    page.shown?.days.firstIndex { $0.date == day.date } ?? 0
  }

  /// Faint where it was while it's shown elsewhere.
  private func dim(_ item: CalendarMonth.Item) -> Double {
    held?.item.key == item.key && held?.moved == true ? 0.35 : 1
  }

  /// Where it would go, with its new time.
  private func ghost(_ held: Held, at minute: Int) -> some View {
    let end = held.stretching ? held.newEnd : held.end.map { $0 - (held.from.minute ?? 0) + minute }
    let time = [minute, end].compactMap { $0 }.map { Words.time(CalendarDays.Block.clock($0)) }
    return GeometryReader { room in
      let wide = room.size.width / CGFloat(count)
      BlockFace(item: held.item, time: time.joined(separator: " – "), low: end == nil)
        // Its place moves softly, not the words in it: they'd cross each other.
        .transaction { $0.animation = nil }
        .background(Tone.background, in: .rect(cornerRadius: 3))
        .frame(width: max(0, wide - 2), height: height(minute, end))
        .shadow(color: .black.opacity(0.2), radius: 6, y: 2)
        .offset(
          x: wide * CGFloat(held.to.day) + 1, y: hour * CGFloat(minute) / 60)
    }
    .animation(still ? nil : .snappy(duration: 0.15), value: held)
    .allowsHitTesting(false)
    .accessibilityHidden(true)
  }

  /// Where the plus would add a task: its time.
  private func new(on day: Int, at minute: Int) -> some View {
    GeometryReader { room in
      let wide = room.size.width / CGFloat(count)
      Text(Words.time(CalendarDays.Block.clock(minute))).type(Typography.chipMedium)
        .foregroundStyle(Tone.primaryForeground)
        .lineLimit(1)
        .padding(.horizontal, 4)
        .frame(width: max(0, wide - 2), height: chip, alignment: .leading)
        .background(Tone.primary, in: .rect(cornerRadius: 3))
        .offset(x: wide * CGFloat(day) + 1, y: hour * CGFloat(minute) / 60)
    }
    .allowsHitTesting(false)
    .accessibilityHidden(true)
  }

  private func drag(_ phase: Hold.Phase, _ at: CGPoint, _ start: () -> Held) {
    switch phase {
    case .began:
      room.start = at
      room.finger = at
      held = start()
    case .moved:
      room.finger = at
      aim()
    case .ended:
      edge = 0
      drop()
    case .cancelled:
      edge = 0
      held = nil
    }
  }

  /// Where it would go with the finger where it is, once it has moved.
  private func aim() {
    guard var now = held, !now.loose else { return }
    let finger = room.finger
    if !now.moved, edge == 0,
      hypot(finger.x - room.start.x, finger.y - room.start.y) < 10
    { return }
    let y = Double(finger.y - room.grid.minY)
    if now.stretching {
      now.newEnd = CalendarDrag.end(
        y: y - Double(now.grab), start: now.from.minute ?? 0, hour: Double(hour))
    } else {
      now.to = place(finger, grab: now.grab)
    }
    if now != held { held = now }
    nearEdge(finger)
  }

  private func aimPlus() {
    let now = place(room.finger, grab: 0)
    if now != over { over = now }
    nearEdge(room.finger)
  }

  private func place(_ finger: CGPoint, grab: CGFloat) -> CalendarDrag.Place {
    CalendarDrag.place(
      x: Double(finger.x - room.grid.minX), y: Double(finger.y - room.grid.minY),
      grab: Double(grab), top: Double(room.hours.minY - room.grid.minY),
      width: Double(room.grid.width), days: count, hour: Double(hour),
      mirrored: direction == .rightToLeft)
  }

  /// Held near the hours' edges they scroll.
  private func nearEdge(_ finger: CGPoint) {
    let hours = room.hours
    // Above them is a day without a time, not further up.
    // Their frame ends over the tab bar and the plus already.
    let next = finger.y < hours.minY ? 0 : finger.y < hours.minY + 28 ? -1 : finger.y > hours.maxY - 12 ? 1 : 0
    if next != edge { edge = next }
  }

  private func scroll() async {
    while edge != 0, !Task.isCancelled {
      let y = room.hours.minY - room.grid.minY
      let to = min(max(y + 5 * CGFloat(edge), 0), max(0, room.grid.height - room.hours.height))
      if to == y { return }
      at.scrollTo(y: to)
      try? await Task.sleep(for: .milliseconds(16))
    }
  }

  // @feature:calendar.drag-move
  private func drop() {
    guard var now = held else { return }
    // Still held for a moment: it's shown there until the core has it, and a hold is no tap.
    now.loose = true
    held = now
    let moved = now.moved
    if moved, let id = now.item.taskId, let shown = page.shown,
      shown.days.indices.contains(now.to.day)
    {
      if now.stretching {
        if let end = now.newEnd { session.stretch(id, to: end) }
      } else {
        session.schedule(id, on: shown.days[now.to.day].date, minute: now.to.minute)
      }
    }
    Task {
      if moved { await page.written() } else { try? await Task.sleep(for: .milliseconds(50)) }
      if held?.loose == true { held = nil }
    }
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
    Opener(task: task, other: other, held: { held != nil || slid }, label: label())
  }
}

/// A task can be held and dragged; events, deadlines and repeats still to come can't.
private struct Drags: ViewModifier {
  let item: CalendarMonth.Item
  let space: String
  let act: (Hold.Phase, CGPoint, CGPoint) -> Void

  func body(content: Content) -> some View {
    if item.kind == .task, item.taskId != nil {
      content.gesture(Hold(space: space, act: act))
    } else {
      content
    }
  }
}

/// What a drag does, as VoiceOver's actions: each names where the task goes.
private struct Moves: ViewModifier {
  let item: CalendarMonth.Item
  let day: String
  /// Nil: it has no time.
  let block: CalendarDays.Block?
  @Environment(Session.self) private var session

  func body(content: Content) -> some View {
    if item.kind == .task, let id = item.taskId {
      content.accessibilityActions {
        let times = block.map { CalendarDrag.times(around: $0.start) } ?? [CalendarDrag.firstHour]
        ForEach(times, id: \.self) { at in
          to(Words.time(CalendarDays.Block.clock(at))) { session.schedule(id, on: day, minute: at) }
        }
        ForEach([-1, 1], id: \.self) { by in
          let date = Calendar.current.date(byAdding: .day, value: by, to: Words.date(day)) ?? .now
          to(date.formatted(.dateTime.weekday(.wide).day().month(.wide))) {
            session.schedule(id, keepingItsTimeOn: Words.iso(date))
          }
        }
        if let block {
          Button("Move to all day") {
            session.schedule(id, on: day, minute: nil)
            AccessibilityNotification.Announcement(String(localized: "Moved to all day")).post()
          }
          ForEach(CalendarDrag.ends(of: block), id: \.self) { at in
            Button("End at \(Words.time(CalendarDays.Block.clock(at)))") {
              session.stretch(id, to: at)
            }
          }
        }
      }
    } else {
      content
    }
  }

  private func to(_ name: String, _ move: @escaping () -> Void) -> some View {
    Button("Move to \(name)") {
      move()
      AccessibilityNotification.Announcement(String(localized: "Moved to \(name)")).post()
    }
  }
}

/// Something at its time.
private struct BlockFace: View {
  let item: CalendarMonth.Item
  /// Said after its title while it's dragged.
  let time: String?
  /// On one line.
  let low: Bool

  var body: some View {
    let look = ChipLook(item)
    let shape = RoundedRectangle(cornerRadius: 3)
    HStack(alignment: .top, spacing: 2) {
      if let icon = look.icon { Glyph(icon, 9).padding(.top, 3) }
      if let time { Text(time).type(Typography.chipMedium).layoutPriority(1) }
      Text(item.title.isEmpty ? String(localized: "Untitled") : item.title)
        .type(Typography.chip).strikethrough(look.done)
    }
    .foregroundStyle(look.ink)
    .padding(.horizontal, 4).padding(.vertical, low ? 0 : 2)
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: low ? .leading : .topLeading)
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

private struct Opener<Label: View>: View {
  let task: String?
  let other: () -> Void
  /// It was held, or the finger went on to another day: letting go isn't a tap.
  let held: () -> Bool
  let label: Label
  @Environment(OpenCard.self) private var card

  var body: some View {
    Button {
      if held() { return }
      if let task { card.task = .init(id: task) } else { other() }
    } label: { label }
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
