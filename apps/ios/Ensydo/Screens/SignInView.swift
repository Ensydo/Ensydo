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
            session.cancelSignIn()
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

/// Where the tasks are kept, and signing out.
struct AccountView: View {
  @Environment(Session.self) private var session
  @Environment(\.dismiss) private var dismiss
  @State private var unsynced: Int?
  @State private var leaving = false

  var body: some View {
    NavigationStack {
      Form {
        if let server = session.server {
          Section {
            LabeledContent("Server", value: server.host() ?? server.absoluteString)
            LabeledContent("Sync", value: status)
            Button("Sync now") { Task { await session.sync() } }
          }
          Section {
            Button("Log out", role: .destructive) { signOut(force: false) }.disabled(leaving)
          } footer: {
            Text("Takes your tasks off this phone. They stay in your account.")
          }
        } else {
          Section {
            Label("On this phone only", systemImage: "iphone")
          } footer: {
            Text("Without an account your tasks are encrypted on this phone and nowhere else.")
          }
        }
      }
      .scrollContentBackground(.hidden)
      .background(Tone.background)
      .navigationTitle("Account")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar { Button("Done") { dismiss() } }
      .confirmationDialog(
        "\(unsynced ?? 0) changes haven’t been synced yet",
        isPresented: .init(get: { unsynced != nil }, set: { if !$0 { unsynced = nil } }),
        titleVisibility: .visible
      ) {
        Button("Log out and lose them", role: .destructive) { signOut(force: true) }
      }
    }
    .presentationDetents([.medium, .large])
  }

  private var status: String {
    if session.sessionEnded {
      return String(localized: "Your login ended. Log out and in again to sync.")
    }
    return switch session.syncStatus {
    case "syncing": String(localized: "Syncing…")
    case "offline": String(localized: "Offline")
    case "error": String(localized: "Didn’t work, trying again")
    default: String(localized: "Synced")
    }
  }

  private func signOut(force: Bool) {
    leaving = true
    Task {
      switch await session.signOut(force: force) {
      case .signedOut: dismiss()
      case .unsynced(let count): unsynced = count
      case .failed(let why): session.problem = why
      }
      leaving = false
    }
  }
}
