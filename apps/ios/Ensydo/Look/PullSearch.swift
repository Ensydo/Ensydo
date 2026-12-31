import EnsydoKit
import SwiftUI

/// A page that can be pulled down to Search (PullToSearch); the field that shows it is drawn over
/// the bar, once for all pages (PullField).
// @feature:search.open-shortcut
struct PullsSearch: ViewModifier {
  let page: String
  /// It's a page that scrolls, with Search in its bar.
  let offers: Bool
  /// None over the pages, as in a sheet: nothing is pulled there.
  @Environment(PullToSearch.self) private var pull: PullToSearch?
  @Environment(Picking.self) private var picking: Picking?
  @Environment(\.horizontalSizeClass) private var width
  @Environment(Ways.self) private var ways
  @Environment(\.accessibilityReduceMotion) private var still
  @State private var place = Place()

  /// Not while tasks are selected, which leaving the page would undo, nor where it's wide.
  private var on: Bool { offers && picking?.on != true && width == .compact }

  /// Not observed: nothing is drawn by it.
  private final class Place { var y: CGFloat = 0 }

  func body(content: Content) -> some View {
    content
      .onScrollGeometryChange(for: CGFloat.self) {
        // Further down nothing depends on it.
        min($0.contentOffset.y + $0.contentInsets.top, 2)
      } action: { _, y in
        place.y = y
        guard on, let pull, pull.pulled(-y) else { return }
        withAnimation(.snappy) { pull.back() }
        if ways.pages[ways.tab]?.last != .search { ways.open(.search) }
      }
      .onScrollPhaseChange { _, phase in
        guard on, let pull else { return }
        switch phase {
        case .tracking, .interacting: pull.down(atTop: place.y <= 1)
        default: withAnimation(.snappy) { pull.up() }
        }
      }
      // @feature:search.pull-hint
      .task { await hint() }
      // Search came over it with the finger still down: the next pull is a new one.
      .onDisappear { pull?.up() }
  }

  /// By the name the page came with: Upcoming's changes as it's scrolled.
  private func hint() async {
    guard offers, let pull, !still else { return }
    try? await Task.sleep(for: .milliseconds(700))
    guard !Task.isCancelled, on, place.y <= 1, pull.calm() else { return }
    guard withAnimation(.easeOut(duration: 0.3), { pull.peeks(page) }) else { return }
    #if DEBUG
      // Drawn only, so a UI test couldn't see it.
      CFNotificationCenterPostNotification(
        CFNotificationCenterGetDarwinNotifyCenter(),
        CFNotificationName("com.ensydo.ios.pull-hint" as CFString), nil, nil, true)
    #endif
    try? await Task.sleep(for: .milliseconds(1125))
    withAnimation(.easeInOut(duration: 0.375)) { pull.peekOver() }
  }
}

/// Comes down over the page and its bar as far as it's pulled. Drawn only: VoiceOver has the bar's
/// Search.
struct PullField: View {
  @Environment(PullToSearch.self) private var pull

  var body: some View {
    let height: CGFloat = 48
    ZStack(alignment: .top) {
      Color.black.opacity(0.14 * pull.shown).ignoresSafeArea()
      HStack(spacing: 10) {
        Glyph(.search, 18)
        Text("Search").type(Typography.row)
        Spacer(minLength: 0)
      }
      .foregroundStyle(Tone.mutedForeground)
      .padding(.horizontal, 16)
      .frame(minHeight: height)
      .floating()
      .padding(.horizontal, 12)
      // From above the screen's edge.
      .offset(y: (pull.shown - 1) * (height + 72))
      .opacity(pull.shown > 0 ? 1 : 0)
      .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
    }
    .allowsHitTesting(false)
    .accessibilityHidden(true)
    .sensoryFeedback(.impact(weight: .light), trigger: pull.opened)
  }
}
