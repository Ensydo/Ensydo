import EnsydoKit
import SwiftUI

/// The account's passkeys in Settings › Privacy & security, and what's being done with them.
// @feature:account.passkeys
@MainActor @Observable final class PasskeyList {
  /// Nil until they were loaded.
  private(set) var all: [Passkey]? = Launch.samplePasskeys
  private(set) var unloaded = false
  /// Something is being done with them.
  private(set) var busy = false
  /// And iOS's passkey sheet is a part of it.
  private(set) var asking = false
  private(set) var note: (words: String, bad: Bool)?
  var removing: Passkey?
  /// "Confirm it's you", which adding one waits for.
  var confirming = false

  func load(_ session: Session) async {
    guard Launch.samplePasskeys == nil else { return }
    switch await session.passkeys() {
    case .success(let rows): (all, unloaded) = (rows, false)
    case .failure: unloaded = true
    }
  }

  func add(_ session: Session) {
    work(asking: true) {
      switch await session.addPasskey() {
      case .success(true):
        self.say("Passkey added. It signs you in and unlocks your data.")
      case .success(false):
        self.say(
          "Passkey added. It signs you in; your password still unlocks your data, since this passkey can’t (no PRF support)."
        )
      case .failure(let error) where error.code == "reauth_required":
        // Nothing was made. Without a wait, so that whoever confirms at once can go on.
        self.confirming = true
        return
      case .failure(let error): self.failed(error.code)
      }
      // One made by the password manager may be on the server although its answer got lost.
      await self.load(session)
    }
  }

  func unlockToo(_ passkey: Passkey, _ session: Session) {
    work(asking: true) {
      switch await session.unlocksToo(passkey: passkey.id) {
      case .success(true): break
      case .success(false): self.failed("passkey_cant_unlock")
      case .failure(let error): self.failed(error.code)
      }
      await self.load(session)
    }
  }

  func remove(_ passkey: Passkey, _ session: Session) {
    work {
      if let code = await session.remove(passkey: passkey.id) { self.failed(code) }
      await self.load(session)
    }
  }

  private func work(asking: Bool = false, _ what: @escaping () async -> Void) {
    guard !busy else { return }
    (busy, self.asking) = (true, asking)
    note = nil
    Task {
      await what()
      (busy, self.asking) = (false, false)
    }
  }

  private func say(_ words: String.LocalizationValue) { note = (String(localized: words), false) }

  /// The user closing the sheet is no news to them.
  private func failed(_ code: String) {
    guard code != "cancelled" else { return }
    note = (
      code == "passkey_cant_unlock"
        ? String(
          localized:
            "This passkey can’t unlock: its password manager or browser doesn’t support that (PRF). It still signs you in."
        ) : passkeyWords(code) ?? passkeyWords("failed") ?? code, true
    )
  }
}

/// What went wrong with a passkey, wherever one is asked for; nil: something else did.
func passkeyWords(_ code: String) -> String? {
  switch code {
  case "failed": String(localized: "That didn’t work. Try again?")
  case "exists":
    String(localized: "This password manager or key already has a passkey for your account.")
  case "unknown_passkey":
    String(
      localized:
        "That passkey isn’t known here any more (removed, or from another account). Delete it in your password manager."
    )
  case "none": String(localized: "No passkey for Ensydo on this device.")
  case "passkey_cant_unlock": String(localized: "That passkey can’t unlock. Use your password.")
  case "wrong_passkey": String(localized: "That passkey doesn’t unlock this account.")
  case "too_many_attempts": String(localized: "Too many attempts. Wait a few minutes.")
  case "unreachable":
    String(localized: "The server can’t be reached. Check your connection and try again.")
  default: nil
  }
}

struct PasskeysGroup: View {
  let list: PasskeyList
  @Environment(Session.self) private var session

  /// Else they can only be seen and removed here.
  private var usable: Bool { Launch.passkeys || session.usesPasskeys(session.server) }

  var body: some View {
    SettingsGroup(
      "Passkeys",
      hint: usable
        ? "Log in with your fingerprint, face or screen lock. On a new device it also unlocks your tasks, so you won’t need your password there. Your password and recovery key keep working."
        : "Log in with your fingerprint, face or screen lock. You add passkeys on the web, in Settings › Privacy & security, and use them there. Your password and recovery key keep working."
    ) {
      ForEach(list.all ?? []) { row($0) }
      if list.all?.isEmpty == true {
        Text("No passkeys yet.").foregroundStyle(Tone.mutedForeground)
      } else if list.all == nil {
        if list.unloaded {
          Text("Couldn’t load your passkeys. Are you offline?").type(Typography.meta)
            .foregroundStyle(Tone.mutedForeground)
        } else {
          ProgressView().frame(maxWidth: .infinity)
        }
      }
      if let note = list.note { SettingsNote(note.words, bad: note.bad) }
      if usable {
        SettingsAction(
          list.asking ? "Waiting for your passkey…" : "Add a passkey", id: "add passkey"
        ) { list.add(session) }
        .disabled(list.busy)
      }
    }
  }

  private func row(_ passkey: Passkey) -> some View {
    VStack(alignment: .leading, spacing: 0) {
      HStack(spacing: 12) {
        Glyph(.key, 18).foregroundStyle(Tone.mutedForeground).frame(minWidth: 22)
        VStack(alignment: .leading, spacing: 0) {
          Text(verbatim: Self.name(passkey)).foregroundStyle(Tone.foreground)
          Text(passkey.unlocks ? "Signs in and unlocks" : "Signs in only")
            .type(Typography.meta).foregroundStyle(Tone.mutedForeground)
          Text(verbatim: times(passkey)).type(Typography.meta).foregroundStyle(Tone.mutedForeground)
        }
        Spacer(minLength: 0)
        Button("Remove") { list.removing = passkey }
          .buttonStyle(.plain).type(Typography.bodyMedium).foregroundStyle(Tone.primaryText)
          .accessibilityLabel("Remove \(Self.name(passkey))")
          .accessibilityIdentifier("remove passkey \(passkey.id)")
      }
      // @feature:account.unlock-passkey
      if !passkey.unlocks, usable {
        TextAction("Unlock with it too") { list.unlockToo(passkey, session) }
          .padding(.leading, 34).padding(.bottom, -8)
      }
    }
    .disabled(list.busy)
    .accessibilityElement(children: .contain)
  }

  static func name(_ passkey: Passkey) -> String {
    passkey.provider ?? String(localized: "Passkey")
  }

  private func times(_ passkey: Passkey) -> String {
    let added = Words.ago(passkey.created)
    return passkey.used
      ? String(localized: "Added \(added) · last used \(Words.ago(passkey.usedAgo))")
      : String(localized: "Added \(added) · not used yet")
  }
}

extension View {
  /// What `PasskeysGroup` asks before it does something.
  func passkeyQuestions(_ list: PasskeyList, _ session: Session) -> some View {
    alert(
      "Remove this passkey?",
      isPresented: Binding { list.removing != nil } set: { if !$0 { list.removing = nil } },
      presenting: list.removing
    ) { passkey in
      Button("Remove", role: .destructive) { list.remove(passkey, session) }
      Button("Cancel", role: .cancel) {}
    } message: { passkey in
      if let provider = passkey.provider {
        Text(
          "It can no longer sign you in or unlock your data here. Also delete it in \(provider), or it keeps being offered."
        )
      } else {
        Text(
          "It can no longer sign you in or unlock your data here. Also delete it in your password manager, or it keeps being offered."
        )
      }
    }
    .sheet(isPresented: Binding { list.confirming } set: { list.confirming = $0 }) {
      SheetForm("Confirm it’s you", close: { list.confirming = false }) {
        ReauthForm {
          list.confirming = false
          list.add(session)
        }
      }
    }
  }
}
