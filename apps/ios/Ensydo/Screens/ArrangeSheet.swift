import EnsydoKit
import SwiftUI

/// The areas with their lists, each dragged by its grip: a list among its area's or into another
/// area, an area among the user's own (Android's ArrangeSheet).
// @feature:lists.reorder @feature:views.phone-arrange
struct ArrangeSheet: View {
  @Environment(Session.self) private var session
  @Environment(\.dismiss) private var dismiss
  /// As dropped, until Browse shows it.
  @State private var arrange = Arrange([])
  /// Drops the core hasn't written yet.
  @State private var writing = 0
  @State private var asked: Asked?
  @State private var asking = false

  /// The line at a finger, by its grip.
  @State private var held: Held?
  /// The lines' heights, by their id.
  @State private var heights: [String: CGFloat] = [:]
  @State private var scroller = ScrollPosition()
  @State private var room = Room()
  /// How far it's dragged on the page.
  @State private var by: CGFloat = 0
  /// The line it would go before.
  @State private var to = 0
  /// The finger is at the top (-1) or the bottom (1), where the page scrolls along.
  @State private var edge = 0

  // Its own drag, not the system list's (`onMove`): that one now and then put a row back that had
  // been let go in its new place, and never said so (EWmyD8lm).
  private struct Held: Equatable {
    let id: String
    let from: Int
    /// Where on the page it was taken.
    let start: CGFloat
    /// The finger on the screen.
    var finger: CGFloat
  }

  /// The page's part that shows.
  private nonisolated struct Room: Equatable {
    var top: CGFloat = 0
    var tall: CGFloat = 0
    var all: CGFloat = 0
  }

  /// A drop that changes who sees the list.
  private struct Asked {
    let list: String
    let name: String
    let area: String?
    let into: String
    let place: Int
    let ask: MoveTarget.Ask
  }

  private var areas: [Browse.Area] { session.browse.shown.model?.areas ?? [] }

  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(spacing: 0) {
          ForEach(Array(arrange.lines.enumerated()), id: \.element.id) { at, line in
            row(line, at)
              .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { heights[line.id] = $0 }
              .background { if held?.id == line.id { lifted } }
              .offset(y: moved(line, at))
              .zIndex(held?.id == line.id ? 1 : 0)
              // At the finger at once, while the others glide.
              .transaction { if held?.id == line.id { $0.animation = nil } }
          }
        }
        .padding(.bottom, 24)
      }
      .scrollPosition($scroller)
      .onScrollGeometryChange(for: Room.self) {
        Room(
          top: $0.contentOffset.y + $0.contentInsets.top,
          tall: $0.containerSize.height - $0.contentInsets.top - $0.contentInsets.bottom,
          all: $0.contentSize.height)
      } action: {
        room = $1
        aim()
      }
      .coordinateSpace(.named("arrange"))
      .background(Tone.background)
      .task(id: edge) { await scroll() }
      .sensoryFeedback(trigger: held?.id) { _, now in now == nil ? nil : .impact(weight: .medium) }
      .sensoryFeedback(.selection, trigger: to) { _, _ in held != nil }
      .navigationTitle("Arrange lists")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
      }
    }
    .presentationDetents([.large])
    .presentationDragIndicator(.visible)
    .onChange(of: areas, initial: true) { follow() }
    .alert(
      asked?.ask.kind == "unshare"
        ? "Stop sharing “\(asked?.name ?? "")”?" : "Share “\(asked?.name ?? "")”?",
      isPresented: $asking, presenting: asked
    ) { to in
      if to.ask.kind == "unshare" {
        Button("Keep sharing") { move(to) }
        Button("Stop sharing", role: .destructive) { move(to, stop: true) }
      } else {
        Button("Share") { move(to) }
      }
      // Back to where it was.
      Button("Cancel", role: .cancel) { withAnimation(.snappy) { arrange = Arrange(areas) } }
    } message: { to in
      if to.ask.kind == "unshare" {
        Text(
          "It’s shared because it’s in \(Words.name(to.ask.area ?? "")). If you move it out, you can keep sharing it with the same people or keep it just for you."
        )
      } else {
        Text("Everyone in \(to.into) will see “\(to.name)” and its tasks.")
      }
    }
  }

  // MARK: Dragging

  /// Where a line shows while one is dragged: that one at the finger, the others making room.
  private func moved(_ line: Arrange.Line, _ at: Int) -> CGFloat {
    guard let held else { return 0 }
    if held.id == line.id { return by }
    let height = heights[held.id] ?? 0
    if at > held.from, at < to { return -height }
    if at < held.from, at >= to { return height }
    return 0
  }

  private func drag(_ phase: Hold.Phase, _ line: Arrange.Line, _ at: Int, _ finger: CGFloat) {
    switch phase {
    case .began:
      guard held == nil, !asking else { return }
      (by, to) = (0, at)
      held = Held(id: line.id, from: at, start: finger + room.top, finger: finger)
    case .moved:
      guard held?.id == line.id else { return }
      held?.finger = finger
      aim()
    case .ended:
      guard let now = held, now.id == line.id else { return }
      withAnimation(.snappy) {
        held = nil
        edge = 0
        drop(from: now.from, to: to)
        follow()
      }
    case .cancelled:
      guard held?.id == line.id else { return }
      withAnimation(.snappy) {
        held = nil
        edge = 0
        follow()
      }
    }
  }

  /// Where it would go with the finger and the page where they are.
  private func aim() {
    guard let held else { return }
    by = held.finger + room.top - held.start
    let all = arrange.lines.map { Double(heights[$0.id] ?? 0) }
    guard all.indices.contains(held.from) else { return }
    let middle = all[..<held.from].reduce(0, +) + all[held.from] / 2 + Double(by)
    let next = Arrange.place(of: held.from, middle: middle, heights: all)
    if next != to { withAnimation(.snappy(duration: 0.2)) { to = next } }
    // The space starts under the bar.
    let side = held.finger < 44 ? -1 : held.finger > room.tall - 44 ? 1 : 0
    if side != edge { edge = side }
  }

  private func scroll() async {
    while edge != 0, !Task.isCancelled {
      let to = min(max(room.top + 6 * CGFloat(edge), 0), max(0, room.all - room.tall))
      if abs(to - room.top) < 0.5 { return }
      scroller.scrollTo(y: to)
      try? await Task.sleep(for: .milliseconds(16))
    }
  }

  private var lifted: some View {
    Tone.background.shadow(color: .black.opacity(0.14), radius: 8, y: 2)
  }

  private func grip(_ line: Arrange.Line, _ at: Int, _ name: String) -> some View {
    Glyph(.grip, 20).foregroundStyle(Tone.mutedForeground)
      .frame(width: 44, height: 44)
      .contentShape(.rect)
      .gesture(Hold(space: "arrange", after: 0) { phase, to, _ in drag(phase, line, at, to.y) })
      .accessibilityElement()
      .accessibilityLabel("Reorder \(name)")
      .accessibilityAddTraits(.isButton)
      .accessibilityActions {
        if let up = arrange.step(at, up: true) {
          Button("Move up") { withAnimation(.snappy) { drop(from: at, to: up) } }
        }
        if let down = arrange.step(at, up: false) {
          Button("Move down") { withAnimation(.snappy) { drop(from: at, to: down) } }
        }
      }
  }

  private func drop(from: Int, to: Int) {
    guard arrange.lines.indices.contains(from) else { return }
    let line = arrange.lines[from]
    guard let drop = arrange.move(from: from, to: to) else { return }
    switch drop {
    case .area(let id, let place):
      session.moveArea(id, to: place)
      settle()
    case .list(let id, let area, let place, let ask):
      guard let ask, case .list(let list) = line else {
        session.moveList(id, into: area, at: place)
        return settle()
      }
      asked = Asked(
        list: id, name: Words.name(list.name), area: area,
        into: Words.name(areas.first { $0.id == area }?.name ?? ""), place: place, ask: ask)
      asking = true
    }
  }

  private func move(_ to: Asked, stop: Bool = false) {
    session.moveList(to.list, into: to.area, at: to.place, stop: stop)
    settle()
  }

  /// The lists as they are, once the core has the drop: one it didn't take goes back.
  private func settle() {
    writing += 1
    Task {
      await session.browse.written()
      writing -= 1
      follow()
    }
  }

  /// Browse's lists as they are, unless a drop is still on its way or a line at a finger.
  private func follow() {
    if writing == 0, !asking, held == nil { arrange = Arrange(areas) }
  }

  @ViewBuilder private func row(_ line: Arrange.Line, _ at: Int) -> some View {
    switch line {
    case .area(let area, _):
      let name = area.name.map(Words.name)
        ?? String(localized: area.shared ? "Shared with you" : "Personal")
      HStack(spacing: 0) {
        HStack(spacing: 12) {
          if area.legacy, let place = area.place {
            ListIconView(icon: place.icon, color: Tone.list(place.color), size: 18)
          } else {
            AreaMark(icon: area.icon, color: area.color)
          }
          Text(name).type(Typography.rowSemibold).foregroundStyle(Tone.foreground).lineLimit(1)
          Spacer(minLength: 0)
        }
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isHeader)
        if line.movable { grip(line, at, name) }
      }
      .padding(.leading, 20)
      .padding(.trailing, 8)
      .frame(minHeight: 48)
    case .list(let list):
      let name = Words.name(list.name)
      HStack(spacing: 0) {
        HStack(spacing: 12) {
          ListIconView(icon: list.icon, color: Tone.list(list.color), size: 20)
          Text(name).type(Typography.row).foregroundStyle(Tone.foreground).lineLimit(1)
          Spacer(minLength: 0)
        }
        .accessibilityElement(children: .combine)
        grip(line, at, name)
      }
      .padding(.leading, 40)
      .padding(.trailing, 8)
      .frame(minHeight: 44)
    }
  }
}
