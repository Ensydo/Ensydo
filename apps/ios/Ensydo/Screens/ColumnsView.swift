import EnsydoKit
import SwiftUI

extension EnvironmentValues {
  /// What a page's rows keep free on each side: in a wide column they stay in its middle.
  @Entry var side: CGFloat = 0
  /// The ground the pages stand on, where it isn't their own.
  @Entry var paper: Color?
  /// The card stands beside its list, not over it as a sheet.
  @Entry var besideList = false
  /// The task whose card stands beside the list.
  @Entry var openBeside: String?
}

/// The ground of a page of rows, and what they keep free on the sides.
struct Paper: ViewModifier {
  @Environment(\.paper) private var paper
  @Environment(\.side) private var side

  func body(content: Content) -> some View {
    content
      .contentMargins(.horizontal, side > 0 ? side : nil, for: .scrollContent)
      .background(paper ?? Tone.background)
  }
}

/// The pages by themselves on an iPhone. On an iPad, by how wide the window is (`Columns`): the open
/// task beside them, and Browse too. The pages are one and the same view all along, so nothing on
/// them is lost when the window changes.
struct ColumnsView<Pages: View>: View {
  let hub: ScreenHub
  let ways: Ways
  let card: OpenCard
  @ViewBuilder let pages: Pages
  @Environment(\.accessibilityReduceMotion) private var still
  /// How much larger than usual the text is.
  @ScaledMetric(relativeTo: .body) private var hundred = 100.0
  @State private var window = CGSize.zero
  /// Today comes by itself, as Browse got its own column: the open task stays.
  @State private var falling = false

  private static var pad: Bool { UIDevice.current.userInterfaceIdiom == .pad }

  var body: some View {
    if Self.pad {
      // The width as it is right now: while a window is pulled smaller, what's measured and kept
      // can miss the last step, and the pages stay wider than the window.
      GeometryReader { space in columns(space.size.width) }
    } else {
      pages
    }
  }

  private func shared(_ window: CGSize, beside: Bool? = nil) -> Columns {
    Columns(
      width: window.width, height: window.height, text: hundred / 100,
      taskOpen: card.beside && card.task != nil, beside: beside)
  }

  private func columns(_ width: CGFloat) -> some View {
    let now = CGSize(width: width, height: window.height)
    let columns = shared(now, beside: ways.aside)
    return ZStack(alignment: .topLeading) {
      // The whole window, whatever the keyboard takes of it.
      Color.clear
        .onGeometryChange(for: CGSize.self) { $0.size } action: {
          settle(in: $0)
          if window == .zero { card.measured() }
          window = $0
        }
        // Around what's measured: outside it, the size is still without them.
        .ignoresSafeArea()
      if window != .zero {
        HStack(spacing: 0) {
          if ways.aside {
            NavigationStack { BrowseView(hub: hub) }
              .overlay { GuideHost(browsing: true, inBrowse: true) }
              .tint(Tone.primaryText)
              .environment(\.paper, Tone.cardsColumn)
              .environment(\.horizontalSizeClass, .compact)
              .frame(width: columns.browse)
          }
          pages
            // Wide, iOS would put the tabs at the top.
            .environment(\.horizontalSizeClass, .compact)
            .environment(\.side, columns.side)
            .environment(\.openBeside, card.beside ? card.task?.id : nil)
            .frame(width: columns.list)
        }
        TaskBeside(hub: hub, card: card, width: columns.task > 0 ? columns.task : width)
          .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topTrailing)
          .animation(still ? nil : .easeOut(duration: 0.22), value: card.beside && card.task != nil)
      }
    }
    .background { Tone.cardsColumn.ignoresSafeArea() }
    .onChange(of: width) { settle(in: now) }
    .task(id: [width, window.height, CGFloat(hundred)]) {
      while Sheets.up(), !Task.isCancelled { try? await Task.sleep(for: .milliseconds(300)) }
      if !Task.isCancelled { settle(in: now) }
    }
    // Another page is about something else than the task beside the last one.
    .onChange(of: Seen(tab: ways.tab, pages: ways.pages[ways.tab] ?? [], task: card.task)) { was, now in
      if falling { return falling = false }
      guard card.beside, was.tab != now.tab || was.pages != now.pages, was.task == now.task,
        card.task == now.task
      else { return }
      card.task = nil
    }
    // Beside Browse there's no page of its own, only those it opens.
    .onChange(of: ways.aside && ways.empty, initial: true) {
      guard ways.aside, ways.empty else { return }
      falling = ways.tab != .today
      ways.tab = .today
    }
  }

  private struct Seen: Equatable {
    let tab: MainTab
    let pages: [Place]
    let task: OpenCard.ID?
  }

  /// Not while a sheet is up: Browse would go with its own.
  private func settle(in window: CGSize) {
    guard window.width > 0, window.height > 0 else { return }
    let count = shared(window).count
    if card.narrow != (count == 1) { card.narrow = count == 1 }
    guard !Sheets.up() else { return }
    card.wide = count > 1
    if ways.aside != (count == 3) { ways.aside = count == 3 }
  }
}

/// The open task in a column of its own, an island on the ground.
private struct TaskBeside: View {
  let hub: ScreenHub
  let card: OpenCard
  let width: CGFloat

  var body: some View {
    // Around what comes and goes, for it to slide.
    ZStack {
      if card.beside, let id = card.task?.id {
        ZStack {
          // Another task is another card, which is there at once.
          TaskCardView(id: id, hub: hub).id(id).transition(.identity)
        }
        // In a window that became narrow it's over the pages, which can't say anything then.
        .says(above: 72, news: true, on: card.narrow)
        .tint(Tone.primaryText)
        .environment(\.besideList, true)
        .clipShape(.rect(cornerRadius: 24, style: .continuous))
        .padding(.init(top: 10, leading: 10, bottom: 12, trailing: 12))
        .frame(width: width)
        .ignoresSafeArea(.container, edges: .bottom)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("task beside")
        .transition(.offset(x: 28).combined(with: .opacity))
      }
    }
  }
}
