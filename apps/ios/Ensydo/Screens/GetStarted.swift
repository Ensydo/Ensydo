import EnsydoKit
import SwiftUI

/// Get started atop the Inbox and Today: a card with the next step while some are open. Folded it's
/// a row until the app starts again; the row opens in place to every step. Nothing once all are
/// done or it was hidden.
// Its name has its own key: in German it isn’t the start screen’s button.
// @feature:onboarding.get-started
struct GetStarted: View {
  @Environment(Session.self) private var session
  @Environment(Ways.self) private var ways
  @Environment(OpenCard.self) private var card
  @Environment(\.openURL) private var openURL
  /// The tour or the way to an account is on its way.
  @State private var busy = false
  @State private var problem: String?

  private var first: FirstSteps { session.first }

  var body: some View {
    if let screen = first.screen, first.shows {
      Group {
        if let next = screen.card, !first.folded, !first.expanded {
          nextStep(next, screen)
        } else {
          folded(screen)
        }
      }
      .background {
        RoundedRectangle(cornerRadius: Corner.card, style: .continuous).fill(Tone.cardsCard)
          .shadow(color: .black.opacity(0.1), radius: 12, y: 3)
      }
      .padding(.horizontal, 16)
      // Room for the shadow, which the row would cut off.
      .padding(.top, 4).padding(.bottom, 16)
      .pageRow()
    }
  }

  private func nextStep(_ step: String, _ screen: StartScreen) -> some View {
    VStack(alignment: .leading, spacing: 4) {
      Button { withAnimation(.snappy) { first.folded = true } } label: {
        HStack(spacing: 8) {
          Text("Get started (steps)").frame(maxWidth: .infinity, alignment: .leading)
          Text("\(screen.done) of \(screen.steps.count)").monospacedDigit()
          Glyph(.chevronUp, 16)
        }
        .type(Typography.label).foregroundStyle(Tone.mutedForeground)
        .frame(minHeight: ControlSize.control).contentShape(.rect)
      }
      .buttonStyle(.plain)
      .accessibilityHint("Collapse Get started")
      .accessibilityIdentifier("start fold")
      let words = StepWords(step)
      words.heading
      if let about = words.about {
        Text(about).type(Typography.body).foregroundStyle(Tone.mutedForeground)
      }
      buttons(step, words, main: true).padding(.top, 8)
    }
    .padding(.horizontal, 16).padding(.bottom, 16)
    .onAppear { if screen.netDue { first.sawNet() } }
  }

  @ViewBuilder private func folded(_ screen: StartScreen) -> some View {
    VStack(alignment: .leading, spacing: 0) {
      Button { withAnimation(.snappy) { first.expanded.toggle() } } label: {
        HStack(spacing: 10) {
          ProgressRing(progress: .init(done: screen.done, total: screen.steps.count), size: 20)
            .foregroundStyle(Tone.success)
          Text("Get started (steps)").type(Typography.rowMedium).foregroundStyle(Tone.foreground)
            .frame(maxWidth: .infinity, alignment: .leading)
          Text("\(screen.done) of \(screen.steps.count)").monospacedDigit()
            .type(Typography.xs).foregroundStyle(Tone.mutedForeground)
          Glyph(first.expanded ? .chevronUp : .chevronDown, 16)
            .foregroundStyle(Tone.subtleForeground)
        }
        .padding(.horizontal, 16)
        .frame(minHeight: ControlSize.controlLg).contentShape(.rect)
      }
      .buttonStyle(.plain)
      .accessibilityIdentifier("start row")
      if first.expanded {
        VStack(alignment: .leading, spacing: 16) {
          ForEach(screen.steps) { one($0) }
          // Its words in line with the steps'.
          TextAction("Hide Get started") { withAnimation(.snappy) { first.hide() } }
            .accessibilityIdentifier("start hide")
            .padding(.leading, 32)
        }
        .padding(.horizontal, 16).padding(.top, 4).padding(.bottom, 8)
      }
    }
  }

  private func one(_ step: StartScreen.Step) -> some View {
    let words = StepWords(step.id)
    return HStack(alignment: .top, spacing: 12) {
      ZStack {
        if step.isOpen {
          Circle().strokeBorder(Tone.mutedForeground.opacity(0.5), lineWidth: 1.5)
        } else {
          Circle().fill(Tone.success)
          Glyph(.check, 14).foregroundStyle(Tone.background)
        }
      }
      .frame(width: 20, height: 20).padding(.top, 1).accessibilityHidden(true)
      VStack(alignment: .leading, spacing: 2) {
        if step.isOpen {
          words.heading
          if let about = words.about {
            Text(about).type(Typography.body).foregroundStyle(Tone.mutedForeground)
          }
          buttons(step.id, words, main: false).padding(.top, 6)
        } else {
          Text(words.title).type(Typography.rowMedium).strikethrough()
            .foregroundStyle(Tone.mutedForeground)
            .accessibilityValue(step.state == "skipped" ? Text("Skipped") : Text("notice.done"))
        }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
    }
  }

  /// `main`: on the card. In the list the backup only waits; putting it off is the card's.
  @ViewBuilder private func buttons(_ step: String, _ words: StepWords, main: Bool) -> some View {
    if let name = words.go {
      // Under each other where large text leaves no room.
      ViewThatFits(in: .horizontal) {
        HStack(spacing: 8) { both(step, name, main) }
        VStack(alignment: .leading, spacing: 8) { both(step, name, main) }
      }
      if step == "devices", let problem { Problem(verbatim: problem) }
    }
  }

  @ViewBuilder private func both(_ step: String, _ name: LocalizedStringKey, _ main: Bool)
    -> some View
  {
    WideButton(name, quiet: !main, narrow: true) { go(step) }
      .disabled(busy)
      .accessibilityIdentifier("start \(step)")
    if step == "devices" {
      TextAction("Just this device", quiet: true) { withAnimation(.snappy) { first.onlyHere() } }
        .accessibilityIdentifier("start only here").padding(.horizontal, 16)
    } else if step != "backup" {
      TextAction("Skip", quiet: true) { withAnimation(.snappy) { first.skip(step) } }
        .accessibilityIdentifier("start skip").padding(.horizontal, 16)
    } else if main {
      TextAction("Later", quiet: true) { withAnimation(.snappy) { first.later() } }
        .accessibilityIdentifier("start later").padding(.horizontal, 16)
    }
  }

  private func go(_ step: String) {
    switch step {
    case "showcase": tour()
    case "reminders":
      Task {
        // iOS asks once; after a no it's the user's to change there.
        if await Notices.denied() {
          if let settings = URL(string: UIApplication.openNotificationSettingsURLString) {
            openURL(settings)
          }
        } else {
          _ = await first.allowNotifications()
        }
      }
    case "date": if let id = first.screen?.dateTask { card.task = .init(id: id) }
    case "devices": startSyncing()
    case "backup": ways.start = .settings(.data)
    case "import": ways.start = .settings(.importing)
    default: break
    }
  }

  // @feature:sync.start
  private func startSyncing() {
    busy = true
    problem = nil
    Task {
      problem = await session.startSyncing().map(Words.notSyncing)
      busy = false
    }
  }

  // @feature:onboarding.tour
  private func tour() {
    busy = true
    Task {
      defer { busy = false }
      _ = await ways.tour(session)
    }
  }

  /// What a step says and offers.
  private struct StepWords {
    let title: LocalizedStringKey
    var about: LocalizedStringKey?
    var go: LocalizedStringKey?

    init(_ step: String) {
      switch step {
      case "showcase":
        title = "Take the tour"
        about = "Sample lists to try every feature on. End the tour with one tap."
        go = "Start the tour"
      case "devices":
        title = "Use Ensydo on your computer too?"
        about = "Your tasks are only on this phone. Syncing brings them to your computer."
        go = "Sync my devices"
      case "reminders":
        title = "Turn on reminders"
        about = "Due tasks reach you, even with Ensydo closed."
        go = "Allow notifications"
      case "date":
        title = "Give a task a date"
        about = "Dated tasks show up in Today on their day."
        go = "Pick a date"
      case "backup":
        title = "Keep your tasks safe"
        about = "They’re only on this phone. Save an encrypted copy somewhere else, too."
        go = "Make a backup"
      case "import":
        title = "Bring your tasks along"
        about = "From another app, lists and all."
        go = "Import (button)"
      default: title = "Add your first task"
      }
    }

    var heading: some View {
      Text(title).type(Typography.rowSemibold).foregroundStyle(Tone.foreground)
    }
  }
}

/// At the top of the tour's first list: its end, which puts all of it in the trash.
// @feature:onboarding.tour
struct TourEnd: View {
  let list: String
  @Environment(Session.self) private var session

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      Text("This is the tour. Done trying things out?")
        .type(Typography.body).foregroundStyle(Tone.foreground).padding(.top, 12)
      TextAction("End the tour") { session.endTour(list) }.accessibilityIdentifier("end tour")
    }
    .padding(.horizontal, 16)
    .frame(maxWidth: .infinity, alignment: .leading)
    .background(Tone.secondary, in: .rect(cornerRadius: Corner.card, style: .continuous))
    .padding(.horizontal, 16).padding(.bottom, 8)
    .pageRow()
  }
}

/// The empty Inbox of someone who has no task yet: how adding works, with examples that write
/// themselves into a new task.
struct FirstTask: View {
  let inbox: String
  @Environment(Session.self) private var session
  @Environment(Ways.self) private var ways

  private static var examples: [String] {
    [
      String(localized: "Call Anna tomorrow 5pm"), String(localized: "Water the plants every Sunday"),
      String(localized: "Buy milk #shopping"),
    ]
  }

  var body: some View {
    VStack(spacing: 12) {
      Text("Add your first task").type(Typography.rowSemibold).foregroundStyle(Tone.foreground)
      Text("Type it the way you’d say it, or try one:")
        .type(Typography.body).foregroundStyle(Tone.mutedForeground)
      ForEach(Self.examples, id: \.self) { text in
        Button {
          // The new task's sheet takes up what was written and not added.
          session.leave(text, .init(), in: session.openStore, first: true)
          ways.start = .task(.list(inbox))
        } label: {
          Text(text).type(Typography.bodyMedium).foregroundStyle(Tone.foreground)
            .padding(.horizontal, 16).padding(.vertical, 8)
            .frame(minHeight: ControlSize.control)
            .background(Tone.fillQuiet, in: .rect(cornerRadius: Corner.control, style: .continuous))
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
      }
      Text("Or tap + and write your own.")
        .type(Typography.body).foregroundStyle(Tone.mutedForeground)
    }
    .multilineTextAlignment(.center)
    .frame(maxWidth: .infinity)
    .padding(.horizontal, 24).padding(.top, 80)
    .pageRow()
  }
}

extension Ways {
  /// What the first steps open: over the pages, for what opened it may be gone before it's closed.
  enum Start: Identifiable, Hashable {
    /// Right on the page a step is about.
    case settings(SettingsPage)
    /// A new task, as that page's plus makes it.
    case task(AddedFrom)
    var id: Self { self }
  }

  /// Makes the tour's sample lists and opens the first. False: they couldn't be made.
  func tour(_ session: Session) async -> Bool {
    guard let id = await session.takeTour(personal: String(localized: "Personal")),
      let list = session.browse.shown.model?.areas.flatMap(\.lists).first(where: { $0.id == id })
    else { return false }
    open(.list(list))
    return true
  }
}
