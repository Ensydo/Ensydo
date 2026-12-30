import EnsydoKit
import SwiftUI
import UserNotifications

extension Session {
  func trialAllowed() async -> Bool {
    (try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound])) ?? false
  }
}

/// At the top of the screen: what others just did in shared lists, or what the user just changed on
/// another device, which comes as one line and opens into the card when tapped. A tap on the card
/// opens the task, or the list of several. It goes by itself, swiped away, or closed.
// @feature:updates.shared-notices
// @feature:updates.own-devices
struct NewsHost: View {
  @Environment(Session.self) private var session
  @Environment(\.accessibilityVoiceOverEnabled) private var voiceOver
  @State private var opened = false
  /// A TRIAL: now, noswipe, stillglass, tap, control.
  @State private var round = 0
  private static let arm = UserDefaults.standard.string(forKey: "newstrial")
  @State private var drag = CGSize.zero
  @State private var held = false

  /// Others' news first, the own after.
  private enum Shown: Hashable {
    case others(NewsDesk.Others)
    case own(News.Own)

    /// Another one: its time starts over.
    var key: String {
      switch self {
      case .others(let news): "others \(news.id)"
      case .own(let own): "own \(own.round)"
      }
    }
  }

  private var shown: Shown? {
    session.news.others.map(Shown.others) ?? session.news.own.map(Shown.own)
  }

  private func gone(_ what: Shown) {
    switch what {
    case .others: session.news.othersGone()
    case .own: session.news.ownGone()
    }
  }

  var body: some View {
    ZStack(alignment: .top) {
      if let shown {
        card(shown)
          .offset(drag)
          // @feature:updates.card-swipe-away
          .modifier(TrialSwipe(high: Self.arm == "high", swipe: swipe(shown)))
          .accessibilityAction(named: "Close") { gone(shown) }
          .transition(.move(edge: .top).combined(with: .opacity))
          // Opened, it has its whole time again to be read.
          .task(id: "\(shown.key) \(opened)") { await time(shown) }
      }
    }
    .frame(maxWidth: 520)
    .padding(.horizontal, 12)
    .padding(.top, 4)
    .animation(.snappy, value: shown)
    .animation(.snappy, value: opened)
    .onChange(of: shown?.key) { (drag, held) = (.zero, false) }
    .onChange(of: session.news.own == nil) { opened = false }
    .task(id: session.news.own == nil) {
      // A TRIAL, never to land: a pill, and a new one a moment after it was opened or swiped away.
      guard Self.arm != nil, session.news.own == nil else { return }
      try? await Task.sleep(for: .seconds(1))
      round += 1
      session.news.trial(round)
    }
    .task(id: opened) {
      guard Self.arm != nil, opened else { return }
      try? await Task.sleep(for: .seconds(1.2))
      if !Task.isCancelled { session.news.trial(0) }
    }
  }

  /// A finger that moves it holds its time, half a minute at most.
  private func time(_ what: Shown) async {
    if !opened { AccessibilityNotification.Announcement(words(what)).post() }
    var left = Launch.toast ?? (voiceOver ? 20 : 8)
    var holds = 30.0
    while left > 0 {
      try? await Task.sleep(for: .milliseconds(250))
      if Task.isCancelled { return }
      if held, holds > 0 { holds -= 0.25 } else { left -= 0.25 }
    }
    gone(what)
  }

  private func words(_ what: Shown) -> String {
    switch what {
    case .others(let news): "\(Words.title(news)). \(Words.body(news))"
    case .own(let own): Words.title(own)
    }
  }

  private func swipe(_ what: Shown) -> some Gesture {
    DragGesture(minimumDistance: 12)
      .onChanged {
        held = true
        drag = .init(width: $0.translation.width, height: min(0, $0.translation.height))
      }
      .onEnded { end in
        held = false
        if abs(end.translation.width) > 80 || end.translation.height < -24 {
          gone(what)
        } else {
          withAnimation(.snappy) { drag = .zero }
        }
      }
  }

  @ViewBuilder private func card(_ what: Shown) -> some View {
    switch what {
    case .others(let news):
      let sum = news.summary
      frame(Words.title(news), what, goal: news.goal) {
        if let by = sum == nil ? news.items.first?.by : sum?.same == true ? sum?.by : nil {
          Face(avatar: by.avatar, size: 36)
        } else {
          disc(.bell, 36)
        }
      } lines: {
        Text(Words.body(news)).type(Typography.row).foregroundStyle(Tone.mutedForeground).lineLimit(2)
        if let list = sum == nil ? news.items.first?.list : sum?.list { self.list(list) }
      }
    case .own(let own):
      if opened {
        frame(
          Words.title(own), what, goal: own.others.isEmpty ? .task(own.taskId) : .list(own.listId)
        ) {
          disc(icon(own), 36)
        } lines: {
          ForEach(own.lines) { line in
            let subject = Text(verbatim: Words.quoted(line.subject))
              .fontWeight(.medium).foregroundStyle(Tone.foreground)
            Text("\(subject) \(Words.changes(line))").type(Typography.row)
              .foregroundStyle(Tone.mutedForeground).lineLimit(2)
          }
        }
      } else {
        switch Self.arm {
        case "stillglass", "high":
          Button { opened = true } label: { pill(own) }
            .buttonStyle(.plain).accessibilityIdentifier("own news")
            .modifier(StillGlass())
        case "tap":
          pill(own).floating()
            .onTapGesture { opened = true }
            .accessibilityElement(children: .combine).accessibilityAddTraits(.isButton)
            .accessibilityIdentifier("own news")
        case "control":
          pill(own).floating().accessibilityHidden(true)
            .overlay { TrialTap { opened = true } }
        default:
          Button { opened = true } label: { pill(own) }
            .buttonStyle(.plain).accessibilityIdentifier("own news").floating()
        }
      }
    }
  }

  private func pill(_ own: News.Own) -> some View {
    HStack(spacing: 10) {
      disc(icon(own), 32)
      Text(verbatim: Words.title(own)).type(Typography.row).fontWeight(.semibold)
        .foregroundStyle(Tone.foreground).lineLimit(1)
      Glyph(.chevronDown, 16).foregroundStyle(Tone.mutedForeground)
    }
    .padding(.leading, 8).padding(.trailing, 16)
    .frame(minHeight: 48)
    .contentShape(.capsule)
  }

  private func frame(
    _ title: String, _ what: Shown, goal: NewsGoal?, @ViewBuilder face: () -> some View,
    @ViewBuilder lines: () -> some View
  ) -> some View {
    Button {
      gone(what)
      session.news.goal = goal
    } label: {
      HStack(alignment: .top, spacing: 12) {
        face().padding(.top, 2)
        VStack(alignment: .leading, spacing: 2) {
          Text(verbatim: title).type(Typography.row).fontWeight(.semibold)
            .foregroundStyle(Tone.foreground).lineLimit(2)
          lines()
        }
        .multilineTextAlignment(.leading)
        Spacer(minLength: 0)
      }
      .padding(.leading, 14).padding(.vertical, 12).padding(.trailing, 48)
      .contentShape(.rect)
    }
    .buttonStyle(.plain)
    .accessibilityIdentifier("news")
    .overlay(alignment: .topTrailing) {
      Button { gone(what) } label: {
        Glyph(.close, 16).foregroundStyle(Tone.mutedForeground)
          .frame(width: 44, height: 44).contentShape(.rect)
      }
      .buttonStyle(.plain)
      .accessibilityLabel("Close")
      .accessibilityIdentifier("close news")
      .padding(4)
    }
    .floating(in: .rect(cornerRadius: 24, style: .continuous))
  }

  /// Which list it's in.
  private func list(_ list: Updates.List) -> some View {
    HStack(spacing: 6) {
      ListIconView(
        icon: list.mark.icon, color: Tone.list(list.mark.color, inbox: list.mark.inbox), size: 14)
      Text(verbatim: list.name.isEmpty ? String(localized: "Untitled") : list.name)
        .type(Typography.xs).foregroundStyle(Tone.mutedForeground).lineLimit(1)
    }
    .padding(.top, 2)
  }

  private func icon(_ own: News.Own) -> Icon {
    switch own.icon {
    case "phone": .phone
    case "terminal": .terminal
    default: .computer
    }
  }

  private func disc(_ icon: Icon, _ size: CGFloat) -> some View {
    Glyph(icon, 16).foregroundStyle(Tone.primaryText)
      .frame(width: size, height: size)
      .background(Tone.primaryText.opacity(0.14), in: .circle)
      .accessibilityHidden(true)
  }
}

private struct StillGlass: ViewModifier {
  func body(content: Content) -> some View {
    if #available(iOS 26, *) { content.glassEffect(.regular, in: Capsule()) } else { content }
  }
}

private struct TrialTap: UIViewRepresentable {
  let action: () -> Void
  func makeUIView(context: Context) -> Control {
    let view = Control()
    view.isAccessibilityElement = true
    view.accessibilityTraits = .button
    view.accessibilityIdentifier = "own news"
    view.addTarget(view, action: #selector(Control.tapped), for: .touchUpInside)
    return view
  }
  func updateUIView(_ view: Control, context: Context) { view.action = action }
  final class Control: UIControl {
    var action: () -> Void = {}
    @objc func tapped() { action() }
  }
}

private struct TrialSwipe<G: Gesture>: ViewModifier {
  let high: Bool
  let swipe: G
  func body(content: Content) -> some View {
    if high { content.highPriorityGesture(swipe) } else { content.gesture(swipe) }
  }
}
