import EnsydoKit
import SwiftUI

/// A task's comments on its card, oldest first, and the field to write the next one.
// @feature:comments.add
struct CommentsView: View {
  let card: TaskCard
  /// Counts up: the next one is to be typed.
  var writing = 0
  /// The one a link led to.
  var lit: String?
  @AccessibilityFocusState private var spoken: String?
  @Environment(Session.self) private var session
  @Environment(\.scenePhase) private var scene
  /// Those new when the card opened keep their dot after they're marked read.
  @State private var fresh: Set<String> = []

  private struct Read: Equatable {
    let upTo: String?
    let active: Bool
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 12) {
      Text("Comments").type(Typography.label).foregroundStyle(Tone.mutedForeground)
        .accessibilityAddTraits(.isHeader)
      ForEach(card.comments) { comment in
        CommentRow(
          comment: comment, on: card.id, task: card.code, linked: card.linked,
          new: comment.unread || fresh.contains(comment.id),
          unsaved: card.unsaved(of: comment, in: session.unsavedComments)
        )
        .background {
          Tone.primary.opacity(lit == comment.id ? 0.12 : 0)
            .clipShape(.rect(cornerRadius: Corner.tile, style: .continuous)).padding(-8)
        }
        .accessibilityFocused($spoken, equals: comment.id)
      }
      Composer(card: card, writing: writing)
    }
    .onChange(of: lit) { if let lit { spoken = lit } }
    // @feature:comments.unread
    .task(id: Read(upTo: card.readUpTo, active: scene == .active)) {
      guard scene == .active, let upTo = card.readUpTo else { return }
      fresh.formUnion(card.comments.filter(\.unread).map(\.id))
      session.read(commentsOn: card.id, upTo: upTo)
    }
  }
}

/// Brings the card to the comment a link asked for and lights it. One that isn't there yet may still
/// come from the server: it's waited for, a minute at most.
// @feature:comments.links
struct Aiming: ViewModifier {
  let card: TaskCard
  let scroller: ScrollViewProxy
  @Binding var whole: Bool
  @Binding var lit: String?
  @Environment(OpenCard.self) private var open
  @Environment(\.accessibilityReduceMotion) private var still

  private struct Ask: Equatable {
    let aim: OpenCard.Aim?
    let comment: String?
  }

  private var ask: Ask {
    let aim = open.aim.flatMap { $0.task == card.id ? $0 : nil }
    return Ask(aim: aim, comment: aim.flatMap { aim in card.comments.first { $0.code == aim.code }?.id })
  }

  func body(content: Content) -> some View {
    content
      .task(id: ask) { await go(ask) }
      .task(id: lit) {
        guard lit != nil else { return }
        try? await Task.sleep(for: .seconds(2))
        if !Task.isCancelled { withAnimation(.easeOut(duration: 0.6)) { lit = nil } }
      }
      .onDisappear { if open.aim?.task == card.id { open.aim = nil } }
  }

  private func go(_ ask: Ask) async {
    guard ask.aim != nil else { return }
    guard let comment = ask.comment else {
      try? await Task.sleep(for: .seconds(60))
      if !Task.isCancelled { open.aim = nil }
      return
    }
    // The card arrives and grows first: then the comment stays where it's brought.
    whole = true
    try? await Task.sleep(for: .milliseconds(600))
    if Task.isCancelled { return }
    withAnimation(still ? nil : .snappy) {
      scroller.scrollTo(comment, anchor: .center)
      lit = comment
    }
    open.aim = nil
  }
}

private struct CommentRow: View {
  let comment: TaskCard.Comment
  /// The task it's on.
  let on: String
  /// The task's code, for a link to it.
  let task: String
  let linked: [LinkedTask]
  let new: Bool
  /// An edit of it that couldn't be saved.
  let unsaved: CommentEdit?
  @Environment(Session.self) private var session
  /// Its text while it's being edited.
  @State private var edited: Typed?
  /// The one it's shown from.
  @State private var store: String?
  @FocusState private var typing: Bool

  private struct Again: Equatable {
    let edit: CommentEdit?
    let busy: Bool
  }

  private var who: String {
    if comment.own { return String(localized: "You") }
    return comment.name.isEmpty ? String(localized: "Someone") : comment.name
  }

  private var link: URL? {
    session.link(to: task).flatMap { URL(string: "\($0.absoluteString)#c-\(comment.code)") }
  }

  var body: some View {
    HStack(alignment: .top, spacing: 10) {
      Face(avatar: comment.avatar, size: 28)
      VStack(alignment: .leading, spacing: 2) {
        HStack(spacing: 6) {
          Text(who).type(Typography.label).foregroundStyle(Tone.foreground).lineLimit(1)
          Text(
            comment.editedAt == nil
              ? Words.ago(comment.ago) : "\(Words.ago(comment.ago)) · \(String(localized: "edited"))"
          )
          .type(Typography.xs).foregroundStyle(Tone.mutedForeground).lineLimit(1)
          if new {
            Circle().fill(Tone.primary).frame(width: 6, height: 6).accessibilityHidden(true)
            Text("New").type(Typography.xs).foregroundStyle(Tone.primaryText)
          }
          Spacer(minLength: 0)
          if edited == nil, comment.own || link != nil || !links.isEmpty { menu }
        }
        .frame(minHeight: 20)
        if edited != nil {
          editor
        } else if !comment.body.isEmpty {
          NoteView(markdown: comment.body, linked: linked)
        }
        if !comment.files.isEmpty {
          FilesView(
            files: comment.files, item: comment.id,
            edited: comment.own ? session.files.edits(on: comment.id) : nil
          )
          .padding(.top, 4)
        }
      }
    }
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("comment \(comment.body)")
    .unsaved(edited?.changed ?? false)
    // Closed over an edit, it's gone on with when the card is open again.
    .onAppear {
      store = session.openStore
      resume()
    }
    .onChange(of: Again(edit: unsaved, busy: edited?.changed ?? false), initial: true) { resume() }
    .onDisappear {
      if let edited, edited.changed { session.leave(edited, of: comment.id, in: store) }
    }
  }

  /// What was typed and isn't saved is in its field again: the one its card closed over first, then
  /// one that couldn't be saved, at once or after one begun since.
  private func resume() {
    var typed = edited
    if typed == nil, let left = session.takeEdit(of: comment.id) {
      typed = left
      edited = left
    }
    guard let edit = unsaved, !(typed?.changed ?? false) else { return }
    var again = Typed(edit.over)
    again.text = edit.text
    edited = again
    session.reopened(edit)
  }

  private func save() {
    if let was = edited?.over, let text = edited?.take(cleaned: Typed.trimmed) {
      session.edit(comment, on: on, text, over: was)
    }
    edited = nil
  }

  /// Those written in it, each once.
  private var links: [NoteText.Piece] {
    guard comment.body.contains("://") || comment.body.contains("www."),
      let note = NoteText(comment.body, server: session.server)
    else { return [] }
    return note.links(linking: linked)
  }

  // @feature:comments.links
  @ViewBuilder private var copies: some View {
    let links = links
    if links.count == 1, let url = links[0].url {
      Button { UIPasteboard.general.url = url } label: {
        Label { Text("Copy link in this comment") } icon: { Icon.link.image() }
      }
    } else if !links.isEmpty {
      Menu {
        ForEach(links, id: \.url) { link in
          Button(link.text) { UIPasteboard.general.url = link.url }
        }
      } label: {
        Label { Text("Copy a link in this comment") } icon: { Icon.link.image() }
      }
    }
  }

  // @feature:comments.reply-edit-delete
  private var menu: some View {
    HeldMenu {
      if let link {
        Button { UIPasteboard.general.url = link } label: {
          Label { Text("Copy link to this comment") } icon: { Icon.link.image() }
        }
      }
      copies
      if comment.own {
        Button {
          edited = Typed(comment.body)
          // Its field is there from the next frame on.
          Task { typing = true }
        } label: {
          Label { Text("Edit comment") } icon: { Icon.edit.image() }
        }
        Button(role: .destructive) { session.delete(comment, on: on) } label: {
          Label { Text("Delete comment") } icon: { Icon.trash.image() }
        }
      }
    } label: {
      Glyph(.more, 16).foregroundStyle(Tone.mutedForeground)
        .frame(width: 44, height: 44).contentShape(.rect)
        // Taller than its line, which stays as low as another's.
        .padding(.vertical, -12).padding(.trailing, -14)
    }
    .buttonStyle(.plain)
    .accessibilityLabel("Comment menu")
    .accessibilityIdentifier("comment menu")
  }

  private var editor: some View {
    VStack(alignment: .trailing, spacing: 0) {
      TextField(
        "Edit comment", text: .init(get: { edited?.text ?? "" }, set: { edited?.text = $0 }),
        axis: .vertical
      )
      .type(Typography.body)
      .focused($typing)
      .savesByKey(typing) {
        if !cannot { save() }
        return true
      }
      .padding(.horizontal, 10).padding(.vertical, 6)
      .background(Tone.muted, in: .rect(cornerRadius: Corner.tile, style: .continuous))
      .accessibilityIdentifier("edit comment")
      HStack(spacing: 4) {
        Button("Cancel") { edited = nil }.foregroundStyle(Tone.mutedForeground)
          .frame(minWidth: 44, minHeight: 44).padding(.horizontal, 8)
        Button("Save", action: save)
        .foregroundStyle(Tone.primaryText)
        .frame(minWidth: 44, minHeight: 44).padding(.horizontal, 8)
        // One with files may be without words.
        .disabled(cannot)
      }
      .type(Typography.rowMedium)
      .buttonStyle(.plain)
    }
  }

  private var cannot: Bool {
    (edited?.text ?? "").allSatisfy(\.isWhitespace) && comment.files.isEmpty
  }
}

/// The next comment: its words, kept on this device until they're sent, and its files.
// @feature:comments.draft
private struct Composer: View {
  let card: TaskCard
  let writing: Int
  @Environment(Session.self) private var session
  @Environment(\.scenePhase) private var scene
  @State private var text: String
  /// What the core has of it.
  @State private var kept: String
  /// Files picked for it are still being copied: it waits for them.
  @State private var copying = false
  @State private var attaching: AttachWay?
  @FocusState private var typing: Bool

  init(card: TaskCard, writing: Int) {
    self.card = card
    self.writing = writing
    _text = State(initialValue: card.draft ?? "")
    _kept = State(initialValue: card.draft ?? "")
  }

  private var held: CommentFiles { session.files.comments[card.id] ?? CommentFiles() }
  private var words: String { text.trimmingCharacters(in: .whitespacesAndNewlines) }
  private var ready: Bool {
    !held.sending && !copying && (!words.isEmpty || !held.files.isEmpty)
  }

  var body: some View {
    let held = held
    VStack(alignment: .leading, spacing: 4) {
      VStack(alignment: .leading, spacing: 6) {
        HStack(alignment: .bottom, spacing: 8) {
          TextField(
            card.comments.isEmpty ? "Add a comment" : "Reply…", text: $text,
            prompt: .quiet(card.comments.isEmpty ? "Add a comment" : "Reply…"), axis: .vertical
          )
          .type(Typography.body)
          .focused($typing)
          .savesByKey(typing) {
            // Asked before: sent, there's nothing in it any more.
            let mine = ready || copying || self.held.sending
            if ready { send() }
            return mine
          }
          .padding(.vertical, 4)
          // They go with the files: nothing typed meanwhile is lost.
          .disabled(held.sending)
          .accessibilityIdentifier("add comment")
          if !held.sending {
            AttachButton(
              purpose: .init(task: card.id, comment: true), way: $attaching,
              beside: held.files.map(\.name), copying: $copying
            ) { files in
              session.files.add(files, toCommentOn: card.id)
            } label: {
              Glyph(.attachment, 16).foregroundStyle(Tone.mutedForeground)
                .frame(width: 28, height: 28).padding(8).contentShape(.rect).padding(-8)
            }
            .accessibilityIdentifier("comment attach")
          }
          SendButton(ready: ready, send: send)
            .accessibilityLabel("Send comment")
            .accessibilityIdentifier("send comment")
        }
        if !held.files.isEmpty { chips(held) }
        if held.sending { progress(held) }
      }
      .padding(.leading, 10)
      .padding(4)
      .background(Tone.muted, in: .rect(cornerRadius: Corner.tile, style: .continuous))
      .takesFiles($attaching, off: held.sending || copying, corner: Corner.tile)
      if let problem = held.problem { Problem(verbatim: Words.file(problem: problem)) }
    }
    .task(id: text) {
      try? await Task.sleep(for: .milliseconds(300))
      if !Task.isCancelled { keep() }
    }
    .onChange(of: writing) { typing = true }
    .onChange(of: scene) { if scene != .active { keep() } }
    .onDisappear(perform: keep)
    // Written on another card of this app, or read late from the store.
    .onChange(of: card.draft) { if !typing, text == kept { (text, kept) = (card.draft ?? "", card.draft ?? "") } }
  }

  private func keep() {
    guard text != kept else { return }
    kept = text
    session.draft(text, on: card.id)
  }

  private func send() {
    guard !held.files.isEmpty else {
      session.comment(on: card.id, words)
      return empty()
    }
    keep()
    // The session lets the draft go, here or not: a card opened anew doesn't have it again.
    Task { if await session.commentWithFiles(on: card.id, words) { empty() } }
  }

  private func empty() {
    text = ""
    typing = false
    keep()
  }

  private func chips(_ held: CommentFiles) -> some View {
    Flow(spacing: 6) {
      ForEach(held.files) { file in
        HStack(spacing: 0) {
          Text(file.name).type(Typography.xs).foregroundStyle(Tone.foreground)
            .lineLimit(1).truncationMode(.middle)
            .padding(.vertical, 5)
          if held.sending {
            Color.clear.frame(width: 8, height: 1)
          } else {
            Button { session.files.remove(file, fromCommentOn: card.id) } label: {
              Glyph(.close, 12).foregroundStyle(Tone.mutedForeground)
                .frame(width: 26, height: 26).padding(.vertical, 9).contentShape(.rect)
                .padding(.vertical, -9)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Remove \(file.name)")
          }
        }
        .padding(.leading, 8)
        .background(Tone.fillQuiet, in: .rect(cornerRadius: Corner.row, style: .continuous))
      }
    }
    .padding(.trailing, 6).padding(.bottom, 2)
  }

  private func progress(_ held: CommentFiles) -> some View {
    HStack(spacing: 8) {
      ShareBar(share: held.share)
      Text(held.share, format: .percent.precision(.fractionLength(0))).type(Typography.xs)
        .foregroundStyle(Tone.mutedForeground).monospacedDigit()
      Button("Cancel") { session.files.cancelComment(on: card.id) }
        .type(Typography.xs).foregroundStyle(Tone.primaryText)
        .buttonStyle(.plain)
        .frame(minHeight: 28)
    }
    .padding(.trailing, 6).padding(.bottom, 2)
    .accessibilityElement(children: .contain)
    .accessibilityLabel("Uploading files")
  }
}
