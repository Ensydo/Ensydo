import EnsydoKit
import SwiftUI

/// Settings › Privacy & security: how the user signs in and unlocks, the devices signed in, and
/// what the server can see.
// @feature:settings.privacy-security
struct SecurityPage: View {
  private enum Sheet: String, Identifiable {
    case email, changeEmail, password, twoStep, recoveryKey, unlock, delete
    var id: String { rawValue }
  }

  @Environment(Session.self) private var session
  @State private var sheet: Sheet?
  @AppStorage(Session.linkTitles) private var linkTitles = true
  @State private var confirmed: Bool?
  @State private var twoStep: TwoStep?
  @State private var devices: Devices?
  @State private var devicesFailed = false
  @State private var leaving: Devices.Row?
  @State private var leavingAll = false
  @State private var safety: String?
  @State private var diagnostics: Bool?
  /// The server wasn't told of the switch, which went back.
  @State private var unsaid = false
  /// This device sends anonymous usage statistics; nil: the server takes none.
  @State private var usage: Bool?
  /// Said under the sign-in rows once something changed.
  @State private var done: String?
  @State private var problem: String?
  @State private var passkeys = PasskeyList()

  var body: some View {
    List {
      if session.server != nil {
        signIn
        PasskeysGroup(list: passkeys)
        recovery
        signedIn
        SettingsGroup(
          hint: "A new device of yours shows a link when it asks to be unlocked. Paste it here."
        ) {
          Button { sheet = .unlock } label: {
            Text("Unlock another device").foregroundStyle(Tone.foreground)
          }
          .accessibilityIdentifier("unlock another device")
        }
        safetyCode
        reports
      } else {
        if Launch.samplePasskeys != nil { PasskeysGroup(list: passkeys) }
        SettingsGroup {
          VStack(alignment: .leading, spacing: 2) {
            Text("Diagnostics: off.").foregroundStyle(Tone.foreground)
            if let prefs = session.settings.shown.model?.prefs, prefs.askReports || prefs.alwaysReports {
              Text(
                prefs.alwaysReports
                  ? "If something goes wrong, Ensydo sends a report of that one error, without your data."
                  : "If something goes wrong, Ensydo asks before sending a report."
              )
              .type(Typography.meta).foregroundStyle(Tone.mutedForeground)
            }
          }
          .accessibilityElement(children: .combine)
        }
      }
      crashReports
      // @feature:tasks.link-titles
      SettingsGroup(
        hint:
          "The phone itself opens the page of each link you add to read its title, so that website sees the visit. Nothing goes through your Ensydo server, and your tasks stay end-to-end encrypted."
      ) {
        Toggle(isOn: $linkTitles) {
          SettingsWithHint(
            "Titles for links",
            "A link you type or paste into a new task or a description gets its page’s title.")
        }
        .tint(Tone.primary)
        .accessibilityIdentifier("link titles")
      }
      SettingsGroup("Privacy") {
        NavigationLink { PrivacyNote(server: session.server) } label: {
          Text(session.server == nil ? "What the app sends" : "This server’s privacy notice")
            .foregroundStyle(Tone.foreground)
        }
        .accessibilityIdentifier("privacy note")
        if let page = URL(string: "https://ensydo.com/docs/encryption/") {
          SettingsOut("How Ensydo protects your data", to: page)
        }
      }
      if session.server != nil {
        SettingsGroup(hint: "Deletes your account on this server and everything only you have.") {
          Button { sheet = .delete } label: {
            Text("Delete account").foregroundStyle(Tone.destructive)
          }
          .accessibilityIdentifier("delete account")
        }
      }
    }
    .settingsList()
    .task { await load() }
    .refreshable { await load() }
    .passkeyQuestions(passkeys, session)
    .sheet(item: $sheet) { sheet in
      switch sheet {
      case .email:
        ConfirmEmailSheet {
          confirmed = true
          done = String(localized: "Your email is confirmed. People can share lists with you now.")
        }
      case .changeEmail:
        ChangeEmailSheet { now in
          done = String(localized: "Done: you log in with \(now) now.")
          Task { confirmed = await session.emailConfirmed() }
        }
      case .password:
        ChangePasswordSheet {
          done = String(localized: "Password changed. Your other devices were logged out.")
          Task { await loadDevices() }
        }
      case .twoStep:
        if let twoStep { TwoStepSheet(state: twoStep) { Task { await loadTwoStep() } } }
      case .recoveryKey:
        RecoveryKeySheet {
          done = String(localized: "New recovery key saved. The old one no longer unlocks.")
        }
      case .unlock: UnlockDeviceSheet()
      case .delete: DeleteAccountSheet(hub: session.hub)
      }
    }
    .alert(
      Text("Log out \(leaving.map { Words.device($0.name) } ?? "")?"),
      isPresented: Binding { leaving != nil } set: { if !$0 { leaving = nil } },
      presenting: leaving
    ) { device in
      Button("Log out", role: .destructive) { end { await session.logOut(device: device.id) } }
      Button("Cancel", role: .cancel) {}
    } message: { _ in
      Text("It needs your password or a passkey to come back.")
    }
    .alert("Log out all other devices", isPresented: $leavingAll) {
      Button("Log out", role: .destructive) { end { await session.logOutOthers() } }
      Button("Cancel", role: .cancel) {}
    } message: {
      Text("Each needs your password or a passkey to come back.")
    }
  }

  // MARK: Signing in

  private var signIn: some View {
    SettingsGroup("Sign-in") {
      if confirmed == false {
        Button { sheet = .email } label: {
          row("Email", session.email, action: "Confirm")
        }
        .accessibilityIdentifier("confirm email")
      } else {
        HStack(spacing: 6) {
          row("Email", session.email)
          if confirmed == true {
            Glyph(.check, 16).foregroundStyle(Tone.success).accessibilityLabel("Confirmed")
          }
        }
      }
      if confirmed == false {
        line("Not confirmed yet: people can share lists with you once it is.")
      }
      Button { sheet = .changeEmail } label: {
        Text("Change email").foregroundStyle(Tone.foreground)
      }
      .accessibilityIdentifier("change email")
      Button { sheet = .password } label: { row("Password", nil, action: "Change") }
        .accessibilityIdentifier("change password")
      Button { sheet = .twoStep } label: {
        row(
          "Two-factor authentication",
          twoStep.map { $0.on ? String(localized: "On") : String(localized: "Off") })
      }
      .disabled(twoStep == nil)
      .accessibilityIdentifier("two step")
      if let done {
        Text(verbatim: done).type(Typography.meta).foregroundStyle(Tone.success)
          .onAppear { AccessibilityNotification.Announcement(done).post() }
      }
    }
  }

  private var recovery: some View {
    SettingsGroup(hint: "Unlocks your data if you forget your password.") {
      Button { sheet = .recoveryKey } label: { row("Recovery key", nil, action: "New key") }
        .accessibilityIdentifier("new recovery key")
    }
  }

  private func row(
    _ name: LocalizedStringKey, _ value: String?, action: LocalizedStringKey? = nil
  ) -> some View {
    HStack(spacing: 12) {
      Text(name).foregroundStyle(Tone.foreground).layoutPriority(1)
      Spacer(minLength: 0)
      if let value {
        Text(verbatim: value).foregroundStyle(Tone.mutedForeground).lineLimit(1)
          .truncationMode(.middle)
      }
      if let action { Text(action).foregroundStyle(Tone.primaryText).layoutPriority(1) }
    }
    .contentShape(.rect)
  }

  private func line(_ words: LocalizedStringKey) -> some View {
    Text(words).type(Typography.meta).foregroundStyle(Tone.mutedForeground)
  }

  // MARK: Devices

  // @feature:account.logout-others
  private var signedIn: some View {
    SettingsGroup("Signed in") {
      ForEach(devices?.rows ?? []) { device in
        HStack(spacing: 12) {
          Glyph(device.mobile ? .phone : device.name.kind == "cli" ? .server : .computer, 18)
            .foregroundStyle(Tone.mutedForeground).frame(minWidth: 22)
          VStack(alignment: .leading, spacing: 0) {
            Text(verbatim: Words.device(device.name)).foregroundStyle(Tone.foreground)
            Text(device.current ? String(localized: "This device") : times(device))
              .type(Typography.meta).foregroundStyle(Tone.mutedForeground)
          }
          Spacer(minLength: 0)
          if !device.current {
            Button("Log out") { leaving = device }
              .buttonStyle(.plain).type(Typography.bodyMedium).foregroundStyle(Tone.primaryText)
          }
        }
        .accessibilityElement(children: .contain)
      }
      if devices == nil {
        if devicesFailed {
          line("Couldn’t load your devices. Are you offline?")
        } else {
          ProgressView().frame(maxWidth: .infinity)
        }
      }
      if let problem {
        Text(verbatim: problem).type(Typography.meta).foregroundStyle(Tone.destructive)
      }
      if (devices?.others ?? 0) > 0 {
        Button { leavingAll = true } label: {
          Text("Log out all other devices").foregroundStyle(Tone.destructive)
        }
      }
    }
  }

  private func times(_ device: Devices.Row) -> String {
    String(
      localized: "Last active \(Words.ago(device.active)) · logged in \(Words.ago(device.created))")
  }

  /// Logs others out, then shows who's left.
  private func end(_ call: @escaping () async -> String?) {
    problem = nil
    Task {
      if await call() != nil {
        problem = String(localized: "Couldn’t log that device out. Are you offline?")
      }
      await loadDevices()
    }
  }

  // MARK: Privacy

  // @feature:account.safety-code
  @ViewBuilder private var safetyCode: some View {
    if let safety {
      SettingsGroup(
        "Your safety code",
        hint: "People you share lists with can compare it to check that it’s really you."
      ) {
        Text(verbatim: safety).font(.system(.callout, design: .monospaced))
          .foregroundStyle(Tone.foreground).textSelection(.enabled)
      }
    }
  }

  // @feature:settings.diagnostics
  @ViewBuilder private var reports: some View {
    if let diagnostics {
      SettingsGroup(
        hint:
          "Load times, errors and which screens open, so problems on this server get fixed. Never your tasks: the server can’t read them."
      ) {
        Toggle(
          "Send diagnostics",
          isOn: Binding { diagnostics } set: { on in
            self.diagnostics = on
            unsaid = false
            Task {
              guard await session.setDiagnostics(on) != nil else { return }
              (self.diagnostics, unsaid) = (!on, true)
            }
          }
        )
        .tint(Tone.primary)
        if unsaid {
          SettingsNote(
            String(localized: "That didn’t work. Check your connection and try again."), bad: true)
        }
      }
    }
    if let usage {
      SettingsGroup(
        hint:
          "Which features this device uses, under a random ID of this device. Never what you write, not tied to your account."
      ) {
        Toggle(
          "Share anonymous usage statistics",
          isOn: Binding { usage } set: { yes in
            self.usage = yes
            Task { self.usage = await session.shareUsage(yes) }
          }
        )
        .tint(Tone.primary)
        .accessibilityIdentifier("usage-stats")
      }
    }
  }

  /// Without an account too: a crash there is asked about as well.
  // @feature:feedback.crash-report
  @ViewBuilder private var crashReports: some View {
    if let prefs = session.settings.shown.model?.prefs {
      SettingsGroup {
        Toggle(isOn: Binding { prefs.askReports } set: { session.set(["askReports": .bool($0)]) }) {
          SettingsWithHint(
            "Ask to send a report",
            "When something goes wrong, ask whether to send a report of that one error. Never with task details."
          )
        }
        .accessibilityIdentifier("ask reports")
        Toggle(
          isOn: Binding { prefs.alwaysReports } set: { session.set(["alwaysReports": .bool($0)]) }
        ) {
          SettingsWithHint(
            "Always send crash reports",
            "When something goes wrong, send the report of that one error without asking. Never with task details, not tied to you."
          )
        }
        .accessibilityIdentifier("always reports")
      }
      .tint(Tone.primary)
    }
  }

  private func load() async {
    guard session.server != nil else { return }
    async let email = session.emailConfirmed()
    async let code = session.safetyCode()
    async let reports = session.reports()
    async let steps: Void = loadTwoStep()
    async let list: Void = loadDevices()
    async let keys: Void = passkeys.load(session)
    (confirmed, safety, (diagnostics, usage)) = await (email, code, reports)
    _ = await (steps, list, keys)
  }

  private func loadTwoStep() async {
    if case .success(let now) = await session.twoStep() { twoStep = now }
  }

  private func loadDevices() async {
    switch await session.devices() {
    case .success(let all): (devices, devicesFailed) = (all, false)
    case .failure: devicesFailed = true
    }
  }
}

/// What went wrong with the account, in words.
private func accountWords(_ code: String) -> String {
  switch code {
  case "invalid_credentials", "wrong_password":
    String(localized: "The current password is wrong.")
  case "no_mail":
    String(localized: "This server can’t send email, so there’s no code to confirm with.")
  case "wrong_code":
    String(localized: "That code doesn’t match. Check the newest email from Ensydo.")
  case "email_taken": String(localized: "Another account logs in with that address.")
  case "same_email": String(localized: "That’s the address you have now.")
  case "expired_code": String(localized: "That code has run out. Send a new one.")
  case "too_many_attempts":
    String(localized: "Too many attempts. Wait 15 minutes, then try again.")
  case "last_admin":
    String(
      localized:
        "You’re this server’s only admin: make someone else admin first (Admin › People).")
  case "shared_lists":
    String(
      localized:
        "Who’s in the lists you share changed meanwhile: check them above and try again.")
  case "keys_changed", "no_new_key":
    String(localized: "Your keys were changed on another device in the meantime. Try again.")
  default: String(localized: "That didn’t work. Check your connection and try again.")
  }
}

/// A new device's link, asked about, then answered: this iPhone hands that device the data's key.
// @feature:account.unlock-other-device
private struct UnlockDeviceSheet: View {
  @Environment(Session.self) private var session
  @Environment(\.dismiss) private var dismiss
  @State private var link = ""
  @State private var ask: DeviceAsk?
  @State private var done = false
  @State private var problem: String?
  @State private var busy = false
  @State private var scanning = false
  /// The clipboard as it was when the link came out of it.
  @State private var pasted: Int?
  @FocusState private var focus: String?

  var body: some View {
    SheetForm(
      ask == nil || done ? "Unlock another device" : "Unlock another device?",
      close: busy ? nil : { dismiss() }
    ) {
      if done {
        FormText("The other device is unlocked.")
        FormButton("Done") { dismiss() }
      } else if let ask {
        FormText(
          "A device signed in to your account showed this code. Only go on if it’s yours and in front of you: it gets full access to your data."
        )
        FormButton("Unlock it", busy: busy) { unlock(ask) }
          .accessibilityIdentifier("unlock it")
      } else {
        if CodeScanner.possible {
          FormText(
            "A new device of yours shows a QR code when it asks to be unlocked. Scan it here, or paste its link."
          )
          WideButton("Scan the code", quiet: !link.isEmpty, action: scan)
        } else {
          FormText("On the new device, tap Copy link under the code, then paste it here.")
        }
        FormCard {
          FormField("Link", $link, .server, id: "link", focus: $focus).onSubmit(read)
          FormError(words: problem)
        }
        if !CodeScanner.possible {
          FormButton("Continue", action: read).disabled(link.isEmpty).onAppear { focus = "link" }
        } else if !link.isEmpty {
          FormButton("Continue", action: read)
        }
      }
    }
    .interactiveDismissDisabled(busy)
    .onChange(of: link) { old, new in
      // Many letters at once aren't typed.
      if new.count > old.count + 8 { pasted = UIPasteboard.general.changeCount }
    }
    .fullScreenCover(isPresented: $scanning) {
      CodeScanner(close: { scanning = false }) { end in
        scanning = false
        switch end {
        case .read(let code): read(code)
        case .failed: noCamera()
        }
      }
    }
  }

  private func scan() {
    problem = nil
    focus = nil
    Task { if await CodeScanner.allowed() { scanning = true } else { noCamera() } }
  }

  private func noCamera() {
    problem = String(localized: "The camera didn’t start. Paste the link instead.")
  }

  private func read() { if !link.isEmpty { read(link) } }

  private func read(_ link: String) {
    problem = nil
    switch session.otherDevice(link) {
    case .asks(let device):
      focus = nil
      // It holds the secret that opens the answer: not left lying there. Never read, which iOS asks
      // about; what was copied since stays.
      if let pasted, pasted == UIPasteboard.general.changeCount { UIPasteboard.general.items = [] }
      pasted = nil
      self.link = ""
      ask = device
    case .otherServer(let host):
      problem = String(
        localized:
          "This code is for \(host), but this iPhone is logged in to \(session.server?.host() ?? ""). Open it on a device logged in to \(host)."
      )
    case .notALink:
      problem = String(
        localized:
          "That isn’t a code for unlocking a device. Scan the code the new device shows, or paste its link."
      )
    }
  }

  private func unlock(_ device: DeviceAsk) {
    guard !busy else { return }
    busy = true
    Task {
      switch await session.unlock(device) {
      case .success(true): done = true
      case .success(false):
        again(
          String(
            localized: "That code has expired or was used. Show a new one on the other device."))
      case .failure(let error): again(accountWords(error.code))
      }
      busy = false
    }
  }

  /// Back to the field: the link is answered, its secret isn't needed any more.
  private func again(_ why: String) {
    ask = nil
    problem = why
  }
}

/// A code by email confirms the account's address.
// @feature:account.email-confirm
private struct ConfirmEmailSheet: View {
  let confirmed: () -> Void
  @Environment(Session.self) private var session
  @Environment(\.dismiss) private var dismiss
  @State private var sent = false
  @State private var code = ""
  @State private var problem: String?
  @State private var busy = false
  @FocusState private var focus: String?

  var body: some View {
    SheetForm("Confirm your email", close: busy ? nil : { dismiss() }) {
      Group {
        if sent {
          FormText("We sent a 6-digit code to \(session.email ?? ""). It works for 15 minutes.")
          FormCard {
            FormField("Code from the email", $code, .code, id: "code", focus: $focus)
              .onSubmit(confirm)
            FormError(words: problem)
          }
          FormButton("Confirm", busy: busy, action: confirm).disabled(code.isEmpty)
            .onAppear { focus = "code" }
          TextAction("Send a new code", action: send).frame(maxWidth: .infinity)
        } else {
          FormText("We send a 6-digit code to \(session.email ?? "").")
          FormError(words: problem)
          FormButton("Send code", busy: busy, action: send)
        }
      }
      .disabled(busy)
    }
    .interactiveDismissDisabled(busy)
  }

  private func send() {
    work {
      guard let end = await session.mailCode() else {
        code = ""
        sent = true
        return nil
      }
      return end
    }
  }

  private func confirm() {
    guard !code.isEmpty else { return }
    work {
      if let end = await session.confirmEmail(code: code) { return end }
      confirmed()
      dismiss()
      return nil
    }
  }

  private func work(_ call: @escaping () async -> String?) {
    guard !busy else { return }
    busy = true
    problem = nil
    Task {
      problem = await call().map(accountWords)
      busy = false
    }
  }
}

/// The new address and the password, then the code mailed to that address.
// @feature:account.change-email
private struct ChangeEmailSheet: View {
  let changed: (String) -> Void
  @Environment(Session.self) private var session
  @Environment(\.dismiss) private var dismiss
  @State private var address = ""
  @State private var password = ""
  @State private var code = ""
  /// Where the code went.
  @State private var sentTo: String?
  @State private var problem: String?
  @State private var busy = false
  @FocusState private var focus: String?

  var body: some View {
    SheetForm("Change email", close: busy ? nil : { dismiss() }) {
      Group {
        if let sentTo {
          FormText("We sent a 6-digit code to \(sentTo). It works for 15 minutes.")
          FormCard {
            FormField("Code from the email", $code, .code, id: "code", focus: $focus)
              .onSubmit { move(to: sentTo, code: code) }
            FormError(words: problem)
          }
          FormButton("Change email", busy: busy) { move(to: sentTo, code: code) }
            .disabled(code.isEmpty)
            .onAppear { focus = "code" }
          HStack(spacing: 24) {
            TextAction("Send a new code") { move(to: sentTo) }
            TextAction("Another address", action: another)
          }
          .frame(maxWidth: .infinity)
        } else {
          FormText("We send a code to the new address. Your account moves once you type it here.")
          FormCard {
            FormField("New email", $address, .email, id: "new email", focus: $focus)
              .submitLabel(.next).onSubmit { focus = "password" }
            FormField("Password", $password, .password, id: "password", focus: $focus)
              .submitLabel(.go).onSubmit { move(to: address) }
            FormError(words: problem)
          }
          FormButton("Send code", busy: busy) { move(to: address) }
            .disabled(address.isEmpty || password.isEmpty)
            .onAppear { focus = "new email" }
        }
      }
      .disabled(busy)
    }
    .interactiveDismissDisabled(busy)
  }

  private func another() {
    code = ""
    problem = nil
    sentTo = nil
  }

  private func move(to: String, code: String? = nil) {
    guard !busy, !to.isEmpty, !password.isEmpty, code?.isEmpty != true else { return }
    busy = true
    problem = nil
    Task {
      switch await session.changeEmail(to: to, password: password, code: code) {
      case .success(.codeSent(let to)):
        self.code = ""
        sentTo = to
      case .success(.moved(let now)):
        password = ""
        changed(now)
        dismiss()
      case .failure(let error):
        self.code = ""
        // Changed on another device meanwhile: typed again.
        if ["invalid_credentials", "wrong_password"].contains(error.code) {
          password = ""
          sentTo = nil
          problem = String(localized: "That’s not your password.")
        } else {
          problem = accountWords(error.code)
        }
      }
      busy = false
    }
  }
}

/// The recovery key typed or pasted, checked on this device: nothing changes.
// @feature:backup.recovery-key-check
struct CheckRecoveryKeySheet: View {
  @Environment(Session.self) private var session
  @Environment(\.dismiss) private var dismiss
  @State private var typed = ""
  @State private var right = false
  @State private var problem: String?
  @State private var busy = false
  @FocusState private var focus: String?

  var body: some View {
    SheetForm("Check your recovery key", close: busy || right ? nil : { dismiss() }) {
      if right {
        FormText("That’s your recovery key. Keep it somewhere safe.")
        FormButton("Done") { dismiss() }
      } else {
        FormText("Paste or type it. It’s checked on this iPhone and isn’t sent anywhere.")
        FormCard {
          FormField("Recovery key", $typed, .key, id: "recovery key", focus: $focus)
            .onSubmit(check)
          FormError(words: problem)
        }
        FormButton("Check", busy: busy, action: check).disabled(typed.isEmpty)
          .onAppear { focus = "recovery key" }
      }
    }
    .interactiveDismissDisabled(busy)
  }

  private func check() {
    guard !busy, !typed.isEmpty else { return }
    busy = true
    problem = nil
    Task {
      switch await session.checkRecoveryKey(typed) {
      case .success(true):
        typed = ""
        right = true
      case .success(false):
        problem = String(
          localized:
            "That’s not your recovery key. Check it and try again, or make a new one in Settings › Privacy & security.")
      case .failure:
        problem = String(localized: "Couldn’t check it just now. Try again later.")
      }
      busy = false
    }
  }
}

// @feature:account.change-password
private struct ChangePasswordSheet: View {
  let changed: () -> Void
  @Environment(Session.self) private var session
  @Environment(\.dismiss) private var dismiss
  @State private var current = ""
  @State private var next = ""
  @State private var problem: String?
  @State private var busy = false
  @FocusState private var focus: String?

  var body: some View {
    SheetForm("Change password", close: busy ? nil : { dismiss() }) {
      Group {
        FormCard {
          FormField("Current password", $current, .password, id: "password", focus: $focus)
            .submitLabel(.next).onSubmit { focus = "new password" }
          VStack(alignment: .leading, spacing: 6) {
            // One field: its letters can be looked at, so it isn't typed twice.
            FormField("New password", $next, .newPassword, id: "new password", focus: $focus)
              .submitLabel(.go).onSubmit(change)
            Text("At least 8 characters. It also unlocks your tasks, so keep it in a password manager.")
              .type(Typography.xs).foregroundStyle(Tone.mutedForeground)
          }
          FormError(words: problem)
        }
        FormButton("Change password", busy: busy, action: change)
          .disabled(current.isEmpty || next.count < 8)
          .accessibilityIdentifier("change password now")
      }
      .disabled(busy)
    }
    .interactiveDismissDisabled(busy)
    .onAppear { focus = "password" }
  }

  private func change() {
    guard !busy, !current.isEmpty, next.count >= 8 else { return }
    busy = true
    problem = nil
    Task {
      if let end = await session.changePassword(from: current, to: next) {
        problem = accountWords(end)
        busy = false
      } else {
        changed()
        dismiss()
      }
    }
  }
}

/// The password again, or a passkey, before a change to how the user signs in or to their keys.
// @feature:account.reauth
struct ReauthForm: View {
  let done: () -> Void
  @Environment(Session.self) private var session
  @State private var password = ""
  @State private var problem: String?
  @State private var busy = false
  @State private var asking: Task<Void, Never>?
  @FocusState private var focus: String?

  var body: some View {
    FormText("Adding a way to sign in or changing your keys needs a fresh sign-in.")
    FormCard {
      FormField("Password", $password, .password, id: "password", focus: $focus)
        .submitLabel(.go).onSubmit(confirm)
      FormError(words: problem)
    }
    FormButton("Confirm", busy: busy, action: confirm).disabled(password.isEmpty || busy)
      .onAppear { focus = "password" }
      // Closed meanwhile: what waited for the password isn't wanted any more.
      .onDisappear { asking?.cancel() }
    if session.usesPasskeys(session.server) {
      TextAction("Use a passkey") {
        ask { await session.confirmWithPasskey() } else: { code in
          switch code {
          case "cancelled": nil
          case "unreachable", "too_many_attempts": passkeyWords(code)
          default: String(localized: "That passkey didn’t work. Try again?")
          }
        }
      }
      .disabled(busy)
      .frame(maxWidth: .infinity)
    }
  }

  private func confirm() {
    guard !password.isEmpty else { return }
    ask { await session.confirmPassword(password) } else: { code in
      switch code {
      case "invalid_credentials", "wrong_password":
        String(localized: "That’s not your password.")
      default: accountWords(code)
      }
    }
  }

  private func ask(
    _ call: @escaping () async -> String?, else words: @escaping (String) -> String?
  ) {
    guard !busy else { return }
    busy = true
    problem = nil
    asking = Task {
      let end = await call()
      guard !Task.isCancelled else { return }
      busy = false
      if let end { problem = words(end) } else { done() }
    }
  }
}

/// Two-factor authentication: turns it on, shows the backup codes, or turns it off.
// @feature:account.two-step
private struct TwoStepSheet: View {
  private enum Step {
    case start
    case setup(TwoStepSetup)
    case codes([String])
    case manage(TwoStep)
    /// The password first; then what was asked for is done.
    case reauth(then: @MainActor () -> Void)
  }

  let changed: () -> Void
  @Environment(Session.self) private var session
  @Environment(\.dismiss) private var dismiss
  @State private var step: Step
  @State private var code = ""
  @State private var problem: String?
  @State private var busy = false
  @State private var copied = false
  @State private var turningOff = false
  @FocusState private var focus: String?

  init(state: TwoStep, changed: @escaping () -> Void) {
    self.changed = changed
    _step = State(initialValue: state.on ? .manage(state) : .start)
  }

  var body: some View {
    SheetForm(title, close: busy || shown ? nil : { dismiss() }) {
      Group {
        switch step {
        case .start: start
        case .setup(let setup): setUp(setup)
        case .codes(let codes): kept(codes)
        case .manage(let now): manage(now)
        case .reauth(let then): ReauthForm(done: then)
        }
      }
      .disabled(busy)
    }
    // The codes are shown only once: a stray swipe mustn't take them away.
    .interactiveDismissDisabled(busy || shown)
    .unsaved(shown)
    .confirmationDialog(
      "Turn two-factor authentication off? Your password alone signs in again.",
      isPresented: $turningOff, titleVisibility: .visible
    ) {
      Button("Turn off", role: .destructive, action: turnOff)
    }
  }

  private var shown: Bool { if case .codes = step { true } else { false } }

  private var title: LocalizedStringKey {
    switch step {
    case .codes: "Your backup codes"
    case .reauth: "Confirm it’s you"
    default: "Two-factor authentication"
    }
  }

  @ViewBuilder private var start: some View {
    FormText(
      "After your password, also a 6-digit code from an authenticator app on your phone. Passkeys don’t need it: they’re two factors already."
    )
    FormError(words: problem)
    FormButton("Set up", busy: busy, action: begin).accessibilityIdentifier("two step set up")
  }

  @ViewBuilder private func setUp(_ setup: TwoStepSetup) -> some View {
    FormCard {
      if let app = URL(string: setup.uri) {
        WideButton("Open in authenticator app", quiet: true) {
          UIApplication.shared.open(app) { opened in
            if !opened { problem = String(localized: "No authenticator app opened. Type the key into yours.") }
          }
        }
      }
      FormText("Or type this key into it:")
      KeyBox(lines: Self.rows(setup.grouped))
      TextAction(copied ? "Copied" : "Copy") {
        Pasteboard.secret(setup.secret)
        copied = true
      }
    }
    FormCard {
      FormField("The code it shows now", $code, .code, id: "code", focus: $focus)
        .onSubmit(turnOn)
      FormError(words: problem)
    }
    FormButton("Turn on", busy: busy, action: turnOn).disabled(code.isEmpty)
  }

  @ViewBuilder private func kept(_ codes: [String]) -> some View {
    FormText(
      "Keep these backup codes somewhere safe, apart from your phone. Each works once, in place of a code, if you lose the phone. They’re shown only now."
    )
    FormCard {
      KeyBox(lines: codes)
      HStack(spacing: 8) {
        WideButton(copied ? "Copied" : "Copy codes", quiet: true) {
          Pasteboard.secret(codes.joined(separator: "\n"))
          copied = true
        }
        ShareWide(name: "Save or print", item: codes.joined(separator: "\n"), title: "Backup codes")
      }
    }
    WideButton("I’ve kept them") { dismiss() }
  }

  @ViewBuilder private func manage(_ now: TwoStep) -> some View {
    FormCard {
      Text("Two-factor authentication is on").type(Typography.rowMedium)
        .foregroundStyle(Tone.foreground)
      FormText(
        now.backupCodes == 1
          ? "1 backup code left" : "\(now.backupCodes) backup codes left")
      FormError(words: problem)
    }
    FormButton("New backup codes", busy: busy, action: newCodes)
    Button { turningOff = true } label: {
      Text("Turn off").type(Typography.bodyMedium).foregroundStyle(Tone.destructive)
        .frame(maxWidth: .infinity, minHeight: ControlSize.control).contentShape(.rect)
    }
    .buttonStyle(.plain)
  }

  /// A secret's groups, four to a line.
  private static func rows(_ grouped: String) -> [String] {
    let groups = grouped.split(separator: " ").map(String.init)
    return stride(from: 0, to: groups.count, by: 4).map {
      groups[$0..<min($0 + 4, groups.count)].joined(separator: " ")
    }
  }

  private func begin() {
    work(begin) {
      try await session.startTwoStep().get()
    } then: { step = .setup($0) }
  }

  private func turnOn() {
    guard !code.isEmpty, case .setup = step else { return }
    work(turnOn) {
      try await session.confirmTwoStep(code: code).get()
    } then: { show($0) }
  }

  private func newCodes() {
    work(newCodes) { try await session.newBackupCodes().get() } then: { show($0) }
  }

  private func turnOff() {
    work(turnOff) {
      if let end = await session.turnOffTwoStep() { throw AccountEnd(code: end) }
    } then: {
      changed()
      dismiss()
    }
  }

  private func show(_ codes: [String]) {
    copied = false
    step = .codes(codes)
    changed()
  }

  private struct AccountEnd: Error { let code: String }

  /// Asks the server; when it wants the password first, that's asked for and `again` does it anew.
  private func work<T>(
    _ again: @escaping @MainActor () -> Void, _ call: @escaping @MainActor () async throws -> T,
    then: @escaping @MainActor (T) -> Void
  ) {
    guard !busy else { return }
    busy = true
    problem = nil
    Task {
      do {
        let got = try await call()
        busy = false
        then(got)
      } catch {
        busy = false
        let why = (error as? AccountError)?.code ?? (error as? AccountEnd)?.code ?? "failed"
        switch why {
        case "reauth_required":
          let before = step
          // Back where it was asked first: that's where it says what went wrong.
          step = .reauth {
            step = before
            again()
          }
        case "wrong_code":
          problem = String(
            localized:
              "That code doesn’t match. Check that your phone’s time is right, then try the newest code."
          )
        default: problem = accountWords(why)
        }
      }
    }
  }
}

/// A new recovery key in place of the old one: the password, the key, the key typed in again.
// @feature:backup.recovery-key-new
struct RecoveryKeySheet: View {
  let saved: () -> Void
  @Environment(Session.self) private var session
  @Environment(\.dismiss) private var dismiss
  @State private var key: String?
  @State private var password = ""
  @State private var problem: String?
  @State private var busy = false
  /// The server asks for the password anew before it takes the key.
  @State private var typed: String?
  @FocusState private var focus: String?

  var body: some View {
    SheetForm(typed == nil ? "New recovery key" : "Confirm it’s you", close: busy ? nil : { dismiss() }) {
      if let key {
        if let typed {
          ReauthForm {
            Task {
              if let words = await save(typed) { problem = words }
              self.typed = nil
            }
          }
        } else {
          FormError(words: problem)
          RecoveryKeySteps(
            key: key,
            about:
              "This is your new recovery key. Once you confirm it, the old one stops working. Older backups only open with the old key, so keep it until you’ve made a new backup.",
            done: "Use the new key", save: save)
        }
      } else {
        FormText("A new recovery key replaces the one you have. Confirm it’s you first.")
        FormCard {
          FormField("Password", $password, .password, id: "password", focus: $focus)
            .submitLabel(.go).onSubmit(make)
          FormError(words: problem)
        }
        FormButton("Continue", busy: busy, action: make).disabled(password.isEmpty || busy)
          .onAppear { focus = "password" }
      }
    }
    .interactiveDismissDisabled(busy || key != nil)
  }

  private func make() {
    guard !busy, !password.isEmpty else { return }
    busy = true
    problem = nil
    Task {
      switch await session.makeRecoveryKey(password: password) {
      case .success(let made):
        password = ""
        key = made
      case .failure(let error):
        problem =
          ["invalid_credentials", "wrong_password"].contains(error.code)
          ? String(localized: "That’s not your password.") : accountWords(error.code)
      }
      busy = false
    }
  }

  private func save(_ typed: String) async -> String? {
    switch await session.saveRecoveryKey(typed: typed) {
    case nil:
      saved()
      dismiss()
      return nil
    case "reauth_required":
      self.typed = typed
      return nil
    case "unreachable":
      return String(
        localized: "Couldn’t save your keys: the server didn’t answer. Try again in a moment.")
    case .some(let code): return accountWords(code)
    }
  }
}

/// Deletes the account for good, once it's decided who keeps the lists the user shares.
// @feature:account.delete
private struct DeleteAccountSheet: View {
  let hub: ScreenHub
  @Environment(Session.self) private var session
  @Environment(\.dismiss) private var dismiss
  @State private var picks: [DeleteAccount.Handover] = []
  @State private var model: ScreenModel<DeleteAccount>
  @State private var password = ""
  @State private var word = ""
  @State private var problem: String?
  @State private var busy = false
  @FocusState private var focus: String?

  init(hub: ScreenHub) {
    self.hub = hub
    _model = State(initialValue: ScreenModel(.deleteAccount([]), hub))
  }

  private var shown: DeleteAccount? { model.shown.model }
  private var asked: String { String(localized: "DELETE") }
  private var typed: Bool {
    word.trimmingCharacters(in: .whitespaces).compare(asked, options: .caseInsensitive) == .orderedSame
  }

  var body: some View {
    SheetForm("Delete account", close: busy ? nil : { dismiss() }) {
      Group {
        FormText(
          "Your tasks, lists, files, devices, passkeys and agents are deleted for good. This can’t be undone. What you wrote in other people’s lists stays, shown as by a deleted user. To keep a copy, make a backup first (Settings › Backup & export)."
        )
        // @feature:app.lost-key
        if session.lostGoesToo {
          FormText("This also deletes tasks of yours on this phone that it can’t open right now.")
        }
        if let shown {
          ForEach(shown.lists.filter { !$0.heirs.isEmpty }) { handover($0) }
          if shown.fetch == "failed" {
            FormError(words: String(localized: "That didn’t work. Check your connection and try again."))
          }
        }
        FormCard {
          FormField("Current password", $password, .password, id: "password", focus: $focus)
            .submitLabel(.next).onSubmit { focus = "word" }
          FormField("Type \(asked) to confirm", $word, id: "word", focus: $focus)
          FormError(words: problem)
        }
        delete
      }
      .disabled(busy)
    }
    .interactiveDismissDisabled(busy)
    .task(id: picks) {
      let next = ScreenModel<DeleteAccount>(.deleteAccount(picks), hub)
      // The old one stays shown until the new one has something.
      async let running: Void = next.run()
      while next.shown.model == nil, !Task.isCancelled {
        try? await Task.sleep(for: .milliseconds(30))
      }
      if !Task.isCancelled { model = next }
      await running
    }
  }

  private func handover(_ list: DeleteAccount.List) -> some View {
    FormCard {
      HStack(spacing: 12) {
        VStack(alignment: .leading, spacing: 0) {
          Text(verbatim: list.name.isEmpty ? String(localized: "Untitled") : list.name)
            .type(Typography.rowMedium).foregroundStyle(Tone.foreground)
          Text(list.to == nil ? "Deleted for everyone in it" : "Stays for its members")
            .type(Typography.meta)
            .foregroundStyle(list.to == nil ? Tone.destructive : Tone.mutedForeground)
        }
        Spacer(minLength: 0)
        HeldMenu {
          ForEach(list.heirs) { heir in
            Button("Hand over to \(heir.name)") { pick(list.id, heir.id) }
          }
          Button("Delete for everyone", role: .destructive) { pick(list.id, nil) }
        } label: {
          Text(verbatim: list.heirs.first { $0.id == list.to }?.name ?? String(localized: "Delete"))
            .type(Typography.bodyMedium).foregroundStyle(Tone.primaryText)
            .frame(minHeight: ControlSize.control).contentShape(.rect)
        }
      }
    }
  }

  private func pick(_ list: String, _ heir: String?) {
    picks.removeAll { $0.list == list }
    picks.append(.init(list: list, to: heir))
  }

  private var delete: some View {
    Button(action: confirm) {
      Group {
        if busy {
          ProgressView()
        } else {
          Text("Delete my account").type(Typography.rowMedium)
        }
      }
      .foregroundStyle(Tone.destructive)
      .frame(maxWidth: .infinity, minHeight: 48)
      .background(
        Tone.destructiveSoft, in: .rect(cornerRadius: Corner.control, style: .continuous))
      .contentShape(.rect)
    }
    .buttonStyle(.plain)
    .opacity(ready ? 1 : 0.5)
    .disabled(!ready)
    .accessibilityIdentifier("delete account now")
  }

  private var ready: Bool { shown?.ready == true && typed && !password.isEmpty }

  private func confirm() {
    guard !busy, ready, let shown else { return }
    busy = true
    problem = nil
    Task {
      if let end = await session.deleteAccount(password: password, lists: shown.handovers) {
        problem = accountWords(end)
        busy = false
      }
      // Else the start screen says so: this sheet is gone with the profile.
    }
  }
}
