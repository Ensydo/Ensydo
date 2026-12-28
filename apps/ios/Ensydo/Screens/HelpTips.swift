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
  @Environment(\.scenePhase) private var phase
  @State private var shows = false
  @State private var typing = false

  /// What a tip that comes by itself waits for: it's due, and the screen has been calm for a moment.
  private struct Calm: Hashable {
    let next: Tips.Tip?
    let busy: Bool
    let page: Page
  }
  private struct Page: Hashable {
    let tab: MainTab
    let pages: Int
  }
  private var calm: Calm {
    Calm(
      next: session.tips.next,
      busy: covered || ways.tip != nil || session.guide.running || phase != .active,
      page: Page(tab: ways.tab, pages: ways.pages[ways.tab]?.count ?? 0))
  }

  /// A task to point at, and nothing over it.
  private var clear: Bool { !typing && !Sheets.up() && !GuideMarks.shared.spots.isEmpty }

  /// Away without Got it.
  private func away() {
    if ways.tipCame, shows { session.tips.hidden(.swipe) }
    close()
  }

  private func close() {
    ways.tip = nil
    ways.tipCame = false
  }

  var body: some View {
    // @feature:onboarding.tips
    Color.clear.frame(width: 0, height: 0).accessibilityHidden(true)
      .task(id: calm) {
        guard calm.next == .swipe, !calm.busy else { return }
        repeat {
          try? await Task.sleep(for: .milliseconds(1500))
          if Task.isCancelled { return }
        } while !clear
        ways.tipCame = true
        ways.tip = .swipe
      }
      .onReceive(
        NotificationCenter.default.publisher(for: UIResponder.keyboardWillShowNotification)
      ) { _ in typing = true }
      .onReceive(
        NotificationCenter.default.publisher(for: UIResponder.keyboardDidHideNotification)
      ) { _ in typing = false }
      .onChange(of: phase) { if phase == .active { session.tips.again() } }
      .onChange(of: session.settings.shown.model?.prefs.tips) { was, now in
        if was != nil, now != nil { session.tips.again() }
        if now == false, ways.tipCame { close() }
      }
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
                BubbleButton(name: "Got it") {
                  if ways.tipCame { session.tips.learned(.swipe) }
                  close()
                }
                .accessibilityIdentifier("tip ok")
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
        guard !Task.isCancelled else { return }
        if ways.tipCame {
          // It waits for the next calm moment.
          guard clear else { return close() }
          session.tips.shown(.swipe)
        }
        shows = true
        // A sheet of any view's, typing or selecting: on with something else.
        while ways.tipCame, !Task.isCancelled {
          if !clear { return away() }
          try? await Task.sleep(for: .milliseconds(300))
        }
      }
      // Tried, or somewhere else by now.
      .onChange(of: covered) { if covered, shows || ways.tipCame { away() } }
      .onChange(of: calm.page) { if shows { away() } }
      // Its row was swiped.
      .onChange(of: session.tips.isLearned(.swipe)) { if ways.tipCame { close() } }
      .onDisappear { shows = false }
    }
  }
}

/// What a checklist or a subtask is, under the first one's field.
// @feature:onboarding.tips
struct ExplainedTip: View {
  let what: Tips.Explained
  @Environment(Session.self) private var session

  var body: some View {
    if session.tips.explaining == what {
      VStack(alignment: .leading, spacing: 0) {
        Text(verbatim: words)
        .type(Typography.meta).foregroundStyle(Tone.mutedForeground)
        .fixedSize(horizontal: false, vertical: true)
        .accessibilityIdentifier("tip explains")
        TextAction("Got it") { session.tips.explained(true) }
          .accessibilityIdentifier("tip explains ok")
      }
      .padding(.horizontal, 14)
      .padding(.top, 8)
      .onAppear { AccessibilityNotification.Announcement(words).post() }
    }
  }

  private var words: String {
    switch what {
    case .checklist:
      String(
        localized:
          "A checklist is for quick ticks. A step that needs its own date, reminder or person is better as a subtask."
      )
    case .subtask:
      String(
        localized:
          "A subtask can have its own date, reminder and person. For quick ticks, use the checklist."
      )
    }
  }
}
