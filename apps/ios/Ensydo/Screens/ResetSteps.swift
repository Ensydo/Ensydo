import EnsydoKit
import SwiftUI

/// The steps after the mailed link: what opens the tasks, then the new password.
// @feature:account.forgot-password
extension SignInView {
  /// Where a reset stands.
  struct Reset {
    var link: PasswordReset
    /// What the link's server said of the account; nil until it did.
    var check: ResetCheck?
    var way = ResetWay.nothingToOpen
    /// The code is one of the backup ones.
    var backup = false
    var understood = false
  }

  enum ResetPage: Hashable {
    /// The link is for another server than the one the log-in is set to.
    case ask
    case checking, key, startOver, password
  }

  func title(_ page: ResetPage) -> LocalizedStringKey {
    switch page {
    case .ask: "Reset your password on \(host)?"
    case .checking: "Reset your password"
    case .key: "Enter your recovery key"
    case .startOver: "Your tasks can’t be recovered"
    case .password: "Set a new password"
    }
  }

  private var host: String { reset.map { Self.host($0.link.server) } ?? "" }
  private var resetEmail: String { reset?.link.email ?? email }

  @ViewBuilder func resetting(_ page: ResetPage) -> some View {
    switch page {
    case .ask: asked
    case .checking: checking
    case .key: resetKey
    case .startOver: startOver
    case .password: newPassword
    }
  }

  // MARK: The link

  /// Where the mailed link goes. Tapped in the mail it opens in the browser, which can do the same.
  @ViewBuilder var pasteLink: some View {
    FormCard {
      FormField("Link from the email", $link, .link, id: "reset link", focus: $focus)
        .submitLabel(.go).onSubmit(takeLink)
        .onChange(of: link) { old, new in
          // Many letters at once aren't typed.
          if new.count > old.count + 8 { pasted = UIPasteboard.general.changeCount }
        }
      FormError(words: problem)
    }
    FormButton("Continue", busy: busy, action: takeLink).disabled(link.isEmpty)
  }

  func takeLink() {
    guard !link.isEmpty, !busy else { return }
    focus = nil
    guard let found = PasswordReset(text: link) else {
      problem = String(
        localized: "That isn’t the link from the email. Copy the whole link and paste it again.")
      return
    }
    // It opens the account until it's used: not left lying there. Never read, which iOS asks about;
    // what was copied since stays.
    if let pasted, pasted == UIPasteboard.general.changeCount { UIPasteboard.general.items = [] }
    pasted = nil
    link = ""
    reset = Reset(link: found)
    if let own = Self.url(server), found.isFor(own) { check() } else { go(.reset(.ask)) }
  }

  @ViewBuilder private var asked: some View {
    FormText(
      "This link is for another server than \(Self.url(server).map(Self.host) ?? server). Continue only if you asked for it there."
    )
    FormButton("Continue", busy: busy, action: check)
    TextAction("Back to log in") { back(to: .logIn) }.frame(maxWidth: .infinity)
  }

  @ViewBuilder private var checking: some View {
    if problem == nil {
      HStack(spacing: 10) {
        ProgressView()
        FormText("Checking the link…")
      }
      .accessibilityElement(children: .combine)
    } else {
      FormError(words: problem)
      FormButton("Try again", busy: busy, action: check)
    }
    TextAction("Back to log in") { back(to: .logIn) }.frame(maxWidth: .infinity)
  }

  private func check() {
    guard let link = reset?.link else { return }
    go(.reset(.checking))
    Task {
      switch await session.checkReset(link) {
      case .success(let found):
        reset?.check = found
        go(.reset(found.step == .key ? .key : .password))
      case .failure(let why): failed(why)
      }
    }
  }

  // MARK: What opens the tasks

  // @feature:account.reset-recovery-key
  @ViewBuilder private var resetKey: some View {
    FormText(
      "For \(resetEmail). Your tasks are locked with your old password: the recovery key opens them, and from then on your new password does."
    )
    FormCard {
      FormField("Recovery key", $key, .key, id: "recovery key", focus: $focus)
      FormError(words: problem)
    }
    FormButton("Continue", busy: busy, action: tryKey).disabled(key.isEmpty)
      .onAppear { focus = "recovery key" }
    VStack(spacing: 0) {
      if passkeyOpens { TextAction("Use a passkey instead", action: openWithPasskey) }
      TextAction("I don’t have my recovery key") {
        reset?.understood = false
        go(.reset(.startOver))
      }
    }
    .frame(maxWidth: .infinity)
    passkeyElsewhere
  }

  private var passkeyOpens: Bool {
    reset?.check?.passkeys == true && session.usesPasskeys(reset?.link.server)
  }

  /// The account has one that iOS doesn't let the app use: nobody starts over for that.
  @ViewBuilder private var passkeyElsewhere: some View {
    if reset?.check?.passkeys == true, !passkeyOpens {
      FormText(
        "Your account has a passkey. It may open your tasks too: open the link from the email in your browser and use it there."
      )
    }
  }

  private func openWithPasskey() {
    guard let link = reset?.link, !busy else { return }
    problem = nil
    focus = nil
    Task {
      if let why = await session.openReset(link) {
        if why.code != "cancelled" { failed(why) }
      } else {
        reset?.way = .passkey
        go(.reset(.password))
      }
    }
  }

  private func tryKey() {
    guard let link = reset?.link, !key.isEmpty, !busy else { return }
    problem = nil
    focus = nil
    let typed = key
    Task {
      switch await session.checkReset(link, recoveryKey: typed) {
      case .success(let found):
        reset?.check = found
        guard found.step != .key else { return }
        reset?.way = .recoveryKey(typed)
        go(.reset(.password))
      case .failure(let why): failed(why)
      }
    }
  }

  // @feature:account.start-over
  @ViewBuilder private var startOver: some View {
    FormText(
      "Without your recovery key or a passkey, nobody can open them again: not you, not the server’s admin. They were encrypted on your devices, and only those keys open them."
    )
    passkeyElsewhere
    FormCard {
      Text("Starting over deletes for good:").type(Typography.rowMedium)
        .foregroundStyle(Tone.foreground)
        .accessibilityAddTraits(.isHeader)
      gone("all your tasks, notes and routines")
      gone("your lists, tags and settings")
      gone("your attachments")
      if waitsHere { gone("tasks waiting on this phone for this email, even if they never synced") }
    }
    FormText(
      "You keep your account and email, empty. Lists you shared stay with the people you shared them with."
    )
    FormCard {
      Toggle(isOn: Binding { reset?.understood == true } set: { reset?.understood = $0 }) {
        Text("I understand my tasks are gone for good.").type(Typography.body)
          .foregroundStyle(Tone.foreground)
          .fixedSize(horizontal: false, vertical: true)
      }
      .tint(Tone.primary)
      .accessibilityIdentifier("understood")
    }
    // Nothing goes before the new password is set.
    WideButton("Delete my data and start over", destructive: true) {
      reset?.way = .startOver
      go(.reset(.password))
    }
    .disabled(reset?.understood != true)
    .accessibilityIdentifier("start over")
    TextAction("I found my recovery key") { go(.reset(.key)) }.frame(maxWidth: .infinity)
  }

  /// A login of this address ended here, and its store goes with the account.
  private var waitsHere: Bool { reset.map { session.waits(for: $0.link) } ?? false }

  private func gone(_ what: LocalizedStringKey) -> some View {
    HStack(alignment: .firstTextBaseline, spacing: 10) {
      Glyph(.none, 16).foregroundStyle(Tone.mutedForeground)
        .alignmentGuide(.firstTextBaseline) { $0[.bottom] - 3 }
      Text(what).type(Typography.body).foregroundStyle(Tone.foreground)
        .fixedSize(horizontal: false, vertical: true)
    }
  }

  // MARK: The new password

  @ViewBuilder private var newPassword: some View {
    switch reset?.way {
    case .recoveryKey, .passkey: FormText("For \(resetEmail). Your tasks stay.")
    case .startOver:
      FormText("For \(resetEmail). Your tasks are deleted as soon as the new password is set.")
    default: FormText("For \(resetEmail).")
    }
    FormCard {
      VStack(alignment: .leading, spacing: 6) {
        FormField("New password", $newOne, .newPassword, id: "new password", focus: $focus)
          .submitLabel(asksCode ? .next : .go)
          .onSubmit { if asksCode { focus = "code" } else { setPassword() } }
        PasswordHint()
      }
      if asksCode {
        VStack(alignment: .leading, spacing: 6) {
          FormField(
            reset?.backup == true ? "Backup code" : "Code", $form.code, .code, id: "code",
            focus: $focus
          )
          .onSubmit(setPassword)
          Text(
            reset?.backup == true
              ? "Type one of the backup codes you kept when you set it up. Each works once."
              : "Two-factor authentication is on: the code from your authenticator app too."
          )
          .type(Typography.xs).foregroundStyle(Tone.mutedForeground)
          .fixedSize(horizontal: false, vertical: true)
          TextAction(
            reset?.backup == true ? "Use the authenticator app" : "Lost your phone? Use a backup code"
          ) {
            form.code = ""
            problem = nil
            reset?.backup.toggle()
          }
        }
      }
      FormError(words: problem)
    }
    FormButton("Set password", busy: busy, action: setPassword)
      .disabled(newOne.count < 8 || (asksCode && code.isEmpty))
      .accessibilityIdentifier("set password")
      .onAppear { focus = "new password" }
  }

  var asksCode: Bool { reset?.check?.twoStep == true }

  private func setPassword() {
    guard let now = reset, newOne.count >= 8, !(asksCode && code.isEmpty), !busy else { return }
    problem = nil
    focus = nil
    Task {
      let why = await session.resetPassword(
        now.link, to: newOne, now.way, code: asksCode ? code : nil)
      // Nil: the app opens underneath.
      if let why { failed(why) } else { dismiss() }
    }
  }

  // MARK: What came of it

  private func failed(_ why: ResetProblem) {
    // Said for the page it happened on, and after the page changed, which clears it.
    let said = words(why.code)
    switch why.step {
    case .key where step != .reset(.key): go(.reset(.key))
    case .forgot: startAnew(why.code == "maybe_set" ? .logIn : .forgot)
    case .code: reset?.check?.twoStep = true
    default:
      if why.code == "password_set" { startAnew(.logIn) }
    }
    problem = said
  }

  /// The link is done with, and what was typed for it.
  private func startAnew(_ next: Step) {
    if let reset {
      form.email = reset.link.email
      form.server = reset.link.server.absoluteString
    }
    forgetReset()
    go(next)
  }

  func forgetReset() {
    reset = nil
    newOne = ""
    key = ""
    form.code = ""
  }
}

/// Under a field for a new password.
struct PasswordHint: View {
  var body: some View {
    Text("At least 8 characters. It also unlocks your tasks, so keep it in a password manager.")
      .type(Typography.xs).foregroundStyle(Tone.mutedForeground)
      .fixedSize(horizontal: false, vertical: true)
  }
}

/// After a reset that ended more than the other devices' logins: what went, and how to set it up
/// again. Before the app's own pages, until it's read.
// @feature:account.forgot-password
struct RevokedPage: View {
  let revoked: Revoked
  let done: () -> Void
  @Environment(Session.self) private var session

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 16) {
        Text("Your new password is set").type(Typography.title).foregroundStyle(Tone.foreground)
          .accessibilityAddTraits(.isHeader)
          .padding(.top, 32)
        FormText(
          "The password reset removed ways into your account that someone else may have added.")
        FormCard {
          if revoked.apiKeys > 0 { line("API keys revoked: \(revoked.apiKeys)") }
          if revoked.agents > 0 { line("Agents signed out: \(revoked.agents)") }
          if revoked.passkeys > 0 { line("Passkeys removed: \(revoked.passkeys)") }
        }
        if revoked.apiKeys + revoked.agents > 0 {
          FormText("Create new keys and reconnect your agents in Settings › API keys & agents.")
        }
        if revoked.passkeys > 0 {
          if session.usesPasskeys(session.server) {
            FormText("Add your passkeys again in Settings › Privacy & security.")
          } else {
            FormText("Add your passkeys again on the web, in Settings › Privacy & security.")
          }
        }
        WideButton("Done", action: done).accessibilityIdentifier("revoked done")
      }
      .padding(.horizontal, 16)
      .padding(.bottom, 20)
      .frame(maxWidth: 480)
      .frame(maxWidth: .infinity)
    }
    .background(Tone.ground.ignoresSafeArea())
  }

  private func line(_ words: LocalizedStringKey) -> some View {
    Text(words).type(Typography.body).foregroundStyle(Tone.foreground)
      .fixedSize(horizontal: false, vertical: true)
  }
}
