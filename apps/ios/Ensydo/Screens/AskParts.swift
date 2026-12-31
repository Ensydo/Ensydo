import EnsydoKit
import SwiftUI

// What Ask's sheet, a task's card and the settings share.

/// What isn't finished, off until it's switched on in About.
enum DevSwitch {
  static let ask = "dev-ask"
  static let meaning = "dev-meaning"
}

extension AskProvider {
  /// As the person reads it.
  var name: String {
    self == .other ? String(localized: "Other (OpenAI-compatible)") : label
  }
}

extension EnvironmentValues {
  /// Whether what appears is new: not what a page shows again as it opens.
  @Entry var askTells = true
}

/// Words about how something went, said aloud as they come.
struct AskWords: View {
  let words: String
  let style: TypeStyle
  let ink: Color
  let id: String
  @Environment(\.askTells) private var tells

  init(
    _ words: String, _ style: TypeStyle = Typography.meta, ink: Color = Tone.mutedForeground,
    id: String
  ) {
    self.words = words
    self.style = style
    self.ink = ink
    self.id = id
  }

  var body: some View {
    Text(verbatim: words).type(style).foregroundStyle(ink)
      .fixedSize(horizontal: false, vertical: true)
      .accessibilityIdentifier(id)
      .onAppear { if tells { AccessibilityNotification.Announcement(words).post() } }
      .onChange(of: words) { AccessibilityNotification.Announcement(words).post() }
  }
}

/// Two buttons beside each other, below each other in large text.
struct AskButtons<Content: View>: View {
  @ViewBuilder let content: Content
  @Environment(\.dynamicTypeSize) private var size

  var body: some View {
    let layout =
      size.isAccessibilitySize
      ? AnyLayout(VStackLayout(spacing: 8)) : AnyLayout(HStackLayout(spacing: 8))
    layout { content }
  }
}

/// A part of Ask on a ground of its own.
struct AskCard<Content: View>: View {
  let id: String
  @ViewBuilder let content: Content

  var body: some View {
    VStack(alignment: .leading, spacing: 12) { content }
      .padding(16)
      .frame(maxWidth: .infinity, alignment: .leading)
      .background(Tone.fillQuiet, in: .rect(cornerRadius: Corner.surface, style: .continuous))
      .accessibilityElement(children: .contain)
      .accessibilityIdentifier(id)
  }
}

/// A row to tick, its box beside what it says.
struct AskTick<Content: View>: View {
  let on: Bool
  let enabled: Bool
  let id: String
  let tap: () -> Void
  @ViewBuilder let content: Content

  var body: some View {
    Button(action: tap) {
      HStack(alignment: .top, spacing: 12) {
        TaskBox(done: on, priority: 0).onFirstLine(of: Typography.row)
        VStack(alignment: .leading, spacing: 2) { content }
          .frame(maxWidth: .infinity, alignment: .leading)
      }
      .padding(.vertical, 8)
      .frame(minHeight: ControlSize.control)
      .contentShape(.rect)
    }
    .buttonStyle(.plain)
    .disabled(!enabled)
    .accessibilityAddTraits(on ? .isSelected : [])
    .accessibilityIdentifier(id)
  }
}

/// The question before the first request to a place: where the tasks go, the shared lists whose
/// tasks go too, Send or Cancel.
// @feature:ask.consent
struct ConsentCard: View {
  let consent: AskConsent
  let send: () -> Void
  let cancel: () -> Void

  private var place: String {
    let name = consent.provider.name
    let host = consent.host
    return switch consent.home {
    case "this":
      String(
        localized:
          "Ask sends your question and your tasks to \(name) on this device. Nothing goes to Ensydo’s servers."
      )
    case "network":
      String(
        localized:
          "Ask sends your question and your tasks to \(name) at \(host), a computer on your network. Nothing goes to Ensydo’s servers."
      )
    case "elsewhere":
      String(
        localized:
          "Ask sends your question and your tasks to \(name) at \(host). Nothing goes to Ensydo’s servers."
      )
    default:
      String(
        localized:
          "To answer, Ask sends your question and your tasks (titles, dates, priorities, tags and lists; descriptions and checklists of the ones the question is about) to \(name) at \(host). There they leave Ensydo’s encryption, and \(name)’s terms decide what it keeps."
      )
    }
  }

  var body: some View {
    AskCard(id: "ask consent") {
      AskWords(
        String(localized: "Send your tasks to \(consent.provider.name)?"), Typography.rowSemibold,
        ink: Tone.foreground, id: "ask consent heading"
      )
      .accessibilityAddTraits(.isHeader)
      Text(verbatim: place).type(Typography.body).foregroundStyle(Tone.mutedForeground)
      if !consent.shared.isEmpty {
        Text(
          "Tasks of shared lists go too, with the names of the people in them: \(consent.shared.map(\.name).joined(separator: ", "))."
        )
        .type(Typography.body).foregroundStyle(Tone.foreground)
        .accessibilityIdentifier("ask consent shared")
      }
      Text("This device keeps each request for 30 days, in Settings › Assist › What was sent.")
        .type(Typography.meta).foregroundStyle(Tone.mutedForeground)
      AskButtons {
        WideButton("Cancel", quiet: true, action: cancel).accessibilityIdentifier("ask consent cancel")
        WideButton("Send", action: send).accessibilityIdentifier("ask consent send")
      }
    }
  }
}

/// What Ask needs before anything can be asked, and the way to its settings.
struct AskSetupWay: View {
  let open: () -> Void

  var body: some View {
    VStack(alignment: .leading, spacing: 12) {
      Text(
        "Ask answers with a model you choose: Ollama or LM Studio on your computer, or a cloud API with your own key. Ensydo never runs one."
      )
      .type(Typography.body).foregroundStyle(Tone.mutedForeground)
      .fixedSize(horizontal: false, vertical: true)
      WideButton("Set up in Settings › Assist", action: open)
        .accessibilityIdentifier("ask setup open")
    }
  }
}

/// Steps asked for with no model picked: what that needs. Gone once there is one.
struct AskSetupSheet: View {
  @Environment(Session.self) private var session
  @Environment(\.dismiss) private var dismiss
  @State private var settings = false

  var body: some View {
    SheetForm("Choose a model first", close: { dismiss() }) {
      AskSetupWay { settings = true }
    }
    .askSettings($settings) {
      if session.ask.setup?.choice != nil { dismiss() }
    }
  }
}

extension View {
  /// Settings › Assist over what needs it, which is still there after.
  func askSettings(_ shown: Binding<Bool>, done: @escaping () -> Void = {}) -> some View {
    modifier(AskSettingsOver(shown: shown, done: done))
  }
}

private struct AskSettingsOver: ViewModifier {
  @Binding var shown: Bool
  let done: () -> Void
  /// Nil in a window that shows nothing else.
  @Environment(Ways.self) private var ways: Ways?

  func body(content: Content) -> some View {
    content.sheet(isPresented: $shown, onDismiss: done) {
      if let ways { AccountView(page: .ai).environment(ways).says() }
    }
  }
}

extension Words {
  /// Why a request failed; nil: this device's store did.
  static func ask(
    _ failure: AskFailure?, _ provider: AskProvider?, base: String, model: String
  ) -> String {
    let name = provider?.name ?? ""
    /// The server gave no words of its own: the sentence ends before them.
    func ended(_ words: String) -> String {
      let words = words.trimmingCharacters(in: .whitespacesAndNewlines)
      return words.hasSuffix(":") ? String(words.dropLast()) : words
    }
    switch failure?.kind {
    case nil: return String(localized: "That didn’t work. Try again in a moment.")
    case "unreachable":
      return String(
        localized: "Couldn’t reach \(askHost(base)). Is it running, and does it allow this app?")
    case "key":
      return String(localized: "\(name) didn’t take the key. Check it in Settings › Assist.")
    case "model":
      return String(
        localized: "\(name) doesn’t know the model “\(model)”. Pick another in Settings › Assist.")
    case "rate":
      return String(
        localized: "\(name) is busy, or the key’s limit is reached. Try again in a moment.")
    case "answer":
      return ended(String(localized: "The answer couldn’t be read: \(failure?.message ?? "")"))
    default:
      return ended(String(localized: "\(name) answered with an error: \(failure?.message ?? "")"))
    }
  }

  /// The day of a task Ask made or changes, with its time: "Tomorrow, 12:30".
  static func ask(_ day: String, _ at: String? = nil) -> String {
    let when = date(day)
    let calendar = Calendar.current
    let name =
      if calendar.isDateInToday(when) {
        String(localized: "Today")
      } else if calendar.isDateInTomorrow(when) {
        String(localized: "Tomorrow")
      } else if calendar.isDate(when, equalTo: .now, toGranularity: .year) {
        when.formatted(.dateTime.weekday(.abbreviated).day().month(.abbreviated))
      } else {
        when.formatted(.dateTime.day().month(.abbreviated).year())
      }
    return [name, at.map(time)].compactMap { $0 }.joined(separator: ", ")
  }

  static func ask(_ list: AskInList) -> String {
    let name = list.name.isEmpty ? String(localized: "Untitled") : list.name
    return list.shared ? "\(name) · \(String(localized: "shared list"))" : name
  }
}

/// Suggest steps' drafts under a task's subtasks: faded, each kept (+) or left out (×), or all at
/// once. The question before the first request to a place shows here too.
// @feature:tasks.suggest-steps
struct StepDrafts: View {
  let task: String
  let draft: StepDraft
  @Environment(Session.self) private var session

  private var ask: Ask { session.ask }

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      switch draft {
      case .asks(let consent):
        ConsentCard(consent: consent) { ask.agree(task) } cancel: { ask.drop(task) }
      case .busy:
        AskWords(String(localized: "Suggesting steps…"), Typography.body, id: "steps busy")
        WideButton("Stop", quiet: true) { ask.drop(task) }.accessibilityIdentifier("steps stop")
      case .failed(let failure):
        let choice = ask.setup?.choice
        AskWords(
          failure?.kind == "answer"
            ? String(localized: "No steps came back. Try again, or add them yourself.")
            : Words.ask(
              failure, choice?.provider, base: choice?.base ?? "", model: choice?.model ?? ""),
          Typography.body, id: "steps problem")
        AskButtons {
          discard
          WideButton("Try again", quiet: true) { ask.suggest(task) }
            .accessibilityIdentifier("steps retry")
        }
      case .steps(let steps):
        AskWords(String(localized: "Suggested steps"), Typography.label, id: "steps heading")
          .accessibilityAddTraits(.isHeader)
        VStack(spacing: 0) {
          ForEach(Array(steps.enumerated()), id: \.offset) { at, step in row(at, step) }
        }
        AskButtons {
          discard
          WideButton("Add \(steps.count) steps") { add(nil) }
            .accessibilityIdentifier("steps add all")
        }
      }
    }
  }

  private var discard: some View {
    WideButton("Discard", quiet: true) { ask.drop(task) }.accessibilityIdentifier("steps discard")
  }

  private func add(_ at: Int?) {
    for step in ask.keep(task, at) { session.keepStep(of: task, step) }
  }

  private func row(_ at: Int, _ step: String) -> some View {
    HStack(spacing: 0) {
      // Faded: a draft, not a subtask yet.
      Text(verbatim: step).type(Typography.body).foregroundStyle(Tone.mutedForeground)
        .frame(maxWidth: .infinity, alignment: .leading).padding(.vertical, 4)
        .accessibilityIdentifier("step \(at)")
      button(.add, "Add this step") { add(at) }.accessibilityIdentifier("step keep \(at)")
      button(.close, "Leave this step out") { ask.drop(task, at) }
        .accessibilityIdentifier("step drop \(at)")
    }
  }

  private func button(
    _ icon: Icon, _ name: LocalizedStringKey, action: @escaping () -> Void
  ) -> some View {
    Button(action: action) {
      Glyph(icon, 18).foregroundStyle(Tone.mutedForeground)
        .frame(width: ControlSize.control, height: ControlSize.control).contentShape(.rect)
    }
    .buttonStyle(.plain)
    .accessibilityLabel(Text(name))
  }
}
