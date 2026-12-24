import EnsydoKit
import SwiftUI

/// Signs in with an email and a password, on Ensydo's server or the user's own.
struct SignInView: View {
  @Environment(Session.self) private var session
  @Environment(\.dismiss) private var dismiss
  @State private var server = Launch.server ?? "https://app.ensydo.com"
  @State private var email = ""
  @State private var password = ""
  @State private var code = ""
  /// The password was right; the authenticator app's code is next.
  @State private var asksCode = false
  @State private var problem: String?
  @FocusState private var focus: Field?

  private enum Field: Hashable { case email, password, code }

  private var ready: Bool {
    asksCode ? !code.isEmpty : email.contains("@") && !password.isEmpty && Self.url(server) != nil
  }

  var body: some View {
    NavigationStack {
      Form {
        if asksCode {
          Section {
            TextField("Code", text: $code)
              .textContentType(.oneTimeCode)
              .keyboardType(.numbersAndPunctuation)
              .textInputAutocapitalization(.never)
              .focused($focus, equals: .code)
              .onSubmit(go)
          } footer: {
            Text("The code from your authenticator app, or a backup code.")
          }
        } else {
          Section {
            TextField("Email", text: $email)
              .textContentType(.username)
              .keyboardType(.emailAddress)
              .textInputAutocapitalization(.never)
              .autocorrectionDisabled()
              .focused($focus, equals: .email)
              .submitLabel(.next)
              .onSubmit { focus = .password }
              .accessibilityIdentifier("email")
            SecureField("Password", text: $password)
              .textContentType(.password)
              .focused($focus, equals: .password)
              .submitLabel(.go)
              .onSubmit(go)
              .accessibilityIdentifier("password")
          } footer: {
            Text("Your password also decrypts your tasks. It never leaves this phone.")
          }
          Section("Server") {
            TextField("Server", text: $server)
              .keyboardType(.URL)
              .textInputAutocapitalization(.never)
              .autocorrectionDisabled()
          }
        }
        if let problem {
          Text(problem).foregroundStyle(Tone.destructive).accessibilityIdentifier("problem")
        }
      }
      .scrollContentBackground(.hidden)
      .background(Tone.background)
      .disabled(session.signingIn)
      .navigationTitle("Log in")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button("Cancel") {
            Task { await session.cancelSignIn() }
            dismiss()
          }
          .disabled(session.signingIn)
        }
        ToolbarItem(placement: .confirmationAction) {
          if session.signingIn {
            ProgressView()
          } else {
            Button("Log in", action: go).disabled(!ready).accessibilityIdentifier("sign in now")
          }
        }
      }
    }
    .interactiveDismissDisabled(session.signingIn || asksCode)
    .onAppear { focus = .email }
  }

  private func go() {
    guard ready, !session.signingIn, let url = Self.url(server) else { return }
    problem = nil
    Task {
      let end =
        asksCode
        ? await session.signIn(code: code)
        : await session.signIn(server: url, email: email, password: password)
      switch end {
      // The app opens underneath.
      case .signedIn: dismiss()
      case .twoStep:
        asksCode = true
        focus = .code
      case .mailedCode, .needsRecoveryKey: problem = Self.words("needs_recovery_key")
      case .failed(let code):
        problem = Self.words(code)
        // Anything but a mistyped code starts over.
        if asksCode, code != "wrong_code", code != "unreachable" { asksCode = false }
        self.code = ""
      }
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

  private static func words(_ code: String) -> String {
    switch code {
    case "invalid_credentials": String(localized: "The email or the password is wrong.")
    case "wrong_code": String(localized: "That code doesn’t match. Try the next one.")
    case "unreachable": String(localized: "Can’t reach the server.")
    case "too_many_attempts": String(localized: "Too many attempts. Wait 15 minutes, then try again.")
    default: String(localized: "That didn’t work. (\(code))")
    }
  }
}
