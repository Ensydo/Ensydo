import EnsydoKit
import SwiftUI

/// A new recovery key: shown, then typed in again, which proves the user has it.
struct RecoveryKeySteps: View {
  let key: String
  /// What it's for, where it's shown.
  let about: LocalizedStringKey
  let done: LocalizedStringKey
  /// Takes the key as typed; what went wrong, in words.
  let save: (String) async -> String?

  @State private var typing = false
  @State private var typed = ""
  @State private var problem: String?
  @State private var busy = false
  @State private var copied = false
  @FocusState private var focus: String?

  var body: some View {
    if typing { again } else { shown }
  }

  @ViewBuilder private var shown: some View {
    FormText(about)
    FormCard {
      KeyBox(lines: KeyBox.lines(of: key))
        .accessibilityElement(children: .ignore)
        .accessibilityIdentifier("key")
        .accessibilityLabel("Recovery key")
        .accessibilityValue(key)
      HStack(spacing: 8) {
        WideButton(copied ? "Copied" : "Copy", quiet: true) {
          Pasteboard.secret(key)
          copied = true
        }
        .task(id: copied) {
          guard copied, (try? await Task.sleep(for: .seconds(2))) != nil else { return }
          copied = false
        }
        // Files, a password manager, the printer: iOS has them all behind one button.
        ShareWide(name: "Save or print", text: file, title: "Ensydo recovery key")
      }
    }
    WideButton("I saved it") {
      problem = nil
      typing = true
    }
    .accessibilityIdentifier("key saved")
  }

  @ViewBuilder private var again: some View {
    FormText("To make sure it’s saved. Paste it or type it, with or without the dashes.")
    FormCard {
      FormField("Recovery key", $typed, .key, id: "recovery key", focus: $focus)
      FormError(words: problem)
    }
    FormButton(done, busy: busy, action: finish)
      .disabled(typed.isEmpty)
      .accessibilityIdentifier("key done")
      .onAppear { focus = "recovery key" }
    TextAction("Show the key again") { typing = false }.frame(maxWidth: .infinity).disabled(busy)
  }

  private func finish() {
    guard !busy else { return }
    guard Session.sameKey(typed, key) else {
      problem = String(localized: "That’s not the same key. Check it and try again.")
      return
    }
    busy = true
    problem = nil
    Task {
      problem = await save(typed)
      busy = false
    }
  }

  /// What's handed on: the key with what it's good for.
  private var file: String {
    String(
      localized:
        "Ensydo recovery key\n\n\(key)\n\nIf you forget your password, this key is the only way to get your data back. Nobody else can, not even the server’s admin.\nKeep it somewhere safe, e.g. in a password manager."
    )
  }
}

/// A new account's first page: its recovery key, before any task.
// @feature:backup.recovery-key
struct NewRecoveryKeyPage: View {
  let key: String
  @Environment(Session.self) private var session

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 16) {
        Text("Save your recovery key").type(Typography.title).foregroundStyle(Tone.foreground)
          .accessibilityAddTraits(.isHeader)
          .padding(.top, 32)
        RecoveryKeySteps(
          key: key,
          about:
            "If you forget your password, this key is the only way back to your tasks. Nobody else can recover them, not even the server’s admin.",
          done: "Finish setup"
        ) { _ in
          session.keptRecoveryKey()
          return nil
        }
      }
      .padding(.horizontal, 16)
      .padding(.bottom, 20)
      .frame(maxWidth: 480)
      .frame(maxWidth: .infinity)
    }
    .scrollDismissesKeyboard(.interactively)
    .background(Tone.ground.ignoresSafeArea())
  }
}
