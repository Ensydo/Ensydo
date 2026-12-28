import EnsydoKit
import SwiftUI

/// Puts a backup back: into what's here, or on the welcome screen into a new profile.
// @feature:backup.restore
struct RestoreView: View {
  @Environment(Session.self) private var session
  @Environment(\.dismiss) private var dismiss
  /// It began on the welcome screen; the app opens underneath once the data is in.
  @State private var anew: Bool?
  @State private var picking = false
  @State private var backup: PickedBackup?
  @State private var typed = ""
  @State private var busy = false
  @State private var problem: String?
  @State private var result: RestoredBackup?

  var body: some View {
    VStack(alignment: .leading, spacing: 16) {
      Text("Restore from a backup").type(Typography.sheetTitle).foregroundStyle(Tone.foreground)
      if let result {
        done(result)
      } else {
        ask
      }
      if let problem {
        Text(verbatim: problem).type(Typography.meta).foregroundStyle(Tone.destructive)
          .accessibilityIdentifier("restore problem")
      }
      buttons
    }
    .padding(.horizontal, 16)
    .padding(.top, 28)
    .padding(.bottom, 16)
    .fitted()
    .interactiveDismissDisabled(busy)
    .onAppear { if anew == nil { anew = session.phase == .welcome } }
    .onDisappear {
      // The file picker covers it too.
      if !picking { forget() }
    }
    .fileImporter(isPresented: $picking, allowedContentTypes: [.zip]) { end in
      switch end {
      case .success(let url): take(url)
      case .failure: problem = Self.words("failed")
      }
    }
  }

  @ViewBuilder private var ask: some View {
    Text(
      anew == true
        ? "Pick a backup file (ensydo-backup-….zip, from Settings › Backup & export) and type its recovery key. Its tasks are set up on this phone, without an account."
        : "Adds what’s in a backup to your data. Nothing here is replaced: where something changed since the backup, the newer change wins."
    )
    .type(Typography.body).foregroundStyle(Tone.mutedForeground)
    if let backup {
      VStack(alignment: .leading, spacing: 0) {
        if let made = backup.made {
          Text("Backup from \(made.formatted(date: .long, time: .shortened))")
            .foregroundStyle(Tone.foreground)
        }
        if backup.files > 0 {
          Text("Its attachments can’t be restored on iPhone yet: \(backup.files). Keep the file.")
            .foregroundStyle(Tone.mutedForeground)
        }
      }
      .type(Typography.body)
      .accessibilityIdentifier("picked backup")
      RecoveryKeyField(typed: $typed, go: restore)
    }
  }

  private func done(_ result: RestoredBackup) -> some View {
    VStack(alignment: .leading, spacing: 4) {
      Text("Restored: \(result.restored) new or newer than here.").foregroundStyle(Tone.foreground)
      if result.inDrafts > 0 {
        Text("Kept in Drafts: \(result.inDrafts) you had deleted for good.")
      }
      if result.skipped > 0 {
        Text("Left out (unreadable, or lists you can’t edit): \(result.skipped).")
      }
      if let files = backup?.files, files > 0 {
        Text("Attachments not restored: \(files). Keep the backup file.")
      }
    }
    .type(Typography.body).foregroundStyle(Tone.mutedForeground)
    .accessibilityElement(children: .combine)
    .accessibilityIdentifier("restored")
  }

  @ViewBuilder private var buttons: some View {
    if result != nil {
      WideButton("Done") { dismiss() }
    } else {
      if backup != nil {
        WideButton(busy ? "Restoring…" : "Restore", action: restore)
          .disabled(busy || typed.allSatisfy(\.isWhitespace))
          .accessibilityIdentifier("restore now")
        WideButton("Choose another file", quiet: true) { picking = true }.disabled(busy)
      } else {
        WideButton("Choose backup file") { picking = true }.disabled(busy)
          .accessibilityIdentifier("choose backup")
      }
      WideButton("Cancel", quiet: true) { dismiss() }.disabled(busy)
    }
  }

  private func take(_ url: URL) {
    (busy, problem) = (true, nil)
    Task {
      switch await PickedBackup.take(url) {
      case .success(let picked):
        forget()
        backup = picked
      case .failure(let error): problem = Self.words(error.code)
      }
      busy = false
    }
  }

  private func restore() {
    guard let backup, !busy, !typed.allSatisfy(\.isWhitespace) else { return }
    (busy, problem) = (true, nil)
    Task {
      switch await session.restore(backup, recoveryKey: typed) {
      case .success(let end): (result, typed) = (end, "")
      case .failure(let error): problem = Self.words(error.code)
      }
      busy = false
    }
  }

  private func forget() {
    backup?.discard()
  }

  private static func words(_ code: String) -> String {
    switch code {
    case "not_a_backup": String(localized: "This isn’t a backup of this app.")
    case "backup_too_new":
      String(localized: "This backup was made by a newer version of the app. Update the app first.")
    case "wrong_recovery_key", "malformed_recovery_key":
      String(localized: "That recovery key doesn’t open this backup.")
    case "other_keys":
      String(
        localized:
          "This backup belongs to another account or profile. It can’t be added to this one.")
    default: String(localized: "Couldn’t restore the backup.")
    }
  }
}
