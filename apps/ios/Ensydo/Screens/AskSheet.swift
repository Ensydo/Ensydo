import EnsydoKit
import SwiftUI

/// Ask about your tasks: a small conversation with the model picked in Settings › Assist. The core
/// reads the tasks and sends; closing it stops a request under way, and nothing of it is kept.
// @feature:ask.ask
struct AskSheet: View {
  @Environment(Session.self) private var session
  @Environment(OpenCard.self) private var card
  @Environment(\.dismiss) private var dismiss
  @FocusState private var typing: Bool
  @State private var settings = false
  @State private var detent = Self.half
  /// Its first look is through: what comes from now on is new.
  @State private var opened = false

  private static let half = PresentationDetent.fraction(0.65)
  private var ask: Ask { session.ask }
  private var talk: AskTalk { ask.talk }
  /// None is picked, which the core has said.
  private var noModel: Bool { ask.setup != nil && ask.setup?.choice == nil }

  var body: some View {
    VStack(spacing: 0) {
      head
      ScrollViewReader { to in
        ScrollView {
          VStack(alignment: .leading, spacing: 20) {
            if noModel {
              AskSetupWay { settings = true }
            } else if talk.exchanges.isEmpty {
              Text(
                "Ask about your tasks, or have some made: “What’s due this week?”, “Plan the move as tasks.”"
              )
              .type(Typography.body).foregroundStyle(Tone.mutedForeground)
              .accessibilityIdentifier("ask intro")
            }
            ForEach(talk.exchanges) { exchange in
              ExchangeView(talk: talk, exchange: exchange, choice: ask.setup?.choice, open: open)
                .id(exchange.id)
            }
            UndoLastAsk(talk: talk)
          }
          .padding(.horizontal, 16).padding(.top, 8).padding(.bottom, 20)
          .frame(maxWidth: .infinity, alignment: .leading)
        }
        .scrollDismissesKeyboard(.interactively)
        // The conversation so far isn't read out again.
        .environment(\.askTells, opened)
        .onChange(of: talk.exchanges.last?.id) { _, last in
          guard let last else { return }
          withAnimation { to.scrollTo(last, anchor: .top) }
        }
      }
      if !noModel { field }
    }
    .presentationDetents([Self.half, .large], selection: $detent)
    .presentationDragIndicator(.visible)
    .presentationBackground(Tone.card)
    .askSettings($settings)
    .onAppear {
      opened = true
      talk.loadLast()
      if talk.exchanges.isEmpty, !noModel { typing = true }
    }
    // (Not when Settings covers it.)
    .onDisappear { talk.stop() }
  }

  private var head: some View {
    HStack(alignment: .firstTextBaseline, spacing: 12) {
      VStack(alignment: .leading, spacing: 0) {
        Text("Ask").type(Typography.sheetTitle).foregroundStyle(Tone.foreground)
          .accessibilityAddTraits(.isHeader)
        if let choice = ask.setup?.choice {
          Text("With \(choice.provider.name) · \(choice.model)")
            .type(Typography.meta).foregroundStyle(Tone.mutedForeground).lineLimit(2)
            .accessibilityIdentifier("ask with")
        }
      }
      Spacer(minLength: 0)
      TextAction("Done") { dismiss() }.accessibilityIdentifier("ask done")
    }
    .padding(.horizontal, 16).padding(.top, 12)
  }

  private var field: some View {
    @Bindable var talk = talk
    let ready = !talk.waiting && !talk.draft.allSatisfy(\.isWhitespace)
    return HStack(alignment: .bottom, spacing: 8) {
      TextField(
        "Ask about your tasks…", text: $talk.draft, prompt: .quiet("Ask about your tasks…"),
        axis: .vertical
      )
      .type(Typography.input).foregroundStyle(Tone.foreground)
      .lineLimit(1...6)
      .focused($typing)
      .padding(.vertical, 4)
      .accessibilityIdentifier("ask question")
      SendButton(ready: ready) {
        talk.send()
        typing = false
      }
      .accessibilityLabel("Ask")
      .accessibilityIdentifier("ask send")
    }
    .padding(.leading, 12).padding(.trailing, 8).padding(.vertical, 8)
    .background(Tone.muted, in: .rect(cornerRadius: Corner.tile, style: .continuous))
    .contentShape(.rect)
    .onTapGesture { typing = true }
    .padding(.horizontal, 16).padding(.vertical, 8)
  }

  /// Its card opens once the sheet is gone.
  private func open(_ task: String) {
    card.chosen = task
    dismiss()
  }
}

/// One question and what came of it.
private struct ExchangeView: View {
  let talk: AskTalk
  let exchange: AskExchange
  let choice: AskChoice?
  let open: (String) -> Void

  var body: some View {
    VStack(alignment: .leading, spacing: 12) {
      Text(verbatim: exchange.question).type(Typography.body).foregroundStyle(Tone.foreground)
        .padding(.horizontal, 12).padding(.vertical, 8)
        .background(Tone.fillQuiet, in: .rect(cornerRadius: Corner.surface, style: .continuous))
        .padding(.leading, 48)
        .frame(maxWidth: .infinity, alignment: .trailing)
        .accessibilityIdentifier("ask asked")
      switch exchange.reply {
      case .busy:
        AskWords(String(localized: "Thinking…"), Typography.body, id: "ask thinking")
        WideButton("Stop", quiet: true) { talk.stop() }.accessibilityIdentifier("ask stop")
      case .asks(let consent):
        ConsentCard(consent: consent) { talk.agree(exchange) } cancel: { talk.stop() }
      case .failed(let failure):
        AskWords(
          Words.ask(
            failure, choice?.provider, base: choice?.base ?? "", model: choice?.model ?? ""),
          Typography.body, ink: Tone.destructive, id: "ask problem")
        WideButton("Try again", quiet: true) { talk.retry(exchange) }.disabled(talk.waiting)
          .accessibilityIdentifier("ask retry")
      case .answer(let answer):
        // Plain text on purpose, no Markdown, picture or link: what others wrote in a shared list
        // can lead the model.
        if !answer.text.allSatisfy(\.isWhitespace) {
          AskWords(answer.text, Typography.body, ink: Tone.foreground, id: "ask answer")
            .textSelection(.enabled)
        }
        if !answer.tasks.isEmpty { about(answer.tasks) }
        if !answer.make.isEmpty { SuggestedTasks(talk: talk, exchange: exchange, tasks: answer.make) }
        if let changes = exchange.changes {
          ProposedChanges(talk: talk, exchange: exchange, changes: changes, more: answer.more)
        }
      }
    }
  }

  /// The tasks an answer is about: a tap opens one.
  private func about(_ tasks: [AskAbout]) -> some View {
    VStack(spacing: 0) {
      ForEach(tasks) { task in
        Button { open(task.id) } label: {
          HStack(spacing: 12) {
            Text(verbatim: named(task.title)).type(Typography.row)
              .foregroundStyle(Tone.foreground).lineLimit(2)
              .multilineTextAlignment(.leading)
              .frame(maxWidth: .infinity, alignment: .leading)
            Text(verbatim: named(task.list)).type(Typography.meta)
              .foregroundStyle(Tone.mutedForeground).lineLimit(1)
              .frame(maxWidth: 120, alignment: .trailing)
          }
          .padding(.vertical, 6)
          .frame(minHeight: ControlSize.control)
          .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("ask task \(task.title)")
      }
    }
  }

  private func named(_ name: String) -> String {
    name.isEmpty ? String(localized: "Untitled") : name
  }
}

/// Tasks the model suggests, none ticked: where each goes, whether others see it there, and its
/// whole note stand there before it's picked, as a shared list's text can lead the model.
// @feature:ask.make-tasks
private struct SuggestedTasks: View {
  let talk: AskTalk
  let exchange: AskExchange
  let tasks: [AskMade]

  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      ForEach(Array(tasks.enumerated()), id: \.offset) { at, task in
        let made = exchange.made.contains(at)
        AskTick(
          on: made || exchange.picked.contains(at), enabled: !made && !exchange.making,
          id: "ask make \(at)"
        ) {
          talk.pick(exchange, at)
        } content: {
          Text(verbatim: task.title).type(Typography.row).foregroundStyle(Tone.foreground)
          Text(verbatim: place(task)).type(Typography.meta).foregroundStyle(Tone.mutedForeground)
          if let note = task.note, !note.allSatisfy(\.isWhitespace) {
            Text(verbatim: note).type(Typography.meta).foregroundStyle(Tone.mutedForeground)
          }
        }
      }
      if !exchange.made.isEmpty {
        AskWords(String(localized: "Added \(exchange.made.count) tasks"), id: "ask made")
      }
      if exchange.makeFailed {
        AskWords(
          String(localized: "That didn’t work. Try again in a moment."), ink: Tone.destructive,
          id: "ask make failed")
      }
      if exchange.nowShared {
        AskWords(
          String(
            localized:
              "A list was shared in the meantime. Nothing was added yet: please check what’s ticked."
          ), ink: Tone.foreground, id: "ask now shared")
      }
      let picked = exchange.picked.count
      // (Made some and none ticked: nothing left to say.)
      if picked > 0 || exchange.made.isEmpty {
        WideButton(picked > 0 ? "Add \(picked) tasks" : "Pick tasks to add") {
          talk.make(exchange)
        }
        .disabled(picked == 0 || exchange.making)
        .padding(.top, 4)
        .accessibilityIdentifier("ask make add")
      }
    }
  }

  /// Where it goes, whether others see it there, and its day.
  private func place(_ task: AskMade) -> String {
    [task.list.map { Words.ask($0) } ?? String(localized: "Inbox"), task.date.map { Words.ask($0) }]
      .compactMap { $0 }.joined(separator: " · ")
  }
}
