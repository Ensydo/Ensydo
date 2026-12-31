import AuthenticationServices
import CoreImage.CIFilterBuiltins
import EnsydoKit
import SwiftUI

/// Logs in, makes an account, or gets back into one: with a password, on Ensydo's server or the
/// user's own.
struct SignInView: View {
  enum Step: Hashable {
    case logIn, signUp
    /// This server takes only who's invited: the invitation's link is pasted.
    case invitation
    /// The code the server mailed to a new account's address.
    case mailed
    /// The second step: the authenticator app's code, or a backup code.
    case code(backup: Bool)
    case forgot
    /// The mail is on its way, or `asked` for earlier: its link is pasted here.
    case sent(asked: Bool)
    case reset(ResetPage)
    /// The password signed in and opens nothing (`Session.SignIn.needsRecoveryKey`).
    case unlock(reset: Bool)
    /// Another device unlocks this one.
    case link(reset: Bool)
  }

  // Not private: the steps of a reset are in ResetSteps.swift.
  @Environment(Session.self) var session
  @Environment(\.dismiss) var dismiss
  @Environment(\.webAuthenticationSession) private var browser
  @State var step: Step
  @State var form: SignInForm
  @State var key = ""
  @State var link = ""
  /// The clipboard as it was when the link was pasted from it.
  @State var pasted: Int?
  /// The mailed link that's being followed, and the password to set with it.
  @State var reset: Reset?
  @State var newOne = ""
  @State var problem: String?
  /// Said quietly: why there's no sign-up here, that a new code is on its way.
  @State private var note: String?
  @State private var working = false
  @State private var privacy = false
  @FocusState var focus: String?

  static var firstServer: String { Launch.server ?? "https://app.ensydo.com" }

  /// `again`: the account that was open here until its login ended.
  init(signUp: Bool = false, again: Session.Waiting? = nil) {
    _step = State(initialValue: signUp ? .signUp : Self.first(Launch.signIn))
    _reset = State(initialValue: Launch.sampleReset)
    _form = State(
      initialValue: SignInForm(
        server: again?.server.absoluteString ?? Self.firstServer,
        email: ["mailed", "sent"].contains(Launch.signIn) ? "ana@example.com" : again?.email ?? ""))
  }

  /// The step the simulator's scripts ask for.
  private static func first(_ name: String?) -> Step {
    switch name {
    case "signup": .signUp
    case "mailed": .mailed
    case "invitation": .invitation
    case "code": .code(backup: false)
    case "forgot": .forgot
    case "sent": .sent(asked: false)
    case "resetkey": .reset(.key)
    case "startover": .reset(.startOver)
    case "resetpassword": .reset(.password)
    case "unlock": .unlock(reset: false)
    default: .logIn
    }
  }

  var server: String { form.server }
  var email: String { form.email }
  private var password: String { form.password }
  var code: String { form.code }
  private var invitation: Invitation? { form.invitation }

  var busy: Bool { working || session.signingIn }

  var body: some View {
    SheetForm(title, close: busy ? nil : { close() }) {
      Group {
        switch step {
        case .logIn: logIn
        case .signUp: signUp
        case .invitation: invited
        case .mailed: mailed
        case .code(let backup): codes(backup)
        case .forgot: forgot
        case .sent(let asked): sent(asked)
        case .reset(let page): resetting(page)
        case .unlock(let reset): unlock(reset)
        case .link(let reset): LinkStep(back: { go(.unlock(reset: reset)) }, end: ended)
        }
      }
      .disabled(busy)
      if let pulled = session.firstSync { FirstSyncNote(pulled: pulled) }
    }
    .animation(.snappy(duration: Seconds.settle), value: step)
    // A tap beside it mustn't drop what the server already let in, nor what's being sent.
    .interactiveDismissDisabled(busy || waits)
    .sheet(isPresented: $privacy) { PrivacySheet(server: Self.url(server)) }
  }

  private var title: LocalizedStringKey {
    switch step {
    case .logIn: "Log in"
    case .signUp:
      if let invitation {
        if let from = invitation.from { "\(from) invited you" } else { "You’re invited" }
      } else {
        "Create your account"
      }
    case .invitation: "Join with an invitation"
    case .mailed, .sent(asked: false): "Check your email"
    case .code(let backup): backup ? "Backup code" : "Enter the code"
    case .forgot, .sent(asked: true): "Reset your password"
    case .reset(let page): title(page)
    case .unlock: "Enter your recovery key"
    case .link: "Unlock with another device"
    }
  }

  /// Something of this sign-in is held for its next step.
  private var waits: Bool {
    switch step {
    case .mailed, .code, .unlock, .link, .reset: true
    case .logIn, .signUp, .invitation, .forgot, .sent: false
    }
  }

  private func close() {
    Task { await session.cancelSignIn() }
    dismiss()
  }

  func go(_ next: Step) {
    note = nil
    problem = nil
    step = next
  }

  func back(to next: Step) {
    Task { await session.cancelSignIn() }
    form.code = ""
    key = ""
    forgetReset()
    go(next)
  }

  // MARK: Email and password

  private var serverCard: some View {
    FormCard {
      FormField("Server", $form.server, .server, id: "server", focus: $focus)
    }
  }

  private var emailField: some View {
    FormField("Email", $form.email, .email, id: "email", focus: $focus)
  }

  @ViewBuilder private var logIn: some View {
    serverCard
    FormCard {
      emailField.submitLabel(.next).onSubmit { focus = "password" }
      VStack(alignment: .trailing, spacing: 0) {
        FormField("Password", $form.password, .password, id: "password", focus: $focus)
          .submitLabel(.go).onSubmit(sendLogIn)
        TextAction("Forgot password?") { go(.forgot) }.padding(.bottom, -12)
      }
      FormError(words: problem)
      quiet
    }
    FormButton("Log in", busy: busy, action: sendLogIn)
      .disabled(!filled)
      .accessibilityIdentifier("sign in now")
    // @feature:account.login-passkey
    if let url = Self.url(server), session.usesPasskeys(url) {
      WideButton("Log in with a passkey", quiet: true) {
        send { await session.signIn(passkeyAt: url) }
      }
      .disabled(busy)
      .accessibilityIdentifier("sign in with a passkey")
    }
    if let url = Self.url(server), Session.signsInWithBrowser(url) {
      VStack(spacing: 8) {
        WideButton("Continue with the browser", quiet: true) { throughBrowser(url) }
          .disabled(busy)
        Text("Logged in on this iPhone’s browser? One tap there").type(Typography.xs)
          .foregroundStyle(Tone.mutedForeground).multilineTextAlignment(.center)
          .fixedSize(horizontal: false, vertical: true)
      }
      .frame(maxWidth: .infinity)
    }
    VStack(spacing: 0) {
      TextAction("No account yet? Create one", action: wantAccount)
      privacyLink
    }
    .frame(maxWidth: .infinity)
  }

  @ViewBuilder private var signUp: some View {
    if let invitation {
      let host = Self.host(invitation.server)
      FormText("to Ensydo on \(host).")
      if let own = Self.url(Self.firstServer), own != invitation.server {
        FormText(
          "This invitation is for another server than \(Self.host(own)). Your account and tasks would be kept on \(host). Continue only if you expected this."
        )
      }
    } else {
      serverCard
    }
    FormCard {
      emailField.submitLabel(.next).onSubmit { focus = "password" }
      VStack(alignment: .leading, spacing: 6) {
        FormField("Password", $form.password, .newPassword, id: "password", focus: $focus)
          .submitLabel(.go).onSubmit(sendSignUp)
        PasswordHint()
      }
      FormError(words: problem)
    }
    FormButton("Create an account", busy: busy, action: sendSignUp)
      .disabled(!filled || password.count < 8)
      .accessibilityIdentifier("sign up now")
    VStack(spacing: 0) {
      TextAction(invitation == nil ? "Already have an account? Log in" : "I already have an account") {
        form.leaveInvitation()
        go(.logIn)
      }
      privacyLink
    }
    .frame(maxWidth: .infinity)
  }

  @ViewBuilder private var quiet: some View {
    if let note {
      Text(verbatim: note).type(Typography.xs).foregroundStyle(Tone.mutedForeground)
        .fixedSize(horizontal: false, vertical: true)
    }
  }

  private var privacyLink: some View {
    Button { privacy = true } label: {
      HStack(spacing: 6) {
        Glyph(.lock, 14)
        Text("Encrypted on your device. Privacy").type(Typography.xs)
      }
      .foregroundStyle(Tone.mutedForeground)
      .frame(minHeight: ControlSize.control)
      .contentShape(.rect)
    }
    .buttonStyle(.plain)
  }

  private var filled: Bool {
    email.contains("@") && !password.isEmpty && Self.url(server) != nil
  }

  private func sendLogIn() {
    guard filled, let url = Self.url(server) else { return }
    send { await session.signIn(server: url, email: email, password: password) }
  }

  /// Signed in by the system's browser, where the account may be open already.
  // @feature:account.app-handoff
  private func throughBrowser(_ url: URL) {
    guard !busy else { return }
    problem = nil
    note = nil
    focus = nil
    working = true
    Task {
      defer { working = false }
      switch await session.startBrowser(server: url) {
      case .failure(let error): problem = words(error.code)
      case .success(let page):
        do {
          let back = try await browser.authenticate(
            using: page, callbackURLScheme: Session.browserScheme)
          let end = await session.finishBrowser(back)
          // Its other words are about a password.
          ended(end == .failed("expired") ? .failed("other_login") : end)
        } catch {
          await session.cancelSignIn()
          if (error as? ASWebAuthenticationSessionError)?.code != .canceledLogin {
            problem = words("browser")
          }
        }
      }
    }
  }

  /// To sign-up, if this server takes new accounts; else it's said here.
  private func wantAccount() {
    guard let url = Self.url(server) else { return }
    ask(url) { offer in
      if offer?.inviteOnly == true {
        go(.invitation)
      } else if offer?.signUp == false {
        note = String(localized: "This server doesn’t allow creating accounts.")
      } else {
        go(.signUp)
      }
    }
  }

  private func sendSignUp() {
    guard filled, password.count >= 8, let url = Self.url(server) else { return }
    send {
      await session.signUp(server: url, email: email, password: password, invitation: invitation)
    }
  }

  // MARK: An invitation

  // @feature:account.sign-up-invite-only
  @ViewBuilder private var invited: some View {
    FormText(
      "New accounts need an invitation here. Copy the link from the invitation you got, and paste it."
    )
    FormCard {
      FormField("Invitation link", $link, .link, id: "invitation", focus: $focus)
        .submitLabel(.go).onSubmit(sendInvitation)
      FormError(words: problem)
    }
    FormButton("Continue", busy: busy, action: sendInvitation).disabled(link.isEmpty)
      .onAppear { focus = "invitation" }
    TextAction("Back to log in") { go(.logIn) }.frame(maxWidth: .infinity)
  }

  private func sendInvitation() {
    guard !link.isEmpty, !busy else { return }
    problem = nil
    focus = nil
    Task {
      switch await session.invitation(link) {
      case .success(let found):
        form.take(found)
        link = ""
        go(.signUp)
      case .failure(let error): problem = words(error.code)
      }
    }
  }

  static func host(_ server: URL) -> String {
    let host = server.host() ?? ""
    return server.port.map { "\(host):\($0)" } ?? host
  }

  // MARK: Codes

  @ViewBuilder private var mailed: some View {
    FormText("We sent a 6-digit code to \(email). Type it here to go on.")
    FormCard {
      FormField("Code from the email", $form.code, .code, id: "code", focus: $focus)
        .onSubmit(sendMailed)
      FormError(words: problem)
      quiet
    }
    FormButton("Continue", busy: busy, action: sendMailed).disabled(code.isEmpty)
    HStack {
      TextAction("Send a new code") {
        form.code = ""
        sendSignUp()
      }
      Spacer(minLength: 0)
      TextAction("Another address") { back(to: .signUp) }
    }
    .onAppear { focus = "code" }
  }

  private func sendMailed() {
    guard !code.isEmpty, let url = Self.url(server) else { return }
    send {
      await session.signUp(
        server: url, email: email, password: password, code: code, invitation: invitation)
    }
  }

  @ViewBuilder private func codes(_ backup: Bool) -> some View {
    if backup {
      FormText("Type one of the backup codes you kept when you set it up. Each works once.")
    } else {
      FormText("Open your authenticator app and type the 6-digit code for Ensydo.")
    }
    FormCard {
      FormField(backup ? "Backup code" : "Code", $form.code, .code, id: "code", focus: $focus)
        .onSubmit(sendCode)
      FormError(words: problem)
    }
    FormButton("Log in", busy: busy, action: sendCode).disabled(code.isEmpty)
      .onAppear { focus = "code" }
    TextAction(backup ? "Use the authenticator app" : "Lost your phone? Use a backup code") {
      form.code = ""
      go(.code(backup: !backup))
    }
    .frame(maxWidth: .infinity)
  }

  private func sendCode() {
    guard !code.isEmpty else { return }
    send { await session.signIn(code: code) }
  }

  // MARK: A forgotten password

  // @feature:account.forgot-password
  @ViewBuilder private var forgot: some View {
    FormText("We’ll email you a link to set a new password.")
    FormCard {
      Text("Have your recovery key ready").type(Typography.rowMedium)
        .foregroundStyle(Tone.foreground)
      FormText(
        "A new password gets you into your account, but it can’t open your tasks: only your recovery key or a passkey can. Without either, your tasks, lists and attachments are gone for good."
      )
    }
    FormCard {
      emailField.submitLabel(.send).onSubmit(sendForgot)
      FormError(words: problem)
    }
    FormButton("Send link", busy: busy, action: sendForgot)
      .disabled(!email.contains("@") || Self.url(server) == nil)
    VStack(spacing: 0) {
      TextAction("I already have the link") { go(.sent(asked: true)) }
      TextAction("Back to log in") { go(.logIn) }
    }
    .frame(maxWidth: .infinity)
  }

  @ViewBuilder private func sent(_ asked: Bool) -> some View {
    if asked {
      FormText("Copy the link from the email and paste it here. Have your recovery key ready.")
    } else {
      FormText(
        "If there’s an account for \(email), a link is on its way. It works once and expires after an hour. Copy it and paste it here, with your recovery key ready."
      )
    }
    pasteLink
    VStack(spacing: 0) {
      TextAction(asked ? "Send a new link" : "Send it again") {
        if asked { go(.forgot) } else { sendForgot() }
      }
      TextAction("Back to log in") {
        link = ""
        go(.logIn)
      }
    }
    .frame(maxWidth: .infinity)
  }

  private func sendForgot() {
    guard email.contains("@"), let url = Self.url(server) else { return }
    ask(url) { offer in
      if offer?.reset == false {
        return problem = String(localized: "Ask your server’s admin to reset it.")
      }
      let end = await session.forgotPassword(server: url, email: email)
      if let end { problem = words(end) } else { go(.sent(asked: false)) }
    }
  }

  // MARK: The recovery key

  // @feature:account.unlock-recovery-key
  @ViewBuilder private func unlock(_ reset: Bool) -> some View {
    if reset {
      FormText(
        "Your tasks are locked with your old password: the recovery key opens them, and from then on your new password does."
      )
    } else {
      FormText(
        "This password doesn’t open your tasks yet: the recovery key does, and from then on your password too."
      )
    }
    FormCard {
      FormField("Recovery key", $key, .key, id: "recovery key", focus: $focus)
      FormError(words: problem)
    }
    FormButton("Unlock", busy: busy, action: sendKey).disabled(key.isEmpty)
    WideButton("Unlock with another device", quiet: true) { go(.link(reset: reset)) }
    FormText(
      "No recovery key and no other device? Then nobody can open your tasks again. You can reset your password and start over with an empty account."
    )
    TextAction("Reset your password") { back(to: .forgot) }.frame(maxWidth: .infinity)
  }

  private func sendKey() {
    guard !key.isEmpty else { return }
    send { await session.unlock(recoveryKey: key) }
  }

  // MARK: What came of it

  private func ask(_ url: URL, _ then: @escaping (ServerOffer?) async -> Void) {
    guard !busy else { return }
    problem = nil
    note = nil
    working = true
    Task {
      await then(await ServerOffer.ask(url))
      working = false
    }
  }

  private func send(_ call: @escaping () async -> Session.SignIn) {
    guard !busy else { return }
    problem = nil
    note = nil
    focus = nil
    Task { ended(await call()) }
  }

  private func ended(_ end: Session.SignIn) {
    switch end {
    // The app opens underneath.
    case .signedIn: dismiss()
    case .twoStep: go(.code(backup: false))
    case .mailedCode:
      if step == .mailed {
        note = String(localized: "A new code is on its way.")
      } else {
        form.code = ""
        go(.mailed)
      }
    case .needsRecoveryKey(let reset): go(.unlock(reset: reset))
    // The user closed iOS's passkey sheet.
    case .failed("cancelled"): break
    case .failed(let why):
      let said = words(why)
      switch step {
      case .code where why != "wrong_code" && why != "unreachable":
        // The password has to be typed anew: the server forgot this sign-in.
        back(to: .logIn)
      case .link(let reset): go(.unlock(reset: reset))
      case .signUp where why == "email_taken":
        // The next sign-up may be on another server.
        form.leaveInvitation()
        go(.logIn)
      case .signUp where why == "invite_only", .signUp where why == "invalid_invite",
        .mailed where why == "invalid_invite":
        form.leaveInvitation()
        go(.invitation)
      default: break
      }
      // After the step changed, which clears it.
      problem = said
    }
  }

  /// The server as typed: https unless it says otherwise.
  static func url(_ typed: String) -> URL? {
    let t = typed.trimmingCharacters(in: .whitespacesAndNewlines)
    guard let url = URL(string: t.contains("://") ? t : "https://\(t)"),
      let scheme = url.scheme, ["https", "http"].contains(scheme), url.host()?.isEmpty == false
    else { return nil }
    return url
  }

  func words(_ why: String) -> String {
    switch why {
    case "invalid_credentials", "wrong_password":
      switch step {
      case .unlock, .reset: String(localized: "That isn’t this account’s recovery key.")
      default: String(localized: "Wrong email or password. Check both, or reset your password.")
      }
    case "wrong_recovery_key": String(localized: "That isn’t this account’s recovery key.")
    case "malformed_recovery_key": String(localized: "A recovery key has 32 letters and digits.")
    case "wrong_code":
      switch step {
      case .mailed: String(localized: "That code doesn’t match. Check the newest email from Ensydo.")
      case .code(backup: true), .reset where reset?.backup == true:
        String(localized: "That backup code doesn’t work: it’s wrong or used already.")
      default: String(localized: "That code doesn’t match. Try the newest one.")
      }
    case "handoff_no_key":
      session.usesPasskeys(Self.url(server))
        ? String(
          localized:
            "The browser didn’t hand over the key to your data. Log in with your password or a passkey instead."
        )
        : String(
          localized:
            "The browser didn’t hand over the key to your data. Log in with your password instead.")
    case "other_login", "no_sign_in": String(localized: "That sign-in expired. Try again.")
    case "browser": String(localized: "The browser didn’t open. Log in with your password instead.")
    case "expired": String(localized: "That took too long. Sign in with your password again.")
    case "code_required" where reset != nil:
      String(localized: "Two-factor authentication is on: the code from your authenticator app too.")
    case "invalid_token":
      String(localized: "This link was used or has expired. Send a new one.")
    case "keys_changed":
      String(
        localized:
          "Your keys were changed on another device in the meantime. Send yourself a new link.")
    case "password_set": String(localized: "Your new password is set. Log in with it.")
    case "maybe_set":
      String(
        localized:
          "Your new password may be set already. Log in with it, or send a new link if that doesn’t work.")
    case "expired_code", "code_required":
      String(localized: "That code has run out. Send a new one.")
    case "too_many_attempts":
      String(localized: "Too many attempts. Wait 15 minutes, then try again.")
    case "way_back":
      String(
        localized: "Your older tasks on this phone couldn’t be opened just now. Nothing is lost. Try again.")
    case "unreachable":
      String(localized: "The server can’t be reached. Check your connection and try again.")
    case "plain_http":
      String(localized: "Use https:// here. Plain http only works in your own network.")
    case "bound":
      String(localized: "Another account’s data is kept apart on this phone now. Log in once more.")
    case "email_taken": String(localized: "There’s already an account with this email.")
    case "signup_disabled": String(localized: "This server doesn’t allow creating accounts.")
    case "invite_only": String(localized: "New accounts need an invitation")
    case "not_an_invitation":
      String(localized: "That isn’t an invitation’s link. Copy the whole link and paste it again.")
    case "invalid_invite":
      String(
        localized: "This invitation was used, has expired or was withdrawn. Ask for a new one.")
    case "password_login_disabled":
      String(localized: "This server doesn’t allow logging in with a password.")
    case "blocked": String(localized: "This account is blocked. Ask the server’s admin.")
    case "passkey_cant_unlock" where reset != nil:
      String(localized: "That passkey can’t unlock. Use your recovery key.")
    case "unknown_passkey", "wrong_passkey", "passkey_cant_unlock", "none", "failed":
      passkeyWords(why) ?? why
    default:
      reset == nil
        ? String(localized: "Couldn’t log you in. Try again. (\(why))")
        : String(localized: "That didn’t work. Try again. (\(why))")
    }
  }
}

/// A code another device of the account scans, which then hands this one the key.
// @feature:account.unlock-other-device
private struct LinkStep: View {
  let back: () -> Void
  let end: (Session.SignIn) -> Void
  @Environment(Session.self) private var session
  @Environment(\.scenePhase) private var scene
  @State private var link: URL?
  @State private var failed = false
  @State private var copied = false
  /// Another one each time it's asked for.
  @State private var round = 0

  var body: some View {
    FormText(
      "Scan this with a device where you’re logged in to Ensydo, or copy the link and open it there. That device asks before it unlocks this one."
    )
    Group {
      if failed {
        VStack(spacing: 4) {
          FormText("That code has run out, or the server can’t be reached.")
          TextAction("Make a new one") { round += 1 }
        }
      } else if let link, let code = Self.code(link.absoluteString) {
        // Dark on light whatever the app looks like: many cameras read nothing else.
        Image(uiImage: code).interpolation(.none).resizable().scaledToFit()
          .frame(width: 224, height: 224)
          .padding(16)
          .background(.white, in: .rect(cornerRadius: Corner.card, style: .continuous))
          .secretWhenLeft()
          .accessibilityLabel("Code to scan")
        TextAction(copied ? "Copied" : "Copy link") {
          Pasteboard.secret(link.absoluteString, shared: true)
          copied = true
        }
      } else {
        ProgressView().frame(height: 256)
      }
    }
    .frame(maxWidth: .infinity)
    WideButton("Use the recovery key", quiet: true, action: back)
      .task(id: round) { await wait() }
  }

  private func wait() async {
    (failed, copied) = (false, false)
    link = nil
    guard case .success(let url) = await session.askLink() else { return failed = true }
    link = url
    while !Task.isCancelled {
      try? await Task.sleep(for: .seconds(2))
      // Off screen it isn't asked for: iOS stops the app there anyway.
      guard !Task.isCancelled, scene == .active else { continue }
      switch await session.checkLink() {
      case .waiting: continue
      case .expired: return failed = true
      case .ended(.failed("unreachable")): continue
      case .ended(let how): return end(how)
      }
    }
  }

  private static func code(_ text: String) -> UIImage? {
    let filter = CIFilter.qrCodeGenerator()
    filter.message = Data(text.utf8)
    filter.correctionLevel = "M"
    guard let out = filter.outputImage,
      let image = CIContext().createCGImage(out, from: out.extent)
    else { return nil }
    return UIImage(cgImage: image)
  }
}
