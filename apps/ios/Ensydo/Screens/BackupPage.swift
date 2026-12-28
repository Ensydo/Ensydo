import EnsydoKit
import SwiftUI

/// Settings, Backup & export: an encrypted file of everything, putting one back, and starting over.
struct BackupPage: View {
  private enum Sheet: String, Identifiable {
    /// The first key, with the backup right after it; and a new one in its place.
    case firstKey, newKey, restore
    var id: String { rawValue }
  }

  @Environment(Session.self) private var session
  /// Nil until the core has said.
  @State private var hasKey: Bool?
  @State private var sheet: Sheet?
  @State private var running = false
  @State private var made: MadeBackup?
  @State private var saving = false
  @State private var saved: MadeBackup?
  @State private var problem: String?
  /// Its key is saved: the backup follows once the sheet is away.
  @State private var next = false
  @State private var deleting = false

  private var local: Bool { session.server == nil }

  var body: some View {
    SettingsGroup("Backup", hint: hint) {
      VStack(alignment: .leading, spacing: 12) {
        Text("Encrypted backup file").type(Typography.row).foregroundStyle(Tone.foreground)
        // @feature:backup.download
        WideButton(running ? "Backing up…" : "Download") {
          if hasKey == true { backUp() } else { sheet = .firstKey }
        }
        .disabled(running || hasKey == nil)
        .accessibilityIdentifier("backup")
        if let problem {
          Text(verbatim: problem).type(Typography.meta).foregroundStyle(Tone.destructive)
            .accessibilityIdentifier("backup problem")
        }
        if let saved {
          VStack(alignment: .leading, spacing: 0) {
            Text("Backed up (\(saved.bytes.formatted(.byteCount(style: .file)))).")
            if saved.skipped > 0 {
              Text("Left out because they couldn’t be read: \(saved.skipped).")
            }
          }
          .type(Typography.meta).foregroundStyle(Tone.mutedForeground)
          .accessibilityIdentifier("backed up")
        }
      }
      .padding(.vertical, 6)
      .buttonStyle(.borderless)
      .task { hasKey = await session.hasRecoveryKey() }
      .sheet(item: $sheet, onDismiss: { if next { backUp() } }) { sheet in
        switch sheet {
        case .firstKey: RecoveryKeySheet(first: true) { (hasKey, next) = (true, true) }
        case .newKey: RecoveryKeySheet(first: false) {}
        case .restore: RestoreView()
        }
      }
      .fileMover(isPresented: $saving, file: made?.file) { end in
        switch end {
        case .success: saved = made
        case .failure: problem = String(localized: "Couldn’t save the backup.")
        }
        forget()
      } onCancellation: {
        forget()
      }
    }

    if local, hasKey == true {
      SettingsGroup(
        hint:
          "Replaces the recovery key your backups open with. Backups made before still open with the old one only."
      ) {
        Button("New recovery key") { sheet = .newKey }
          .foregroundStyle(Tone.foreground)
          .accessibilityIdentifier("new recovery key")
      }
    }

    SettingsGroup(
      hint:
        "Adds what’s in a backup to your data. Nothing here is replaced: where something changed since the backup, the newer change wins."
    ) {
      Button("Restore from backup") { sheet = .restore }
        .foregroundStyle(Tone.foreground)
        .accessibilityIdentifier("restore")
    }

    // With an account, logging out takes the data off this phone.
    if local {
      // @feature:settings.local-delete
      SettingsGroup(
        hint:
          "Deletes your tasks, lists and settings from this phone and starts over. They’re only here: without a backup they’re gone for good."
      ) {
        Button("Delete everything", role: .destructive) { deleting = true }
          .foregroundStyle(Tone.destructive)
          .accessibilityIdentifier("delete everything")
          .confirmationDialog(
            "Delete everything on this phone?", isPresented: $deleting, titleVisibility: .visible
          ) {
            Button("Delete everything", role: .destructive, action: deleteAll)
          } message: {
            Text("Your tasks are only on this phone. Without a backup they’re gone for good.")
          }
      }
    }
  }

  private var hint: LocalizedStringKey {
    hasKey == false
      ? "An encrypted copy of your tasks as a file; attachments aren’t in it yet. It opens with a recovery key, which you note down once, before the first backup."
      : "An encrypted copy of your tasks; attachments aren’t in it yet. Only your recovery key opens it. Keep it somewhere safe: it brings your tasks to a new phone or account, even without a server."
  }

  private func backUp() {
    (next, running, problem, saved) = (false, true, nil, nil)
    Task {
      switch await session.makeBackup() {
      case .success(let backup): (made, saving) = (backup, true)
      case .failure: problem = String(localized: "Couldn’t make the backup.")
      }
      running = false
    }
  }

  /// Moved or not, its copy in the app goes.
  private func forget() {
    made?.discard()
    made = nil
  }

  private func deleteAll() {
    Task {
      if await session.deleteLocal() != nil {
        problem = String(localized: "Couldn’t delete it. Try again.")
      }
    }
  }
}
