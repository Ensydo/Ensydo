import EnsydoKit
import SwiftUI
import UniformTypeIdentifiers

/// Settings › Backup & export: an encrypted copy of everything, bringing one back, everything as
/// one readable file, and deleting it all from this device.
struct BackupPage: View {
  /// A recovery key just made, and what it's for.
  private struct NewKey: Identifiable {
    enum Reason { case download, folder, replace }
    let key: String
    let why: Reason
    /// Something waits for it; else it replaces the one there was.
    var first: Bool { why != .replace }
    var id: String { key }
  }
  /// A file on its way to where the user wants it.
  private enum Leaving {
    case backup(MadeBackup)
    case export(Export)

    var url: URL {
      switch self {
      case .backup(let made): made.url
      case .export(let export): export.url
      }
    }
  }

  /// Out of the settings, to what a restore kept in Drafts.
  let showDrafts: () -> Void
  @Environment(Session.self) private var session
  /// Kept on the device, as how it's shown is.
  @AppStorage("backup files") private var withFiles = true
  /// Whether a local profile has a key its backups open with; nil until the core said so.
  @State private var keyKnown: Bool?
  @State private var newKey: NewKey?
  /// The key is saved, and the backup can be made once its sheet is gone.
  @State private var keyIsSaved: NewKey.Reason?
  @State private var choosing = false
  @State private var folderFailed = false
  @State private var backingUp = false
  @State private var exporting = false
  @State private var leaving: Leaving?
  /// The page is there: a file made after it closed goes nowhere, and is deleted.
  @State private var here = true
  @State private var saving = false
  @State private var saved: MadeBackup?
  @State private var failed = false
  @State private var exportFailed = false
  @State private var restoring = false
  @State private var deleting = false
  @State private var unsynced: Int?
  @State private var files: Int?
  @State private var lost = false
  /// The answer to it, for the questions after.
  @State private var lostGoes: Bool?
  @State private var deleteFailed = false

  private var local: Bool { session.server == nil }
  private var needsKey: Bool { local && keyKnown != true }

  var body: some View {
    List {
      backup
      daily
      if local, keyKnown == true { replaceKey }
      restore
      export
      LostGroup()
      delete
    }
    .settingsList()
    .onAppear { here = true }
    .onDisappear { here = false }
    .task {
      keyKnown = await session.recoveryKnown()
      _ = await session.backups.look()
    }
    .sheet(item: $newKey) {
      let why = keyIsSaved
      keyIsSaved = nil
      switch why {
      case .download: make()
      case .folder: choosing = true
      case .replace, nil: break
      }
    } content: { keySheet($0) }
    .sheet(isPresented: $restoring) { RestoreSheet(merge: true, showDrafts: showDrafts) }
    .confirmationDialog(
      "\(unsynced ?? 0) changes haven’t been synced yet",
      isPresented: Binding { unsynced != nil } set: { if !$0 { unsynced = nil } },
      titleVisibility: .visible
    ) {
      Button("Log out and lose them", role: .destructive) { deleteAll(force: true) }
    }
    .leavingFiles($files) { deleteAll(force: false, dropping: true) }
    .leavingLost($lost) { deleteAll(force: false, dropping: true, lost: $0) }
    .fileMover(isPresented: $saving, file: leaving?.url) { result in
      moved((try? result.get()) != nil)
    } onCancellation: {
      forget()
    }
  }

  // MARK: Backup

  private var backup: some View {
    SettingsGroup(
      "Backup",
      hint: needsKey
        ? "An encrypted copy of your tasks, attachments included, as a file. It opens with a recovery key, which you note down once, before the first download."
        : "An encrypted copy of all your data, attachments included. Only your recovery key opens it. Keep it somewhere safe: it brings your data to a new phone or account, even without a server."
    ) {
      VStack(alignment: .leading, spacing: 12) {
        Text("Encrypted backup file").foregroundStyle(Tone.foreground)
        WideButton(backingUp ? "Backing up…" : "Download") {
          if needsKey { makeKey(.download) } else { make() }
        }
        .disabled(backingUp || exporting || (local && keyKnown == nil))
        .accessibilityIdentifier("backup")
      }
      .padding(.vertical, 6)
      // @feature:backup.include-attachments
      Toggle(isOn: $withFiles) {
        SettingsWithHint(
          "Include attachments",
          "Without them the backup is smaller, but restoring brings tasks back without their files.")
      }
      .tint(Tone.primary)
      .disabled(backingUp)
      .accessibilityIdentifier("backup files")
      if let saved {
        SettingsNote(
          String(localized: "Backed up (\(saved.bytes.formatted(.byteCount(style: .file))))."))
        if saved.skipped > 0 {
          SettingsNote(
            String(localized: "Left out because they couldn’t be read: \(saved.skipped)."), bad: true)
        }
        if saved.missing > 0 {
          SettingsNote(
            String(
              localized: "Attachments left out because they couldn’t be fetched: \(saved.missing)."),
            bad: true)
        }
      }
      if failed { SettingsNote(String(localized: "Couldn’t make the backup."), bad: true) }
    }
  }

  // @feature:backup.auto-folder
  private var daily: some View {
    let backups = session.backups
    return SettingsGroup(
      "Daily backup",
      hint:
        "Once a day, when the app is open, it saves a new backup into this folder and keeps the last two. In iCloud Drive or another cloud’s folder your backups are safe even if the phone is lost."
    ) {
      VStack(alignment: .leading, spacing: 12) {
        if let name = backups.name {
          Text("Folder: \(name)").foregroundStyle(Tone.foreground)
        } else {
          Text("No folder chosen yet.").foregroundStyle(Tone.mutedForeground)
        }
        if let last = backups.last {
          SettingsNote(
            String(
              localized:
                "Last backup: \(Formats.shared.moment(last.at)), \(last.bytes.formatted(.byteCount(style: .file)))"
            ))
          if last.skipped > 0 {
            SettingsNote(
              String(localized: "Left out because they couldn’t be read: \(last.skipped)."),
              bad: true)
          }
          if last.missing > 0 {
            SettingsNote(
              String(
                localized: "Attachments left out because they couldn’t be fetched: \(last.missing)."),
              bad: true)
          }
        }
        if let name = backups.name, backups.lost {
          SettingsNote(
            String(
              localized:
                "The app can’t save backups to \(name) any more: the folder was deleted, or the app’s access to it was taken away. Choose a folder again."
            ), bad: true)
        } else if backups.failed {
          SettingsNote(String(localized: "Couldn’t make the backup."), bad: true)
        }
        if folderFailed {
          SettingsNote(
            String(localized: "The app can’t use this folder. Choose another one."), bad: true)
        }
        if backups.name == nil || backups.lost {
          WideButton("Choose folder", action: choose).accessibilityIdentifier("backup folder")
        } else {
          WideButton(backups.running ? "Backing up…" : "Back up now") {
            Task { await session.backUpNow() }
          }
          .accessibilityIdentifier("backup now")
        }
      }
      .padding(.vertical, 6)
      .disabled(backups.running || (local && keyKnown == nil))
      // On this row, not the group, whose rows would each have their own.
      .fileImporter(isPresented: $choosing, allowedContentTypes: [.folder]) { chosen in
        guard case .success(let url) = chosen else { return }
        Task { folderFailed = await !session.chooseBackupFolder(url) }
      }
      if backups.name != nil {
        if !backups.lost {
          SettingsAction("Change folder", id: "backup folder", action: choose)
            .disabled(backups.running)
        }
        SettingsAction("Stop backing up", id: "backup stop") { session.stopBackups() }
      }
    }
  }

  private func choose() {
    folderFailed = false
    if needsKey { makeKey(.folder) } else { choosing = true }
  }

  private var replaceKey: some View {
    SettingsGroup(
      hint:
        "Replaces the recovery key your backups open with. Backups made before still open with the old one only."
    ) {
      SettingsAction("New recovery key", id: "new recovery key") { makeKey(.replace) }
        .disabled(backingUp)
    }
  }

  private func make() {
    guard !backingUp, !exporting else { return }
    backingUp = true
    (saved, failed) = (nil, false)
    Task {
      switch await session.makeBackup(withFiles: withFiles) {
      case .success(let made): offer(.backup(made))
      case .failure: failed = true
      }
      backingUp = false
    }
  }

  // @feature:backup.local-setup
  private func makeKey(_ why: NewKey.Reason) {
    (saved, failed) = (nil, false)
    Task {
      switch await session.makeLocalRecoveryKey() {
      case .success(let key): newKey = NewKey(key: key, why: why)
      case .failure: failed = true
      }
    }
  }

  private func keySheet(_ new: NewKey) -> some View {
    SheetForm(new.first ? "Recovery key" : "New recovery key", close: { newKey = nil }) {
      RecoveryKeySteps(
        key: new.key,
        about: new.first
          ? "This is your recovery key. Keep it somewhere safe, away from this device: without it, a backup can’t be opened, and nobody can reset it."
          : "Replaces the recovery key your backups open with. Backups made before still open with the old one only.",
        done: new.first ? "Finish setup" : "Use the new key"
      ) { typed in
        if await session.saveRecoveryKey(typed: typed) != nil {
          return String(localized: "That didn’t work. Try again in a moment.")
        }
        keyKnown = true
        keyIsSaved = new.why
        newKey = nil
        return nil
      }
    }
    .interactiveDismissDisabled()
  }

  // MARK: Where a file goes

  private func offer(_ file: Leaving) {
    guard here else { return drop(file) }
    leaving = file
    saving = true
  }

  private func moved(_ well: Bool) {
    switch leaving {
    case .backup(let made):
      if well {
        saved = made
        session.first.backedUp()
      } else {
        failed = true
      }
    case .export: exportFailed = !well
    case nil: break
    }
    forget()
  }

  private func forget() {
    if let leaving { drop(leaving) }
    leaving = nil
  }

  private func drop(_ file: Leaving) {
    switch file {
    case .backup(let made): session.drop(made)
    case .export(let export): session.drop(export)
    }
  }

  // MARK: The rest

  // @feature:backup.restore
  private var restore: some View {
    SettingsGroup(
      "Restore from backup",
      hint:
        "Adds what’s in a backup to your data. Nothing here is replaced: where something changed since the backup, the newer change wins."
    ) {
      SettingsAction("Choose backup file", id: "restore") { restoring = true }
        .disabled(backingUp || exporting)
    }
  }

  // @feature:backup.export-json
  private var export: some View {
    SettingsGroup(
      "Export",
      hint:
        "Download all your data as a JSON file: lists, sections, tasks with subtasks, notes, dates, repeats, reminders, tags, checklists, comments, attachment details (not the files themselves), done and trashed tasks, and routines. The file is made on this device and nothing is sent anywhere. It isn’t encrypted."
    ) {
      VStack(alignment: .leading, spacing: 12) {
        Text("All your data as a JSON file").foregroundStyle(Tone.foreground)
        WideButton("export.action", quiet: true) {
          exporting = true
          exportFailed = false
          Task {
            if let made = await session.exportAll() {
              offer(.export(made))
            } else {
              exportFailed = true
            }
            exporting = false
          }
        }
        .disabled(backingUp || exporting)
        .accessibilityIdentifier("export")
      }
      .padding(.vertical, 6)
      if exportFailed { SettingsNote(String(localized: "The export didn’t work."), bad: true) }
    }
  }

  // @feature:settings.local-delete
  private var delete: some View {
    SettingsGroup(
      hint: local
        ? "Deletes your tasks, lists and settings from this device."
        : "Deletes your tasks, lists and settings from this device and signs you out. What has reached the server stays there; if some changes haven’t yet, you’re asked again first."
    ) {
      SettingsAction("Delete everything", id: "delete everything", destructive: true) {
        deleting = true
      }
      .disabled(backingUp || exporting)
      .alert("Delete everything on this device?", isPresented: $deleting) {
        Button("Delete everything", role: .destructive) { deleteAll(force: false) }
        Button("Cancel", role: .cancel) {}
      } message: {
        if local {
          Text(
            "Your tasks, lists and settings are deleted for good. They’re nowhere else, unless you made a backup."
          )
        } else {
          Text(
            "Your tasks, lists and settings go from this device, and you’re signed out here. What’s on the server stays there."
          )
        }
      }
      if deleteFailed {
        SettingsNote(String(localized: "That didn’t work. Try again in a moment."), bad: true)
      }
    }
  }

  private func deleteAll(force: Bool, dropping: Bool = false, lost goes: Bool? = nil) {
    lostGoes = goes ?? (force || dropping ? lostGoes : nil)
    let goes = lostGoes
    deleteFailed = false
    Task {
      if local {
        deleteFailed = await session.deleteLocal() != nil
        return
      }
      switch await session.signOut(force: force, dropping: dropping, lost: goes) {
      case .signedOut: break
      case .unsynced(let count): unsynced = count
      case .files(let count): files = count
      case .lost: lost = true
      case .failed: deleteFailed = true
      }
    }
  }
}

/// A row that does something, in the colour of what can be tapped.
struct SettingsAction: View {
  let name: LocalizedStringKey
  let id: String
  var destructive = false
  let action: () -> Void

  init(
    _ name: LocalizedStringKey, id: String, destructive: Bool = false, action: @escaping () -> Void
  ) {
    self.name = name
    self.id = id
    self.destructive = destructive
    self.action = action
  }

  var body: some View {
    Button(action: action) {
      Text(name).foregroundStyle(destructive ? Tone.destructive : Tone.primaryText)
        .frame(maxWidth: .infinity, alignment: .leading)
        .contentShape(.rect)
    }
    .accessibilityIdentifier(id)
  }
}

/// How something went, said aloud as it comes.
struct SettingsNote: View {
  let words: String
  let bad: Bool

  init(_ words: String, bad: Bool = false) {
    self.words = words
    self.bad = bad
  }

  var body: some View {
    Text(verbatim: words).type(Typography.meta)
      .foregroundStyle(bad ? Tone.destructive : Tone.mutedForeground)
      .onAppear { AccessibilityNotification.Announcement(words).post() }
  }
}

/// Brings a backup back: its file, its recovery key, and how it went.
// @feature:backup.restore
struct RestoreSheet: View {
  /// Into the open profile, which keeps what it has; else a new one on this device is made of it.
  let merge: Bool
  var showDrafts: (() -> Void)?
  @Environment(Session.self) private var session
  @Environment(\.dismiss) private var dismiss
  @State private var choosing = false
  @State private var picked: PickedBackup?
  @State private var key = ""
  @State private var busy = false
  @State private var problem: String?
  @State private var result: Restored?
  @FocusState private var focus: String?

  var body: some View {
    SheetForm("Restore from a backup", close: busy || result != nil ? nil : { dismiss() }) {
      if let result {
        outcome(result)
        if result.inDrafts > 0, let showDrafts {
          TextAction("Show Drafts") {
            dismiss()
            showDrafts()
          }
          .frame(maxWidth: .infinity).accessibilityIdentifier("show drafts")
        }
        FormButton("Done") { dismiss() }.accessibilityIdentifier("restore done")
      } else {
        if merge {
          FormText(
            "Adds what’s in a backup to your data. Nothing here is replaced: where something changed since the backup, the newer change wins."
          )
        } else {
          FormText(
            "Pick a backup file (ensydo-backup-….zip, from Settings › Backup & export) and type its recovery key. Its tasks are set up on this device, without an account."
          )
        }
        if let picked {
          FormCard {
            if let created = picked.created {
              Text("Backup from \(Formats.shared.moment(created))")
                .type(Typography.row).foregroundStyle(Tone.foreground)
            }
            FormField("Recovery key", $key, .key, id: "recovery key", focus: $focus)
              .disabled(busy)
            FormError(words: problem)
          }
          FormButton("Restore", busy: busy, action: run)
            .disabled(key.allSatisfy(\.isWhitespace))
            .accessibilityIdentifier("restore run")
            .accessibilityLabel(busy ? Text("Restoring…") : Text("Restore"))
          TextAction("Choose backup file") { choosing = true }
            .frame(maxWidth: .infinity).disabled(busy)
        } else {
          FormError(words: problem)
          FormButton("Choose backup file", busy: busy) { choosing = true }
            .accessibilityIdentifier("choose backup")
        }
      }
    }
    .interactiveDismissDisabled(busy)
    .fileImporter(isPresented: $choosing, allowedContentTypes: [.zip]) { chosen in
      if case .success(let url) = chosen { open(url) }
    }
    .onDisappear { if let picked, !busy { session.drop(picked) } }
  }

  @ViewBuilder private func outcome(_ result: Restored) -> some View {
    FormCard {
      Text("Restored: \(result.restored) new or newer than here.")
        .type(Typography.row).foregroundStyle(Tone.foreground)
        .accessibilityIdentifier("restored")
      if result.skipped > 0 {
        FormText("Left out (unreadable, or lists you can’t edit): \(result.skipped).")
      }
      if result.filesFailed > 0 {
        FormError(
          words: String(
            localized:
              "Attachments that couldn’t be uploaded: \(result.filesFailed). Restore again once you’re online."
          ))
      }
      if result.inDrafts > 0 {
        FormText("Kept in Drafts: \(result.inDrafts) you had deleted for good.")
      }
    }
  }

  private func open(_ url: URL) {
    busy = true
    problem = nil
    Task {
      let next = await session.pick(backup: url)
      if let picked { session.drop(picked) }
      picked = nil
      switch next {
      case .success(let backup):
        picked = backup
        focus = "recovery key"
      case .failure(let error): problem = words(error.code)
      }
      busy = false
    }
  }

  private func run() {
    guard !busy, let picked else { return }
    busy = true
    problem = nil
    focus = nil
    Task {
      let end =
        merge
        ? await session.restore(picked, recoveryKey: key)
        : await session.startLocal(from: picked, recoveryKey: key)
      switch end {
      case .success(let restored):
        key = ""
        session.drop(picked)
        self.picked = nil
        if merge {
          result = restored
        } else {
          // The start screen is gone with this sheet: the app says it.
          var missing: [String] = []
          if restored.skipped > 0 {
            missing.append(
              String(
                localized:
                  "Left out (unreadable, or lists you can’t edit): \(restored.skipped)."))
          }
          if restored.filesFailed > 0 {
            missing.append(
              String(
                localized:
                  "Attachments that couldn’t be restored: \(restored.filesFailed). Keep the backup, and restore it again to try them once more."
              ))
          }
          if !missing.isEmpty { session.problem = missing.joined(separator: "\n\n") }
        }
      case .failure(let error): problem = words(error.code)
      }
      busy = false
    }
  }

  private func words(_ code: String) -> String {
    switch code {
    case "not_a_backup": String(localized: "This isn’t a backup of this app.")
    case "backup_too_new":
      String(
        localized: "This backup was made by a newer version of the app. Update the app first.")
    case "wrong_recovery_key", "malformed_recovery_key":
      String(localized: "That recovery key doesn’t open this backup.")
    case "other_keys":
      String(
        localized:
          "This backup belongs to another account. Restore it when you set up a new account.")
    default: String(localized: "Couldn’t restore the backup.")
    }
  }
}
