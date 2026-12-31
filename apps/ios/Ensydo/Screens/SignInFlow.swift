import EnsydoKit
import SwiftUI

/// The pages of a sign-in over the start screen, and what's typed on the way: all of it goes when
/// the user is back on the start screen.
@MainActor
@Observable
final class SignInFlow {
  typealias Step = SignInView.Step

  /// The pages open now, the start screen under them.
  private(set) var path: [Step] = []
  var form = SignInForm(server: SignInView.firstServer, email: "")
  var key = ""
  /// One of the backup codes. Apart from the app's code, whose page is still there below.
  var backup = ""
  var link = ""
  /// The clipboard as it was when the link was pasted from it.
  var pasted: Int?
  /// The mailed link that's being followed, and the password to set with it.
  var reset: SignInView.Reset?
  var newOne = ""
  /// The address of another server, until it's taken.
  var address = ""
  /// What went wrong, for the page it's said on: one sliding away keeps its own.
  var problems: [Step: String] = [:]
  /// Said quietly: why there's no sign-up here, that a new code is on its way.
  var note: String?
  /// The other ways to log in are shown.
  var ways = false
  /// A server is asked for something.
  var working = false
  /// Another one each time the user goes back: an answer to what was left isn't taken any more.
  private(set) var round = 0
  /// A sign-in the user left is still being put away.
  private(set) var leaving = false
  @ObservationIgnored private var away: Task<Void, Never>?

  /// `step`: straight to that page, as the simulator's scripts ask for it.
  init(_ step: String? = nil) {
    guard let step else { return }
    path = Self.path(to: step)
    // As after a right code: that page isn't there to go back to.
    if step == "unlock" { go(.unlock(reset: false)) }
    ways = step == "ways"
    if step == "otherserver" { form.server = "https://tasks.example.com" }
    if ["mailed", "sent"].contains(step) { form.email = "ana@example.com" }
    reset = Launch.sampleReset
  }

  private static func path(to step: String) -> [Step] {
    switch step {
    case "signup": [.logIn, .signUp]
    case "mailed": [.logIn, .signUp, .mailed]
    case "invitation": [.logIn, .invitation]
    case "code": [.logIn, .code(backup: false)]
    case "backupcode": [.logIn, .code(backup: false), .code(backup: true)]
    case "server": [.logIn, .server]
    case "forgot": [.logIn, .forgot]
    case "sent": [.logIn, .forgot, .sent(asked: false)]
    case "resetkey": [.logIn, .forgot, .reset(.key)]
    case "startover": [.logIn, .forgot, .reset(.key), .reset(.startOver)]
    case "resetpassword": [.logIn, .forgot, .reset(.key), .reset(.password)]
    case "unlock": [.logIn, .code(backup: false)]
    default: [.logIn]
    }
  }

  /// A new one. `again`: the account that was open here until its login ended.
  func begin(signUp: Bool = false, again: Session.Waiting? = nil) {
    clear()
    form = SignInForm(
      server: again?.server.absoluteString ?? SignInView.firstServer, email: again?.email ?? "")
    path = [signUp ? .signUp : .logIn]
  }

  /// To a page: back to it when it's open already.
  func go(_ next: Step) {
    note = nil
    problems[next] = nil
    if let at = path.firstIndex(of: next) {
      path = Array(path[...at])
    } else {
      // A code that was taken doesn't work again: from the recovery key it's back to the login.
      let taken = if case .unlock = next { true } else { false }
      path = path.filter { !$0.passes && !(taken && $0.asksCode) } + [next]
    }
  }

  /// Back to a page, out of what was begun after it.
  func back(to next: Step, _ session: Session) {
    if let at = path.firstIndex(of: next) {
      leave(to: Array(path[...at]), session)
    } else {
      leave(to: path.filter { !$0.held } + [next], session)
    }
  }

  /// The way back in the bar, or a swipe from the edge.
  func shown(_ now: [Step], _ session: Session) {
    if now.count < path.count { leave(to: now, session) } else { path = now }
  }

  private func leave(to now: [Step], _ session: Session) {
    round += 1
    path = now
    note = nil
    for step in now { problems[step] = nil }
    form.code = ""
    backup = ""
    link = ""
    pasted = nil
    newOne = ""
    if !now.contains(where: \.resets) { reset = nil }
    if !now.contains(where: \.held) { key = "" }
    if !now.contains(.signUp) { form.leaveInvitation() }
    if now.isEmpty { clear() }
    if !now.contains(where: \.held) { putAway(session) }
  }

  private func clear() {
    form = SignInForm(server: SignInView.firstServer, email: "")
    (key, backup, link, newOne, address) = ("", "", "", "", "")
    (pasted, reset, note) = (nil, nil, nil)
    ways = false
    problems = [:]
  }

  /// The server's session of a sign-in that was begun goes with it.
  private func putAway(_ session: Session) {
    let before = away
    let mine = round
    leaving = true
    away = Task {
      await before?.value
      // It can't be dropped while it's still asked for.
      while session.signingIn { try? await Task.sleep(for: .milliseconds(50)) }
      // One that got in all the same is no longer a sign-in.
      if session.phase == .welcome { await session.cancelSignIn() }
      if round == mine { leaving = false }
    }
  }

  /// Asks a server for something, once what was left before is gone. `then` isn't called when the
  /// user went back meanwhile.
  func run<Answer>(
    _ call: @escaping @MainActor () async -> Answer, then: @escaping @MainActor (Answer) -> Void
  ) {
    guard !working else { return }
    working = true
    note = nil
    if let top = path.last { problems[top] = nil }
    let mine = round
    Task {
      await away?.value
      let answer = await call()
      working = false
      if round == mine { then(answer) }
    }
  }
}

extension SignInView.Step {
  /// Only on the way to the next page: not there to go back to.
  fileprivate var passes: Bool { self == .reset(.ask) || self == .reset(.checking) }

  fileprivate var asksCode: Bool { if case .code = self { true } else { false } }

  fileprivate var resets: Bool { if case .reset = self { true } else { false } }

  /// Something of the sign-in or the reset is held for this page.
  fileprivate var held: Bool {
    switch self {
    case .mailed, .code, .unlock, .link, .reset: true
    case .logIn, .signUp, .invitation, .server, .forgot, .sent: false
    }
  }
}
