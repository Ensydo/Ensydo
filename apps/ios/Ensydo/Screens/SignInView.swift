import AuthenticationServices
import CoreImage.CIFilterBuiltins
import EnsydoKit
import SwiftUI

/// A page of the sign-in: logs in, makes an account, or gets back into one, on Ensydo's server or
/// the user's own. Each lies over the one before (`SignInFlow`).
struct SignInView: View {
  enum Step: Hashable {
    case logIn, signUp
    /// Which server, for those who have one of their own.
    case server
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
  let step: Step
  @Bindable var flow: SignInFlow
  @Environment(Session.self) var session
  @Environment(\.webAuthenticationSession) private var browser
  /// Chosen among the other ways to log in.
  @State private var way: Way?
  @FocusState var focus: String?

  static var firstServer: String { Launch.server ?? "https://app.ensydo.com" }

  var server: String { flow.form.server }
  var email: String { flow.form.email }
  private var password: String { flow.form.password }
  var code: String { flow.form.code }
  private var invitation: Invitation? { flow.form.invitation }
  var problem: String? { flow.problems[step] }

  /// What's being put away of a sign-in that was left isn't waited for by the pages.
  var busy: Bool { flow.working || (session.signingIn && !flow.leaving) }

  var body: some View {
    FormPage(title) {
      Group {
        switch step {
        case .logIn: logIn
        case .signUp: signUp
        case .server: otherServer
        case .invitation: invited
        case .mailed: mailed
        case .code(let backup): codes(backup)
        case .forgot: forgot
        case .sent(let asked): sent(asked)
        case .reset(let page): resetting(page)
        case .unlock(let reset): unlock(reset)
        case .link: LinkStep(end: ended)
        }
      }
      .disabled(busy)
      if let pulled = session.firstSync { FirstSyncNote(pulled: pulled) }
    }
    // Going back mustn't drop what the server is letting in, nor what's being sent.
    .navigationBarBackButtonHidden(busy)
  }

  private var title: String {
    switch step {
    case .logIn: String(localized: "Log in")
    case .signUp:
      invitation == nil
        ? String(localized: "Create your account") : String(localized: "You’re invited")
    case .server: String(localized: "Another server")
    case .invitation: String(localized: "Join with an invitation")
    case .mailed, .sent(asked: false): String(localized: "Check your email")
    case .code(let backup):
      backup ? String(localized: "Backup code") : String(localized: "Enter the code")
    case .forgot, .sent(asked: true): String(localized: "Reset your password")
    case .reset(let page): title(page)
    case .unlock: String(localized: "Enter your recovery key")
    case .link: String(localized: "Unlock with another device")
    }
  }

  func go(_ next: Step) { flow.go(next) }

  func back(to next: Step) { flow.back(to: next, session) }

  /// On the page that's open now, which may be another one than this.
  func say(_ problem: String) {
    if let top = flow.path.last { flow.problems[top] = problem }
  }

  // MARK: Email and password

  private var emailField: some View {
    FormField("Email", $flow.form.email, .email, id: "email", focus: $focus)
  }

  /// Which server, once it isn't Ensydo's own.
  @ViewBuilder private var serverLine: some View {
    if let url = Self.url(server), url != Self.url(Self.firstServer) {
      ServerLine(name: Self.name(url)) { toServer() }
    }
  }

  @ViewBuilder private var logIn: some View {
    serverLine
    emailField.submitLabel(.next).onSubmit { focus = "password" }
    VStack(alignment: .trailing, spacing: 0) {
      FormField("Password", $flow.form.password, .password, id: "password", focus: $focus)
        .submitLabel(.go).onSubmit(sendLogIn)
      TextAction("Forgot password?", quiet: true) { go(.forgot) }.padding(.bottom, -12)
    }
    FormError(words: problem)
    quiet
    VStack(spacing: 8) {
      FormButton("Log in", busy: busy, action: sendLogIn)
        .disabled(!filled)
        .accessibilityIdentifier("sign in now")
      WideButton("More ways to log in", quiet: true) {
        focus = nil
        flow.ways = true
      }
      .accessibilityIdentifier("more ways")
    }
    // What was chosen begins once the sheet is gone: iOS shows its own there.
    .sheet(isPresented: $flow.ways, onDismiss: takeWay) {
      WaysSheet(server: Self.url(server), other: Self.url(server) != Self.url(Self.firstServer)) {
        way = $0
      }
    }
    Aside("New here?", "Create an account", action: wantAccount)
      .padding(.top, 16)
      .accessibilityIdentifier("create account")
  }

  private func takeWay() {
    guard let chosen = way else { return }
    way = nil
    guard let url = Self.url(server) else { return toServer() }
    switch chosen {
    // @feature:account.login-passkey
    case .passkey: send { await session.signIn(passkeyAt: url) }
    case .browser: throughBrowser(url)
    case .server: toServer()
    }
  }

  @ViewBuilder private var signUp: some View {
    if let invitation {
      let host = Self.host(invitation.server)
      if let from = invitation.from {
        FormText("\(from) invited you to Ensydo on \(host).")
      } else {
        FormText("Your account will be on \(host).")
      }
      if let own = Self.url(Self.firstServer), own != invitation.server {
        FormText(
          "This invitation is for another server than \(Self.host(own)). Your account and tasks would be kept on \(host). Continue only if you expected this."
        )
      }
    } else {
      FormText("To use Ensydo on several devices and share lists.")
      serverLine
    }
    emailField.submitLabel(.next).onSubmit { focus = "password" }
    VStack(alignment: .leading, spacing: 6) {
      FormField("Password", $flow.form.password, .newPassword, id: "password", focus: $focus)
        .submitLabel(.go).onSubmit(sendSignUp)
      PasswordHint()
    }
    FormError(words: problem)
    FormButton("Create an account", busy: busy, action: sendSignUp)
      .disabled(!filled || password.count < 8)
      .accessibilityIdentifier("sign up now")
    VStack(spacing: 0) {
      Aside("Already have an account?", "Log in") {
        flow.form.leaveInvitation()
        go(.logIn)
      }
      .accessibilityIdentifier("have account")
      PrivacyLink(server: Self.url(server))
    }
    .frame(maxWidth: .infinity)
    .padding(.top, 16)
  }

  @ViewBuilder private var quiet: some View {
    if let note = flow.note {
      Text(verbatim: note).type(Typography.xs).foregroundStyle(Tone.mutedForeground)
        .fixedSize(horizontal: false, vertical: true)
    }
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
    focus = nil
    flow.run { () async -> Session.SignIn in
      switch await session.startBrowser(server: url) {
      case .failure(let error): return Session.SignIn.failed(error.code)
      case .success(let page):
        do {
          let back = try await browser.authenticate(
            using: page, callbackURLScheme: Session.browserScheme)
          let end = await session.finishBrowser(back)
          // Its other words are about a password.
          return end == .failed("expired") ? .failed("other_login") : end
        } catch {
          await session.cancelSignIn()
          let closed = (error as? ASWebAuthenticationSessionError)?.code == .canceledLogin
          return .failed(closed ? "cancelled" : "browser")
        }
      }
    } then: {
      ended($0)
    }
  }

  /// To sign-up, if this server takes new accounts; else it's said here.
  private func wantAccount() {
    guard let url = Self.url(server), !busy else { return }
    focus = nil
    flow.run {
      await ServerOffer.ask(url)
    } then: { offer in
      if offer?.inviteOnly == true {
        go(.invitation)
      } else if offer?.signUp == false {
        flow.note = String(localized: "This server doesn’t allow creating accounts.")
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

  // MARK: Another server

  private func toServer() {
    let own = Self.url(server) == Self.url(Self.firstServer)
    flow.address = own ? "" : server
    go(.server)
  }

  // @feature:account.login-other-server
  @ViewBuilder private var otherServer: some View {
    FormText("Only if you or someone you know runs Ensydo on their own server.")
    FormField(
      "Server address", $flow.address, .server, id: "server", focus: $focus,
      prompt: "tasks.example.com"
    )
    .submitLabel(.go).onSubmit(takeServer)
    FormError(words: problem)
    FormButton("Use this server", busy: busy, action: takeServer).disabled(flow.address.isEmpty)
      .accessibilityIdentifier("use server")
      .onAppear { focus = "server" }
    if Self.url(server) != Self.url(Self.firstServer) {
      TextAction("Back to Ensydo’s server") {
        flow.form.server = Self.firstServer
        leaveServer()
      }
      .frame(maxWidth: .infinity)
    }
  }

  /// Taken once Ensydo answers there: a password isn't typed for a server that isn't one.
  private func takeServer() {
    guard !flow.address.isEmpty, !busy else { return }
    focus = nil
    guard let url = Self.url(flow.address) else { return say(words("no_ensydo")) }
    guard Http.allowed(url) else { return say(words("plain_http")) }
    flow.run {
      await ServerOffer.ask(url)
    } then: { offer in
      guard offer != nil else { return say(words("no_ensydo")) }
      flow.form.server = url.absoluteString
      leaveServer()
    }
  }

  /// To the page it was opened from.
  private func leaveServer() {
    // What was typed for one server isn't sent to another.
    flow.form.password = ""
    flow.back(to: flow.path.dropLast().last ?? .logIn, session)
  }

  /// As it's shown: with the way there when that isn't encrypted.
  static func name(_ server: URL) -> String {
    server.scheme == "http" ? "http://\(host(server))" : host(server)
  }

  // MARK: An invitation

  // @feature:account.sign-up-invite-only
  @ViewBuilder private var invited: some View {
    FormText(
      "New accounts need an invitation here. Copy the link from the invitation you got, and paste it."
    )
    FormField("Invitation link", $flow.link, .link, id: "invitation", focus: $focus)
      .submitLabel(.go).onSubmit(sendInvitation)
    FormError(words: problem)
    FormButton("Continue", busy: busy, action: sendInvitation).disabled(flow.link.isEmpty)
      .onAppear { focus = "invitation" }
  }

  private func sendInvitation() {
    guard !flow.link.isEmpty, !busy else { return }
    focus = nil
    let link = flow.link
    flow.run {
      await session.invitation(link)
    } then: {
      switch $0 {
      case .success(let found):
        flow.form.take(found)
        flow.link = ""
        go(.signUp)
      case .failure(let error): say(words(error.code))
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
    CodeBoxes("Code from the email", $flow.form.code, focus: $focus, full: sendMailed)
      .onAppear { focus = "code" }
    FormError(words: problem)
    quiet
    FormButton("Continue", busy: busy, action: sendMailed).disabled(code.count < 6)
    VStack(spacing: 0) {
      TextAction("Send a new code") {
        flow.form.code = ""
        sendSignUp()
      }
      TextAction("Another address", quiet: true) { back(to: .signUp) }
    }
    .frame(maxWidth: .infinity)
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
    if backup {
      FormField("Backup code", $flow.backup, .code, id: "code", focus: $focus)
        .submitLabel(.go).onSubmit { sendCode(flow.backup) }
    } else {
      CodeBoxes("Code", $flow.form.code, focus: $focus) { sendCode(code) }
    }
    FormError(words: problem)
    FormButton("Log in", busy: busy) { sendCode(backup ? flow.backup : code) }
      .disabled(backup ? flow.backup.isEmpty : code.count < 6)
      .onAppear { focus = "code" }
    if !backup {
      TextAction("Lost your phone? Use a backup code") {
        flow.form.code = ""
        go(.code(backup: true))
      }
      .frame(maxWidth: .infinity)
    }
  }

  private func sendCode(_ code: String) {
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
    serverLine
    emailField.submitLabel(.send).onSubmit(sendForgot)
    FormError(words: problem)
    FormButton("Send link", busy: busy, action: sendForgot)
      .disabled(!email.contains("@") || Self.url(server) == nil)
    TextAction("I already have the link") { go(.sent(asked: true)) }.frame(maxWidth: .infinity)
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
    TextAction(asked ? "Send a new link" : "Send it again") {
      if asked { back(to: .forgot) } else { sendForgot() }
    }
    .frame(maxWidth: .infinity)
  }

  private func sendForgot() {
    guard email.contains("@"), let url = Self.url(server), !busy else { return }
    focus = nil
    let email = email
    flow.run { () async -> String? in
      if await ServerOffer.ask(url)?.reset == false { return "no_reset" }
      return await session.forgotPassword(server: url, email: email)
    } then: { end in
      if let end { say(words(end)) } else { go(.sent(asked: false)) }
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
    FormField("Recovery key", $flow.key, .key, id: "recovery key", focus: $focus)
    FormError(words: problem)
    VStack(spacing: 8) {
      FormButton("Unlock", busy: busy, action: sendKey).disabled(flow.key.isEmpty)
      WideButton("Unlock with another device", quiet: true) { go(.link(reset: reset)) }
    }
    FormText(
      "No recovery key and no other device? Then nobody can open your tasks again. You can reset your password and start over with an empty account."
    )
    TextAction("Reset your password") { back(to: .forgot) }.frame(maxWidth: .infinity)
  }

  private func sendKey() {
    guard !flow.key.isEmpty else { return }
    send { await session.unlock(recoveryKey: flow.key) }
  }

  // MARK: What came of it

  private func send(_ call: @escaping @MainActor () async -> Session.SignIn) {
    guard !busy else { return }
    focus = nil
    flow.run(call) { ended($0) }
  }

  private func ended(_ end: Session.SignIn) {
    switch end {
    // The app opens in its place.
    case .signedIn: break
    case .twoStep: go(.code(backup: false))
    case .mailedCode:
      if step == .mailed {
        flow.note = String(localized: "A new code is on its way.")
      } else {
        flow.form.code = ""
        go(.mailed)
      }
    case .needsRecoveryKey(let reset): go(.unlock(reset: reset))
    // The user closed iOS's passkey sheet or the browser.
    case .failed("cancelled"): break
    case .failed(let why):
      let said = words(why)
      switch step {
      case .code where why != "wrong_code" && why != "unreachable":
        // The password has to be typed anew: the server forgot this sign-in.
        back(to: .logIn)
      case .code(backup: false) where why == "wrong_code", .mailed where why == "wrong_code":
        flow.form.code = ""
        // VoiceOver says what was wrong first.
        if !UIAccessibility.isVoiceOverRunning { focus = CodeBoxes.id }
      case .link(let reset): go(.unlock(reset: reset))
      case .signUp where why == "email_taken":
        // The next sign-up may be on another server.
        flow.form.leaveInvitation()
        go(.logIn)
      case .signUp where why == "invite_only", .signUp where why == "invalid_invite",
        .mailed where why == "invalid_invite":
        flow.form.leaveInvitation()
        go(.invitation)
      default: break
      }
      // After the step changed, which clears it.
      say(said)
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
      case .code(backup: true), .reset where flow.reset?.backup == true:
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
    case "code_required" where flow.reset != nil:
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
    case "no_ensydo":
      String(localized: "No Ensydo found at this address. Check it and try again.")
    case "no_reset": String(localized: "Ask your server’s admin to reset it.")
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
    case "passkey_cant_unlock" where flow.reset != nil:
      String(localized: "That passkey can’t unlock. Use your recovery key.")
    case "unknown_passkey", "wrong_passkey", "passkey_cant_unlock", "none", "failed":
      passkeyWords(why) ?? why
    default:
      flow.reset == nil
        ? String(localized: "Couldn’t log you in. Try again. (\(why))")
        : String(localized: "That didn’t work. Try again. (\(why))")
    }
  }
}

/// A code another device of the account scans, which then hands this one the key.
// @feature:account.unlock-other-device
private struct LinkStep: View {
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
      let said = await session.checkLink()
      // Gone back meanwhile.
      guard !Task.isCancelled else { return }
      switch said {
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
