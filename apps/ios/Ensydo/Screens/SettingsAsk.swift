import EnsydoKit
import SwiftUI

/// Settings › Assist: the model Ask uses, and what was sent to it.
struct AskSettings: View {
  @Environment(Session.self) private var session

  var body: some View {
    List {
      AskModelGroup(ask: session.ask)
      SentGroup(ask: session.ask)
    }
    .settingsList()
    .scrollDismissesKeyboard(.interactively)
    .onDisappear { session.ask.leaveSettings() }
  }
}

/// Where the model runs, its key or token, its address where that can be changed, and the model:
/// from the place's own list once it's loaded. The core keeps the key sealed on this device and
/// gives it back to no one: here it only says that there is one.
// @feature:ask.model-settings
private struct AskModelGroup: View {
  @Bindable var ask: Ask
  @FocusState private var focus: String?

  private var busy: Bool { ask.status == .busy }
  private func blank(_ text: String) -> Bool { text.allSatisfy(\.isWhitespace) }

  var body: some View {
    SettingsGroup("Model for Ask") {
      Picker("Where it runs", selection: .init(get: { ask.provider }, set: { ask.pick($0) })) {
        Text("Not set up").tag(AskProvider?.none)
        ForEach(AskProvider.allCases) { Text(verbatim: $0.name).tag(Optional($0)) }
      }
      .accessibilityIdentifier("ask provider")
      if let provider = ask.provider {
        key(provider)
        if let page = provider.keysURL {
          Link(destination: page) {
            Text("Get a key").foregroundStyle(Tone.primaryText)
              .frame(maxWidth: .infinity, alignment: .leading)
          }
          .accessibilityIdentifier("ask get key")
        }
        if provider.editable {
          VStack(alignment: .leading, spacing: 6) {
            FormField(
              "Address", .init(get: { ask.base }, set: { ask.address($0) }), .server,
              id: "ask address", focus: $focus)
            hint("Where its API answers, e.g. http://my-computer.local:11434/v1.")
            hint("Plain http only to a computer on your network.")
          }
        }
        if ask.models.isEmpty {
          FormField("Model", $ask.model, id: "ask model", focus: $focus)
        } else {
          Picker("Model", selection: $ask.model) {
            // (Typed since the list came: it's still shown as what's picked.)
            if !ask.models.contains(ask.model) { Text(verbatim: ask.model).tag(ask.model) }
            ForEach(ask.models, id: \.self) { Text(verbatim: $0).tag($0) }
          }
          .accessibilityIdentifier("ask model pick")
        }
        SettingsAction("Load the list", id: "ask load") {
          focus = nil
          ask.loadModels()
        }
        .disabled(busy || blank(ask.base))
        FormButton("Save", busy: busy) {
          focus = nil
          ask.save()
        }
        .disabled(blank(ask.model) || blank(ask.base))
        .padding(.vertical, 4)
        .accessibilityIdentifier("ask save")
      }
      if let said {
        AskWords(
          said.words, ink: said.bad ? Tone.destructive : Tone.mutedForeground, id: "ask status")
      }
      if ask.setup?.choice != nil {
        SettingsAction("Stop using it on this device", id: "ask remove", destructive: true) {
          focus = nil
          ask.remove()
        }
      }
    }
  }

  private func key(_ provider: AskProvider) -> some View {
    VStack(alignment: .leading, spacing: 6) {
      FormField(
        provider.needsKey ? "API key" : "Token", $ask.key, .secret, id: "ask key", focus: $focus,
        // One is kept: it isn't shown to anyone again.
        prompt: ask.keyKept ? "••••••••" : "")
      if provider.needsKey {
        hint("Kept sealed on this device and sent only to \(provider.name).")
      } else {
        hint("Only if your server asks for one.")
      }
    }
  }

  private func hint(_ words: LocalizedStringKey) -> some View {
    Text(words).type(Typography.meta).foregroundStyle(Tone.mutedForeground)
      .fixedSize(horizontal: false, vertical: true)
  }

  private var said: (words: String, bad: Bool)? {
    switch ask.status {
    case nil, .busy: nil
    case .saved(let name):
      (String(localized: "Saved. Ask uses \(name) on this device."), false)
    case .noModels: (String(localized: "No models listed: type one."), false)
    case .wrong(.address):
      (
        String(
          localized: "That address can’t be used: https, or http to a computer on your network."),
        true
      )
    case .wrong(.model): (String(localized: "Enter a model first."), true)
    case .wrong(.key): (String(localized: "Enter the API key first."), true)
    case .failed(let failure):
      (Words.ask(failure?.ofList, ask.provider, base: ask.base, model: ask.model), true)
    }
  }
}

/// What was sent: every request of the last 30 days, kept sealed on this device only.
// @feature:ask.sent-log
private struct SentGroup: View {
  let ask: Ask
  @State private var shown = Self.few
  private static let few = 20

  var body: some View {
    SettingsGroup(
      "What was sent", hint: "Every request of the last 30 days, kept sealed on this device only."
    ) {
      if ask.sentFailed {
        AskWords(
          String(
            localized:
              "This list couldn’t be read. Nothing is sent to your model until it can be, or you clear it."
          ), ink: Tone.destructive, id: "ask sent unread")
      } else if ask.sent?.isEmpty == true {
        Text("Nothing sent yet.").type(Typography.meta).foregroundStyle(Tone.mutedForeground)
          .accessibilityIdentifier("ask sent none")
      }
      let sent = ask.sentFailed ? [] : ask.sent ?? []
      ForEach(sent.prefix(shown)) { entry in
        Button { ask.open(entry) } label: {
          VStack(alignment: .leading, spacing: 0) {
            Text(verbatim: entry.place).type(Typography.row).foregroundStyle(Tone.foreground)
              .multilineTextAlignment(.leading)
            Text(verbatim: entry.moment).type(Typography.meta)
              .foregroundStyle(Tone.mutedForeground)
          }
          .frame(maxWidth: .infinity, alignment: .leading)
          .contentShape(.rect)
        }
        .accessibilityIdentifier("ask sent entry")
      }
      if sent.count > shown {
        SettingsAction("Show older ones", id: "ask sent older") { shown += Self.few }
      }
      if ask.sentFailed || !sent.isEmpty {
        SettingsAction("Clear the list", id: "ask sent clear", destructive: true) {
          ask.clearSent()
        }
      }
    }
    // (Once the core is there.)
    .task(id: ask.setup != nil) { if ask.setup != nil { ask.loadSent() } }
    .sheet(item: .init(get: { ask.opened?.entry }, set: { if $0 == nil { ask.closeSent() } })) {
      SentSheet(ask: ask, entry: $0)
    }
  }
}

/// One request, word for word as it went out.
private struct SentSheet: View {
  let ask: Ask
  let entry: AskEntry
  @Environment(\.dismiss) private var dismiss

  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: 12) {
          Text(verbatim: "\(entry.place) · \(entry.moment)").type(Typography.meta)
            .foregroundStyle(Tone.mutedForeground)
          if let text = ask.opened?.text {
            if text.isEmpty {
              AskWords(
                String(localized: "This request isn’t kept any more, or couldn’t be read."),
                Typography.body, id: "ask sent gone")
            } else {
              Text(verbatim: text).type(Typography.body).foregroundStyle(Tone.foreground)
                .textSelection(.enabled)
                .accessibilityIdentifier("ask sent text")
            }
          } else {
            ProgressView().frame(maxWidth: .infinity)
          }
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
      }
      .navigationTitle("What was sent")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar { Button("Done") { dismiss() } }
    }
    .presentationDetents([.medium, .large])
    .presentationDragIndicator(.visible)
    .presentationBackground(Tone.card)
    .secretWhenLeft()
  }
}

extension AskEntry {
  /// "Ollama · llama3.2 · localhost:11434".
  fileprivate var place: String {
    [provider?.name ?? host, model, provider?.editable == true ? host : nil]
      .compactMap { $0 }.joined(separator: " · ")
  }

  fileprivate var moment: String {
    Formats.shared.moment(Date(timeIntervalSince1970: Double(at) / 1000))
  }
}
