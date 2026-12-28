import EnsydoKit
import SwiftUI

/// A faster way, on a card in Settings › Help. "Try it" leaves the settings and points at the real
/// thing.
// @feature:onboarding.help-tips
enum HelpTip: String, CaseIterable, Identifiable {
  case type, holdPlus, swipe, hold, select
  var id: Self { self }

  /// What it's about, on the pages.
  var mark: Guide.Mark {
    switch self {
    case .type, .holdPlus: .plus
    case .swipe, .hold, .select: .row
    }
  }

  var name: LocalizedStringKey {
    switch self {
    case .type: "Type it into the title"
    case .holdPlus: "Hold +"
    case .swipe: "Swipe a task"
    case .hold: "Hold a task"
    case .select: "Pick several"
    }
  }

  /// `prefs`: what swiping does now.
  func words(_ prefs: Settings.Prefs?) -> String {
    switch self {
    case .type:
      String(
        localized:
          "Dates, repeats, tags, priority and list are read from the title: “Call Anna tomorrow 5pm #phone !high ~Work”, “Yoga every monday”."
      )
    case .holdPlus:
      String(localized: "Hold + to choose what to add: a task, a note, a routine and more.")
    case .swipe:
      String(
        localized:
          "To the right: \(TaskSwipe(prefs?.swipeRight).name). To the left: \(TaskSwipe(prefs?.swipeLeft).name). Settings › Appearance sets what they do."
      )
    case .hold:
      String(
        localized:
          "Its menu has the date, priority, list, tags and more. Move your finger instead to drag the task to where it belongs."
      )
    case .select:
      String(
        localized:
          "Hold a task and tap Select, then tap more. The bar at the bottom changes them all at once."
      )
    }
  }
}

struct HelpTipCards: View {
  /// Leaves the settings for the page that shows it.
  let attempt: (HelpTip) -> Void
  @Environment(Session.self) private var session

  var body: some View {
    ForEach(HelpTip.allCases) { tip in
      SettingsGroup(tip == HelpTip.allCases.first ? "Tips" : nil) {
        VStack(alignment: .leading, spacing: 10) {
          VStack(alignment: .leading, spacing: 4) {
            Text(tip.name).type(Typography.rowMedium).foregroundStyle(Tone.foreground)
            Text(tip.words(session.settings.shown.model?.prefs)).type(Typography.meta)
              .foregroundStyle(Tone.mutedForeground).fixedSize(horizontal: false, vertical: true)
          }
          Button { attempt(tip) } label: {
            Text("Try it").type(Typography.rowMedium).foregroundStyle(Tone.primaryText)
              .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
              .contentShape(.rect)
          }
          .buttonStyle(.plain)
          .accessibilityIdentifier("try \(tip.rawValue)")
        }
        .padding(.top, 4)
      }
    }
  }
}

/// The bubble of the tip that's tried, at the real thing; low in the middle where there's none.
struct TipHost: View {
  let covered: Bool
  @Environment(Session.self) private var session
  @Environment(Ways.self) private var ways
  @State private var shows = false

  var body: some View {
    if let tip = ways.tip {
      GeometryReader { space in
        if shows, !covered {
          let room = space.frame(in: .global)
          let at = GuideMarks.shared.spots.values
            .filter { $0.minY >= room.minY + 60 && $0.maxY <= room.maxY + space.safeAreaInsets.bottom }
            .min { $0.minY < $1.minY }
          let words = tip.words(session.settings.shown.model?.prefs)
          AtMark(at: at?.offsetBy(dx: -room.minX, dy: -room.minY)) {
            BubbleArrow().opacity(at == nil ? 0 : 1)
            BubbleCard {
              Text(words).type(Typography.row)
                .foregroundStyle(Tone.primaryForeground).fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("tip says")
              HStack {
                Spacer(minLength: 0)
                BubbleButton(name: "Got it") { ways.tip = nil }.accessibilityIdentifier("tip ok")
              }
            }
          }
          .transition(.opacity)
          .onAppear { AccessibilityNotification.Announcement(words).post() }
        }
      }
      .animation(.easeOut(duration: 0.2), value: shows)
      // The settings slide away first.
      .task(id: tip) {
        shows = false
        try? await Task.sleep(for: .milliseconds(700))
        shows = !Task.isCancelled
      }
      // Tried, or somewhere else by now.
      .onChange(of: covered) { if covered, shows { ways.tip = nil } }
      .onChange(of: ways.tab) { if shows { ways.tip = nil } }
      .onDisappear { shows = false }
    }
  }
}
