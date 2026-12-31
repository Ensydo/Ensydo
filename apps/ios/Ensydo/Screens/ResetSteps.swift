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

  func title(_ page: ResetPage) -> String {
    switch page {
    case .ask, .checking: String(localized: "Reset your password")
    case .key: String(localized: "Enter your recovery key")
    case .startOver: String(localized: "Your tasks can’t be recovered")
    case .password: String(localized: "Set a new password")
    }
  }

  private var host: String { flow.reset.map { Self.host($0.link.server) } ?? "" }
  private var resetEmail: String { flow.reset?.link.email ?? email }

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
    FormField("Link from the email", $flow.link, .link, id: "reset link", focus: $focus)
      .submitLabel(.go).onSubmit(takeLink)
      .onChange(of: flow.link) { old, new in
        // Many letters at once aren't typed.
        if new.count > old.count + 8 { flow.pasted = UIPasteboard.general.changeCount }
      }
    FormError(words: problem)
    FormButton("Continue", busy: busy, action: takeLink).disabled(flow.link.isEmpty)
  }

  func takeLink() {
    guard !flow.link.isEmpty, !busy else { return }
    focus = nil
    guard let found = PasswordReset(text: flow.link) else {
      return say(
        String(
          localized: "That isn’t the link from the email. Copy the whole link and paste it again."))
    }
    // It opens the account until it's used: not left lying there. Never read, which iOS asks about;
    // what was copied since stays.
    if let pasted = flow.pasted, pasted == UIPasteboard.general.changeCount {
      UIPasteboard.general.items = []
    }
    flow.pasted = nil
    flow.link = ""
    flow.reset = Reset(link: found)
    if let own = Self.url(server), found.isFor(own) { check() } else { go(.reset(.ask)) }
  }

  @ViewBuilder private var asked: some View {
    FormText(
      "This link sets a new password on \(host), not on \(Self.url(server).map(Self.host) ?? server). Continue only if you asked for it there."
    )
    FormButton("Continue", busy: busy, action: check)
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
  }

  private func check() {
    guard let link = flow.reset?.link, !busy else { return }
    flow.run {
      await session.checkReset(link)
    } then: {
      switch $0 {
      case .success(let found):
        flow.reset?.check = found
        go(.reset(found.step == .key ? .key : .password))
      case .failure(let why):
        // There it can be tried again, unless the link is no good.
        go(.reset(.checking))
        failed(why)
      }
    }
  }

  // MARK: What opens the tasks

  // @feature:account.reset-recovery-key
  @ViewBuilder private var resetKey: some View {
    FormText(
      "For \(resetEmail). Your tasks are locked with your old password: the recovery key opens them, and from then on your new password does."
    )
    FormField("Recovery key", $flow.key, .key, id: "recovery key", focus: $focus)
    FormError(words: problem)
    FormButton("Continue", busy: busy, action: tryKey).disabled(flow.key.isEmpty)
      .onAppear { focus = "recovery key" }
    VStack(spacing: 0) {
      if passkeyOpens { TextAction("Use a passkey instead", action: openWithPasskey) }
      TextAction("I don’t have my recovery key") {
        flow.reset?.understood = false
        go(.reset(.startOver))
      }
    }
    .multilineTextAlignment(.center)
    .frame(maxWidth: .infinity)
    passkeyElsewhere
  }

  private var passkeyOpens: Bool {
    flow.reset?.check?.passkeys == true && session.usesPasskeys(flow.reset?.link.server)
  }

  /// The account has one that iOS doesn't let the app use: nobody starts over for that.
  @ViewBuilder private var passkeyElsewhere: some View {
    if flow.reset?.check?.passkeys == true, !passkeyOpens {
      FormText(
        "Your account has a passkey. It may open your tasks too: open the link from the email in your browser and use it there."
      )
    }
  }

  private func openWithPasskey() {
    guard let link = flow.reset?.link, !busy else { return }
    focus = nil
    flow.run {
      await session.openReset(link)
    } then: { why in
      if let why {
        if why.code != "cancelled" { failed(why) }
      } else {
        flow.reset?.way = .passkey
        go(.reset(.password))
      }
    }
  }

  private func tryKey() {
    guard let link = flow.reset?.link, !flow.key.isEmpty, !busy else { return }
    focus = nil
    let typed = flow.key
    flow.run {
      await session.checkReset(link, recoveryKey: typed)
    } then: {
      switch $0 {
      case .success(let found):
        flow.reset?.check = found
        guard found.step != .key else { return }
        flow.reset?.way = .recoveryKey(typed)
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
      Toggle(
        isOn: Binding { flow.reset?.understood == true } set: { flow.reset?.understood = $0 }
      ) {
        Text("I understand my tasks are gone for good.").type(Typography.body)
          .foregroundStyle(Tone.foreground)
          .fixedSize(horizontal: false, vertical: true)
      }
      .tint(Tone.primary)
      .accessibilityIdentifier("understood")
    }
    // Nothing goes before the new password is set.
    WideButton("Delete my data and start over", destructive: true) {
      flow.reset?.way = .startOver
      go(.reset(.password))
    }
    .disabled(flow.reset?.understood != true)
    .accessibilityIdentifier("start over")
    TextAction("I found my recovery key") { go(.reset(.key)) }.centered
  }

  /// A login of this address ended here, and its store goes with the account.
  private var waitsHere: Bool { flow.reset.map { session.waits(for: $0.link) } ?? false }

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
    switch flow.reset?.way {
    case .recoveryKey, .passkey: FormText("For \(resetEmail). Your tasks stay.")
    case .startOver:
      FormText("For \(resetEmail). Your tasks are deleted as soon as the new password is set.")
    default: FormText("For \(resetEmail).")
    }
    Group {
      VStack(alignment: .leading, spacing: 6) {
        FormField("New password", $flow.newOne, .newPassword, id: "new password", focus: $focus)
          .submitLabel(asksCode ? .next : .go)
          .onSubmit { if asksCode { focus = "code" } else { setPassword() } }
        PasswordHint()
      }
      if asksCode {
        VStack(alignment: .leading, spacing: 6) {
          FormField(
            flow.reset?.backup == true ? "Backup code" : "Code", $flow.form.code, .code, id: "code",
            focus: $focus
          )
          .onSubmit(setPassword)
          Text(
            flow.reset?.backup == true
              ? "Type one of the backup codes you kept when you set it up. Each works once."
              : "Two-factor authentication is on: the code from your authenticator app too."
          )
          .type(Typography.xs).foregroundStyle(Tone.mutedForeground)
          .fixedSize(horizontal: false, vertical: true)
          TextAction(
            flow.reset?.backup == true
              ? "Use the authenticator app" : "Lost your phone? Use a backup code"
          ) {
            flow.form.code = ""
            flow.problems[step] = nil
            flow.reset?.backup.toggle()
          }
        }
      }
      FormError(words: problem)
    }
    FormButton("Set password", busy: busy, action: setPassword)
      .disabled(flow.newOne.count < 8 || (asksCode && code.isEmpty))
      .accessibilityIdentifier("set password")
      .onAppear { focus = "new password" }
  }

  var asksCode: Bool { flow.reset?.check?.twoStep == true }

  private func setPassword() {
    guard let now = flow.reset, flow.newOne.count >= 8, !(asksCode && code.isEmpty), !busy
    else { return }
    focus = nil
    let (password, code) = (flow.newOne, asksCode ? code : nil)
    flow.run {
      await session.resetPassword(now.link, to: password, now.way, code: code)
    } then: { why in
      // Nil: the app opens in its place.
      if let why { failed(why) }
    }
  }

  // MARK: What came of it

  private func failed(_ why: ResetProblem) {
    // Said for the page it happened on, and after the page changed, which clears it.
    let said = words(why.code)
    switch why.step {
    case .key where flow.path.last != .reset(.key): go(.reset(.key))
    case .forgot: startAnew(why.code == "maybe_set" ? .logIn : .forgot)
    case .code: flow.reset?.check?.twoStep = true
    default:
      if why.code == "password_set" { startAnew(.logIn) }
    }
    say(said)
  }

  /// The link is done with, and what was typed for it.
  private func startAnew(_ next: Step) {
    let link = flow.reset?.link
    back(to: next)
    if let link {
      flow.form.email = link.email
      let server = link.server.absoluteString
      // A password typed for one server never goes to another.
      if flow.form.server != server { flow.form.password = "" }
      flow.form.server = server
    }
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
    NavigationStack {
      FormPage(String(localized: "Your new password is set"), root: true) {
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
    }
  }

  private func line(_ words: LocalizedStringKey) -> some View {
    Text(words).type(Typography.body).foregroundStyle(Tone.foreground)
      .fixedSize(horizontal: false, vertical: true)
  }
}
