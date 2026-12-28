import EnsydoKit
import SwiftUI

/// Lists others want to share, on top of the Inbox: one as it is, several behind one line.
struct InvitationCard: View {
  @Environment(Session.self) private var session
  @State private var all = Launch.invitations
  /// The invitation accepted, while the profile has no name to give.
  @State private var naming: Invitations.Invitation?
  @State private var name = ""
  /// The request looked at, by its id: the sheet draws it as it is now.
  @State private var asked: Asked?
  let joined: (Answering.Joined) -> Void

  struct Asked: Identifiable { let id: String }

  var body: some View {
    let page = session.invitations.shown.model
    let invitations = page?.invitations ?? []
    VStack(spacing: 0) {
      if invitations.count == 1, let one = invitations.first {
        row(one).padding(16)
          .background { raised }
          .padding(.horizontal, 12).padding(.top, 8)
      } else if invitations.count > 1 {
        Button { all = true } label: {
          HStack(spacing: 12) {
            Glyph(.mail, 18).foregroundStyle(Tone.mutedForeground)
            Text("\(invitations.count) invitations to shared lists")
              .type(Typography.row).foregroundStyle(Tone.foreground)
            Spacer(minLength: 8)
            Text("Show").type(Typography.rowMedium).foregroundStyle(Tone.primaryText)
          }
          .padding(.horizontal, 16).frame(minHeight: 52)
          .background { raised }
          .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .padding(.horizontal, 12).padding(.top, 8)
      }
      ForEach(page?.requests ?? []) { request($0) }
    }
    .frame(maxWidth: .infinity)
    .animation(.snappy, value: page)
    .pageRow()
    .sheet(isPresented: $all) {
      VStack(alignment: .leading, spacing: 24) { ForEach(invitations) { row($0) } }
        .padding(.horizontal, 20).padding(.vertical, 28)
        .fitted()
        .modifier(asksName(when: true))
        .says()
        // The last one is answered.
        .onChange(of: invitations.isEmpty) { if invitations.isEmpty { all = false } }
    }
    .modifier(asksName(when: !all))
    .background {
      Color.clear.sheet(item: $asked, onDismiss: session.answering.dismiss) {
        RequestSheet(id: $0.id).says()
      }
    }
  }

  // @feature:share.admin-invite
  @ViewBuilder private func request(_ one: Invitations.Request) -> some View {
    let who = one.said
    HStack(spacing: 12) {
      Face(avatar: one.avatar, size: 36)
      VStack(alignment: .leading, spacing: 2) {
        Text(one.accepted ? "Joining \(who)’s list…" : "\(who) wants to share a list with you")
          .type(Typography.rowMedium).foregroundStyle(Tone.foreground)
        if one.accepted {
          Text("It arrives once one of \(who)’s devices is online.")
            .type(Typography.xs).foregroundStyle(Tone.mutedForeground)
        }
      }
      .accessibilityElement(children: .combine)
      Spacer(minLength: 8)
      if !one.accepted {
        Button { asked = .init(id: one.id) } label: {
          Text("Show").type(Typography.rowMedium).foregroundStyle(Tone.primaryText)
            .frame(minWidth: 44, minHeight: 44).contentShape(.rect)
        }
        .buttonStyle(.plain)
      }
    }
    .padding(16)
    .background { raised }
    .padding(.horizontal, 12).padding(.top, 8)
  }

  private var raised: some View {
    RoundedRectangle(cornerRadius: Corner.card, style: .continuous).fill(Tone.card)
      .shadow(color: .black.opacity(0.06), radius: 3, y: 1)
  }

  /// Over the sheet with several, or over the page: whichever is in front.
  private func asksName(when here: Bool) -> AsksName {
    AsksName(
      one: .init(get: { here ? naming : nil }, set: { if here { naming = $0 } }), name: $name, who: who,
      accept: { accept($0, name) })
  }

  private func who(_ one: Invitations.Invitation) -> String {
    one.name.isEmpty ? one.email ?? String(localized: "Someone") : one.name
  }

  private func title(_ one: Invitations.Invitation) -> String {
    guard let list = one.list else {
      return String(localized: "This invitation can’t be opened (sent with another key).")
    }
    return switch one.kind {
    case .list: String(localized: "\(who(one)) shared “\(list)” with you")
    case .routine: String(localized: "\(who(one)) shared the routine “\(list)”")
    case .watch: String(localized: "\(who(one)) invites you to watch “\(list)”")
    }
  }

  private func row(_ one: Invitations.Invitation) -> some View {
    let answering = session.answering
    return VStack(alignment: .leading, spacing: 12) {
      HStack(alignment: .top, spacing: 12) {
        Face(avatar: one.avatar, size: 36)
        VStack(alignment: .leading, spacing: 2) {
          Text(title(one)).type(Typography.rowMedium).foregroundStyle(Tone.foreground)
          if let email = one.shownEmail {
            Text(email).type(Typography.xs).foregroundStyle(Tone.mutedForeground)
          }
          if one.keyChanged {
            Problem("Their key changed since last time: only accept if you’re sure it’s them.")
          }
        }
        .accessibilityElement(children: .combine)
      }
      if answering.failed == one.id { Problem("That didn’t work. Check your connection and try again.") }
      HStack(spacing: 8) {
        Spacer(minLength: 0)
        Button { Task { await answering.decline(one) } } label: {
          Text("Decline").type(Typography.rowMedium).foregroundStyle(Tone.mutedForeground)
            .padding(.horizontal, 14).frame(minHeight: 44).contentShape(.rect)
        }
        if one.canAccept {
          Button {
            if let page = session.invitations.shown.model, page.askName {
              name = page.nameGuess
              naming = one
            } else {
              accept(one, nil)
            }
          } label: {
            Text("Accept").type(Typography.rowMedium).foregroundStyle(Tone.primaryForeground)
              .padding(.horizontal, 18).frame(minHeight: 36)
              .background(Tone.primary, in: .rect(cornerRadius: Corner.control, style: .continuous))
              .frame(minHeight: 44).contentShape(.rect)
          }
        }
      }
      .buttonStyle(.plain)
      .opacity(answering.under == nil ? 1 : 0.5)
      .disabled(answering.under != nil)
    }
  }

  private func accept(_ one: Invitations.Invitation, _ name: String?) {
    Task {
      guard let at = await session.answering.accept(one, name: name) else { return }
      all = false
      joined(at)
    }
  }
}

/// Accepting asks for a name first when the profile has none to give.
private struct AsksName: ViewModifier {
  @Binding var one: Invitations.Invitation?
  @Binding var name: String
  let who: (Invitations.Invitation) -> String
  let accept: (Invitations.Invitation) -> Void

  func body(content: Content) -> some View {
    content.alert(
      "Your name", isPresented: .init(get: { one != nil }, set: { if !$0 { one = nil } }),
      presenting: one
    ) { one in
      TextField("Your name", text: $name).textContentType(.name)
      Button("Accept") { accept(one) }
      Button("Cancel", role: .cancel) {}
    } message: { one in
      Text("Add your name so \(who(one)) knows it’s you")
        + Text(verbatim: "\n")
        + Text("End-to-end encrypted: only people you share lists with see it.")
    }
  }
}

extension Invitations.Request {
  var said: String { name.isEmpty ? email ?? String(localized: "Someone") : name }
}

/// Who wants to share, and the code that says it's them. Closed without an answer, it waits on the
/// Inbox.
private struct RequestSheet: View {
  let id: String
  @Environment(Session.self) private var session
  @Environment(\.dismiss) private var dismiss

  /// Nil once it's answered, here or elsewhere.
  private var one: Invitations.Request? {
    session.invitations.shown.model?.requests.first { $0.id == id && !$0.accepted }
  }

  var body: some View {
    let answering = session.answering
    VStack(alignment: .leading, spacing: 20) {
      if let one {
        HStack(spacing: 12) {
          Face(avatar: one.avatar, size: 48)
          VStack(alignment: .leading, spacing: 2) {
            Text("\(one.said) wants to share a list with you")
              .type(Typography.sheetTitle).foregroundStyle(Tone.foreground)
              .accessibilityAddTraits(.isHeader)
            if let email = one.email, email != one.name {
              Text(email).type(Typography.xs).foregroundStyle(Tone.mutedForeground)
            }
          }
        }
        if one.keyChanged {
          Problem("Their key changed since last time: only accept if you’re sure it’s them.")
        }
        if !one.fingerprint.isEmpty {
          VStack(alignment: .leading, spacing: 8) {
            Text("Security code").type(Typography.label).foregroundStyle(Tone.mutedForeground)
            SecurityCode(fingerprint: one.fingerprint)
            Text("Same code on their phone (Settings › Profile)? Then it’s really them.")
              .type(Typography.xs).foregroundStyle(Tone.mutedForeground)
          }
        }
        if answering.changed == one.id {
          Problem("Who asks or their key changed since this was shown: check it again before you accept.")
        }
        if answering.failed == one.id {
          Problem("That didn’t work. Check your connection and try again.")
        }
        VStack(spacing: 8) {
          // Not before the code is on screen: it would trust a key nobody saw.
          WideButton("Accept", destructive: one.keyChanged) { Task { await answering.accept(one) } }
            .disabled(one.fingerprint.isEmpty)
          WideButton("Decline", quiet: true) { Task { await answering.decline(one) } }
        }
        .disabled(answering.under != nil)
      }
    }
    .padding(.horizontal, 20).padding(.vertical, 28)
    .fitted()
    .onChange(of: one == nil) { if one == nil { dismiss() } }
  }
}
