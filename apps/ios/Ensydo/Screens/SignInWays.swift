import EnsydoKit
import SwiftUI

extension SignInView {
  /// Another way in than the password.
  enum Way { case passkey, browser, server }
}

/// The other ways to log in, each on a card of its own. Another server is among them: only those who
/// run one, or were given its address, look for it.
struct WaysSheet: View {
  let server: URL?
  /// Another one is chosen already.
  let other: Bool
  let choose: (SignInView.Way) -> Void
  @Environment(Session.self) private var session
  @Environment(\.dismiss) private var dismiss

  var body: some View {
    SheetForm("More ways to log in", close: { dismiss() }) {
      VStack(spacing: 8) {
        // @feature:account.login-passkey
        if session.usesPasskeys(server) {
          way(
            .passkey, .key, "Passkey", "Your face, fingerprint or passcode instead of a password.",
            id: "sign in with a passkey")
        }
        // @feature:account.app-handoff
        if let server, Session.signsInWithBrowser(server) {
          way(
            .browser, .website, "Use the browser",
            "Logged in on this iPhone’s browser? One tap there.", id: "sign in with the browser")
        }
        // @feature:account.login-other-server
        way(
          .server, .server, "Another server",
          other
            ? LocalizedStringKey(stringLiteral: server.map(SignInView.name) ?? "")
            : "Only if you run your own or were given an address.",
          id: "another server")
      }
      PrivacyLink(server: server).frame(maxWidth: .infinity)
    }
  }

  private func way(
    _ way: SignInView.Way, _ icon: Icon, _ name: LocalizedStringKey, _ about: LocalizedStringKey,
    id: String
  ) -> some View {
    Button {
      choose(way)
      dismiss()
    } label: {
      HStack(spacing: 14) {
        Glyph(icon, 20).foregroundStyle(Tone.foreground).frame(width: 24)
        VStack(alignment: .leading, spacing: 2) {
          Text(name).type(Typography.rowMedium).foregroundStyle(Tone.foreground)
          Text(about).type(Typography.xs).foregroundStyle(Tone.mutedForeground)
        }
        .multilineTextAlignment(.leading)
        .fixedSize(horizontal: false, vertical: true)
        Spacer(minLength: 0)
      }
      .padding(16)
      .frame(maxWidth: .infinity, alignment: .leading)
      .background(Tone.cardsCard, in: .rect(cornerRadius: Corner.card, style: .continuous))
      .contentShape(.rect)
    }
    .buttonStyle(.plain)
    .accessibilityIdentifier(id)
  }
}

/// Which server this is, when it isn't Ensydo's own.
struct ServerLine: View {
  let name: String
  let change: () -> Void

  var body: some View {
    HStack(spacing: 10) {
      Glyph(.server, 16).foregroundStyle(Tone.mutedForeground)
      Text(verbatim: name).type(Typography.body).foregroundStyle(Tone.foreground)
        .fixedSize(horizontal: false, vertical: true)
        .accessibilityIdentifier("chosen server")
      Spacer(minLength: 0)
      TextAction("Change", action: change).accessibilityIdentifier("change server")
    }
    .padding(.leading, 12)
    .padding(.trailing, 14)
    .padding(.vertical, 2)
    .background(Tone.cardsCard, in: .rect(cornerRadius: Corner.control, style: .continuous))
  }
}
