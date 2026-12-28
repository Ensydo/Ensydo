import EnsydoKit
import SwiftUI
import UniformTypeIdentifiers

/// A new recovery key for a profile without an account: shown to be noted, then, out of sight,
/// typed in again before it's the one the backups open with.
// @feature:backup.local-setup
// @feature:backup.recovery-key-new
struct RecoveryKeySheet: View {
  let first: Bool
  let done: () -> Void

  @Environment(Session.self) private var session
  @Environment(\.dismiss) private var dismiss
  // Only in memory, and only while it's open.
  @State private var key: String?
  @State private var confirming = false
  @State private var typed = ""
  @State private var problem: String?
  @State private var busy = false
  @State private var copied = false
  @State private var exporting = false
  @FocusState private var focused: Bool

  var body: some View {
    VStack(alignment: .leading, spacing: 16) {
      if confirming { check } else { show }
      if let problem {
        Text(verbatim: problem).type(Typography.meta).foregroundStyle(Tone.destructive)
          .accessibilityIdentifier("key problem")
      }
      WideButton("Cancel", quiet: true) { dismiss() }.disabled(busy)
    }
    .padding(.horizontal, 16)
    .padding(.top, 28)
    .padding(.bottom, 16)
    .fitted()
    // While the key shows, only the buttons close it.
    .interactiveDismissDisabled(key != nil)
    .task {
      guard key == nil else { return }
      switch await session.makeLocalRecoveryKey() {
      case .success(let new): key = new
      case .failure: problem = String(localized: "Couldn’t make a recovery key. Try again.")
      }
    }
  }

  // @feature:backup.recovery-key
  @ViewBuilder private var show: some View {
    Text("Save your recovery key").type(Typography.sheetTitle).foregroundStyle(Tone.foreground)
    Text(
      first
        ? "This is your recovery key. Keep it somewhere safe, away from this phone: without it, a backup can’t be opened, and nobody can reset it."
        : "This replaces the recovery key your backups open with. Keep it somewhere safe, away from this phone. Backups made before still open with the old one only."
    )
    .type(Typography.body).foregroundStyle(Tone.mutedForeground)
    // Two groups of four to a line: never broken inside one.
    Text(verbatim: lines)
      .type(Typography.input).monospaced().foregroundStyle(Tone.foreground)
      .multilineTextAlignment(.center)
      .textSelection(.enabled)
      .frame(maxWidth: .infinity, minHeight: 88)
      .padding(.vertical, 14)
      .background(Tone.fillQuiet, in: .rect(cornerRadius: Corner.surface, style: .continuous))
      .accessibilityIdentifier("recovery key")
      .accessibilityValue(key ?? "")
    if let key {
      HStack(spacing: 8) {
        WideButton(copied ? "Copied" : "Copy", quiet: true) { copy(key) }
        WideButton("Save as file", quiet: true) { exporting = true }
      }
      .fileExporter(
        isPresented: $exporting, item: file(key), contentTypes: [.plainText],
        defaultFilename: "ensydo-recovery-key.txt"
      ) { end in
        if case .failure = end {
          problem = String(localized: "Couldn’t save the file. Copy the key instead.")
        }
      }
    }
    WideButton("I saved it") {
      (typed, problem, confirming) = ("", nil, true)
    }
    .disabled(key == nil)
    .accessibilityIdentifier("key saved")
  }

  @ViewBuilder private var check: some View {
    Text("Type your recovery key").type(Typography.sheetTitle).foregroundStyle(Tone.foreground)
    Text("To make sure it’s saved. Paste it or type it, with or without the dashes.")
      .type(Typography.body).foregroundStyle(Tone.mutedForeground)
    RecoveryKeyField(typed: $typed, go: save)
      .focused($focused)
      .onAppear { focused = true }
    WideButton(busy ? "Saving…" : "Use this key", action: save)
      .disabled(busy || typed.allSatisfy(\.isWhitespace))
      .accessibilityIdentifier("use key")
    WideButton("Show the key again", quiet: true) { (problem, confirming) = (nil, false) }
      .disabled(busy)
  }

  private var lines: String {
    let groups = (key ?? "").split(separator: "-")
    return stride(from: 0, to: groups.count, by: 2)
      .map { groups[$0..<min($0 + 2, groups.count)].joined(separator: "-") }
      .joined(separator: "\n")
  }

  /// Not to the user's other devices, and gone from the clipboard after a while.
  private func copy(_ key: String) {
    UIPasteboard.general.setItems(
      [[UTType.plainText.identifier: key]],
      options: [.localOnly: true, .expirationDate: Date.now.addingTimeInterval(300)])
    copied = true
  }

  private func file(_ key: String) -> String {
    [
      String(localized: "Ensydo recovery key"), "", key, "",
      String(
        localized:
          "It opens the backups of your tasks. Nothing else can. Keep it somewhere safe, e.g. in a password manager."
      ),
      "",
    ].joined(separator: "\n")
  }

  private func save() {
    guard !busy, !typed.allSatisfy(\.isWhitespace) else { return }
    (busy, problem) = (true, nil)
    Task {
      let code = await session.saveRecoveryKey(typed: typed)
      busy = false
      guard let code else {
        done()
        return dismiss()
      }
      problem =
        code == "not_same" || code == "malformed_recovery_key"
        ? String(localized: "That’s not the same key. Check it and try again.")
        : String(localized: "That didn’t work. (\(code))")
    }
  }
}

/// Where a recovery key is typed or pasted.
struct RecoveryKeyField: View {
  @Binding var typed: String
  let go: () -> Void

  var body: some View {
    TextField("Recovery key", text: $typed, prompt: .quiet("Recovery key"), axis: .vertical)
      .type(Typography.input).foregroundStyle(Tone.foreground)
      .textInputAutocapitalization(.characters)
      .autocorrectionDisabled()
      .keyboardType(.asciiCapable)
      .submitLabel(.go)
      .onChange(of: typed) {
        // Return, in a field that grows.
        if typed.last == "\n" {
          typed.removeLast()
          go()
        }
      }
      .padding(.horizontal, 12)
      .frame(minHeight: 48)
      .background(Tone.fillQuiet, in: .rect(cornerRadius: Corner.control, style: .continuous))
      .accessibilityIdentifier("recovery key field")
  }
}
