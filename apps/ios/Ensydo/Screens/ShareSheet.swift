import EnsydoKit
import SwiftUI

/// Who has a list: inviting people, their roles, and the link that shows it to anyone.
struct ShareSheet: View {
  @Environment(Session.self) private var session
  @Environment(\.dismiss) private var dismiss
  private let list: String
  private let name: String
  /// The user left it: its page has nothing left to show.
  private let left: () -> Void
  @State private var members: ScreenModel<Members>
  @State private var link: ScreenModel<EnsydoKit.ShareLink>
  @State private var inviting: Inviting
  @State private var typed = ""
  @State private var working = false
  @State private var failed = false
  /// Someone just taken out is still in lists inside this one.
  @State private var stillIn: String?
  @State private var asked: Ask?
  @State private var asking = false

  /// What asks before it's done.
  private enum Ask: Hashable {
    case remove(Members.Person), owner(Members.Person), leave(String?)
  }

  init(list: String, name: String, session: Session, left: @escaping () -> Void) {
    self.list = list
    self.name = name.isEmpty ? String(localized: "Untitled") : name
    self.left = left
    _members = State(initialValue: ScreenModel(.page(.members(list)), session.hub))
    _link = State(initialValue: ScreenModel(.page(.shareLink(list)), session.hub))
    _inviting = State(
      initialValue: Inviting(
        list, session.sharing, language: Formats.shared.locale.language.languageCode?.identifier ?? "en"))
  }

  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: 0) {
          Text("People you add can see and edit its tasks.")
            .type(Typography.body).foregroundStyle(Tone.mutedForeground)
            .multilineTextAlignment(.center)
            .frame(maxWidth: .infinity)
            .padding(.bottom, 20)
          if let shown = members.shown.model {
            if shown.canInvite { InviteField(inviting: inviting, typed: $typed, members: shown) }
            people(shown)
          }
          if let shown = link.shown.model, shown.owner || shown.link.on {
            LinkPart(name: name, share: shown, members: members.shown.model).padding(.top, 32)
          }
        }
        .padding(.horizontal, 20)
        .padding(.bottom, 32)
      }
      .scrollDismissesKeyboard(.interactively)
      .background(Tone.card)
      .navigationTitle("Share “\(name)”")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
      }
      .navigationDestination(for: Members.Person.self) { PersonDetails(person: $0) }
    }
    .presentationDetents([.large])
    .presentationBackground(Tone.card)
    .animation(.snappy, value: members.shown.model)
    .animation(.snappy, value: link.shown.model)
    .task { await members.run() }
    .task { await link.run() }
    .task { await inviting.load() }
    .alert(title, isPresented: $asking, presenting: asked) { ask in
      switch ask {
      case .remove(let who):
        Button("Remove", role: .destructive) { run { await remove(who) } }
      case .owner(let who):
        Button("Make owner") { run { await session.sharing.makeOwner(list, who.id) } }
      case .leave:
        Button("Leave list", role: .destructive) {
          run {
            guard await session.sharing.leave(list) else { return false }
            dismiss()
            left()
            return true
          }
        }
      }
      Button("Cancel", role: .cancel) {}
    } message: { ask in
      switch ask {
      case .remove: Text("They lose its tasks. You can invite them again.")
      case .owner:
        Text(
          "They can remove people and delete “\(name)”. You stay in it and can still edit, but you can no longer remove anyone or delete the list."
        )
      case .leave(let owner?):
        Text("Its tasks disappear from your devices. \(owner) can invite you again.")
      case .leave: Text("Its tasks disappear from your devices. Its owner can invite you again.")
      }
    }
  }

  private var title: String {
    switch asked {
    case .remove(let who): String(localized: "Remove \(who.said) from “\(name)”?")
    case .owner(let who): String(localized: "Make \(who.said) the owner?")
    default: String(localized: "Leave “\(name)”?")
    }
  }

  private func ask(_ what: Ask) {
    asked = what
    asking = true
  }

  private func run(_ work: @escaping () async -> Bool) {
    guard !working else { return }
    (working, failed, stillIn) = (true, false, nil)
    Task {
      failed = !(await work())
      working = false
    }
  }

  private func remove(_ who: Members.Person) async -> Bool {
    guard let lists = await session.sharing.remove(list, who.id) else { return false }
    if !lists.isEmpty {
      let all = lists.map { String(localized: "“\($0.name)” (owner: \($0.owner))") }
        .formatted(.list(type: .and).locale(Formats.shared.locale))
      let words = String(
        localized: "\(who.said) is still in \(all). Only a list’s owner can remove people from it.")
      stillIn = words
      AccessibilityNotification.Announcement(words).post()
    }
    return true
  }

  @ViewBuilder private func people(_ shown: Members) -> some View {
    VStack(alignment: .leading, spacing: 4) {
      if shown.fetch == .failed {
        Problem("Couldn’t load who’s in it. Check your connection.")
      }
      if failed { Problem("That didn’t work. Check your connection and try again.") }
      if let stillIn { Problem(verbatim: stillIn) }
      ForEach(shown.people) { person($0) }
      ForEach(shown.pending) { pending($0) }
      if shown.fetch == .ready || shown.fetch == .refreshing, shown.people.count <= 1, shown.pending.isEmpty {
        Text("Only you so far.").type(Typography.body).foregroundStyle(Tone.mutedForeground)
          .padding(.top, 4)
      }
      if shown.canLeave {
        Button("Leave list…") { ask(.leave(shown.ownerName)) }
          .type(Typography.row).foregroundStyle(Tone.destructive)
          .buttonStyle(.plain)
          .frame(minHeight: 44)
      }
    }
    .disabled(working)
    .padding(.top, 8)
  }

  private func person(_ who: Members.Person) -> some View {
    HStack(spacing: 12) {
      NavigationLink(value: who) {
        HStack(spacing: 12) {
          Face(avatar: who.avatar, size: 36)
          VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 6) {
              Text(who.said).type(Typography.rowMedium).foregroundStyle(Tone.foreground).lineLimit(1)
              if who.me {
                Text("(you)").type(Typography.xs).foregroundStyle(Tone.mutedForeground)
              }
              if who.agent {
                Text("Agent").type(Typography.micro).foregroundStyle(Tone.mutedForeground)
                  .padding(.horizontal, 6).padding(.vertical, 2)
                  .background(Tone.fillQuiet, in: .rect(cornerRadius: Corner.segment))
              }
              if who.keyChanged {
                Glyph(.alert, 14).foregroundStyle(Tone.destructive)
                  .accessibilityHidden(false).accessibilityLabel("Their key changed")
              }
            }
            if who.invited {
              Text("Invited · waiting for them to join").type(Typography.xs)
                .foregroundStyle(Tone.mutedForeground).lineLimit(1)
            } else if let email = who.email, email != who.name {
              Text(email).type(Typography.xs).foregroundStyle(Tone.mutedForeground).lineLimit(1)
            }
          }
          Spacer(minLength: 0)
        }
        .contentShape(.rect)
      }
      .buttonStyle(.plain)
      .accessibilityElement(children: .combine)
      .accessibilityHint("Security code")
      if who.invited, who.canRemove {
        withdraw(who.said) { await remove(who) }
      } else if who.canRemove || who.canMakeOwner {
        Menu {
          if who.canMakeOwner {
            Button { ask(.owner(who)) } label: { Text("Make owner") }
          }
          if who.canRemove {
            Button(role: .destructive) { ask(.remove(who)) } label: { Text("Remove \(who.said)") }
          }
        } label: {
          HStack(spacing: 4) {
            Text(Self.role(who.role)).type(Typography.xs)
            Glyph(.chevronDown, 12)
          }
          .foregroundStyle(Tone.mutedForeground)
          .frame(minWidth: 44, minHeight: 44)
          .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .accessibilityLabel("\(who.said): \(Self.role(who.role))")
      } else {
        Text(Self.role(who.role)).type(Typography.xs).foregroundStyle(Tone.mutedForeground)
      }
    }
    .frame(minHeight: 52)
  }

  private func pending(_ one: Members.Pending) -> some View {
    HStack(spacing: 12) {
      Tone.fillQuiet.frame(width: 36, height: 36).clipShape(.circle)
        .overlay { Glyph(.mail, 16).foregroundStyle(Tone.mutedForeground) }
      VStack(alignment: .leading, spacing: 0) {
        Text(one.email).type(Typography.rowMedium).foregroundStyle(Tone.foreground).lineLimit(1)
        Text(one.via == "admin" ? "Requested · waiting for the admin" : "Invited · waiting for them to join")
          .type(Typography.xs).foregroundStyle(Tone.mutedForeground)
      }
      Spacer(minLength: 0)
      if one.canWithdraw {
        withdraw(one.email) { await session.sharing.withdraw(list, one.id) }
      }
    }
    .frame(minHeight: 52)
  }

  private func withdraw(_ who: String, _ work: @escaping () async -> Bool) -> some View {
    Button("Withdraw") { run(work) }
      .type(Typography.label).foregroundStyle(Tone.mutedForeground)
      .buttonStyle(.plain)
      .frame(minHeight: 44)
      .accessibilityLabel("Withdraw the invitation to \(who)")
  }

  static func role(_ role: Members.Role) -> String {
    switch role {
    case .owner: String(localized: "Owner")
    case .editor: String(localized: "Can edit")
    case .viewer: String(localized: "View only")
    case .invited: String(localized: "Invited")
    case .invitedToWatch: String(localized: "Invited to watch")
    }
  }
}

extension Members.Person {
  /// Their name, else their address.
  var said: String {
    if !name.isEmpty { return name }
    return email.flatMap { $0.isEmpty ? nil : $0 } ?? String(localized: "Someone")
  }
}

/// What went wrong, in words.
struct Problem: View {
  private let words: Text
  init(_ words: LocalizedStringKey) { self.words = Text(words) }
  init(verbatim words: String) { self.words = Text(verbatim: words) }
  var body: some View {
    words.type(Typography.meta).foregroundStyle(Tone.destructive)
      .frame(maxWidth: .infinity, alignment: .leading)
      .padding(.vertical, 4)
  }
}

/// An address to invite, and what has to be settled before the invitation goes out.
private struct InviteField: View {
  @Environment(Session.self) private var session
  let inviting: Inviting
  @Binding var typed: String
  let members: Members
  @FocusState private var focused: Bool

  private var ready: Bool { typed.contains("@") && !inviting.busy }

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      HStack(spacing: 8) {
        TextField("Email address", text: $typed, prompt: .quiet("Email address"))
          .type(Typography.input)
          .textContentType(.emailAddress).keyboardType(.emailAddress)
          .textInputAutocapitalization(.never).autocorrectionDisabled()
          .submitLabel(.send)
          .focused($focused)
          .onSubmit { if ready { invite(typed) } }
          .accessibilityIdentifier("invite email")
          .padding(.horizontal, 12)
          .frame(minHeight: 48)
          .background(Tone.fillQuiet, in: .rect(cornerRadius: Corner.control, style: .continuous))
        Button { invite(typed) } label: {
          Text("Add").type(Typography.rowMedium)
            .foregroundStyle(Tone.primaryForeground)
            .padding(.horizontal, 18).frame(minHeight: 48)
            .background(
              Tone.primary.opacity(ready ? 1 : 0.5),
              in: .rect(cornerRadius: Corner.control, style: .continuous))
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .disabled(!ready)
      }
      .disabled(inviting.busy)
      if let question = inviting.question { answer(question) }
      if let email = inviting.passOn { passOn(email) }
      switch inviting.problem {
      case .alreadyMember: Problem("They’re already in this list.")
      case .tooMany: Problem("You’ve sent a lot of invitations today. Try again tomorrow.")
      case .unconfirmed: Problem("Confirm your email first")
      case .offline: Problem("That didn’t work. Check your connection and try again.")
      case nil: EmptyView()
      }
      let known = inviting.suggestions(typed, in: members)
      if !known.isEmpty {
        Text("Your contacts").type(Typography.label).foregroundStyle(Tone.mutedForeground)
          .padding(.top, 4)
        ForEach(known) { who in
          Button { invite(who.email) } label: {
            VStack(alignment: .leading, spacing: 0) {
              Text(who.name).type(Typography.row).foregroundStyle(Tone.foreground)
              if who.name != who.email {
                Text(who.email).type(Typography.xs).foregroundStyle(Tone.mutedForeground)
              }
            }
            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
            .contentShape(.rect)
          }
          .buttonStyle(.plain)
        }
      }
    }
    .animation(.snappy, value: inviting.question)
  }

  private func invite(_ email: String) {
    typed = email
    Task { if await inviting.invite(email, viewer: false) { typed = "" } }
  }

  private func reply(_ yes: Bool) {
    Task { if await inviting.answer(yes) { typed = "" } }
  }

  @ViewBuilder private func answer(_ question: Inviting.Question) -> some View {
    VStack(alignment: .leading, spacing: 12) {
      switch question {
      case .keyChanged(let email, let fingerprint):
        Text(
          "The key of \(email) changed since you last shared with them. This can mean a new account, or someone pretending to be them."
        )
        .type(Typography.body).foregroundStyle(Tone.foreground)
        SecurityCode(fingerprint: fingerprint)
        WideButton("Trust the new key and invite") { reply(true) }
      case .noAccount(let email, let mode, let discovery):
        if discovery {
          Text("No one with a confirmed email \(email) uses Ensydo here yet.")
            .type(Typography.body).foregroundStyle(Tone.foreground)
        }
        if discovery, mode == .email {
          about(
            "They get a link to sign up with that address. Once they have, the list’s invitation goes to them by itself."
          )
          WideButton("Email them an invite") { reply(true) }
        } else if discovery, mode == .admin {
          about(
            "This server is invite-only: its admin decides who joins. Once they’re in, the list’s invitation goes to them by itself."
          )
          WideButton("Ask the admin to invite \(email)") { reply(true) }
        } else {
          about("They’ll get an invitation. You’ll see them here once they accept.")
          WideButton("Invite \(email)") { reply(true) }
        }
      }
      WideButton("Cancel", quiet: true) { reply(false) }
    }
    .padding(16)
    .background(Tone.fillQuiet, in: .rect(cornerRadius: Corner.item, style: .continuous))
  }

  private func about(_ words: LocalizedStringKey) -> some View {
    Text(words).type(Typography.meta).foregroundStyle(Tone.mutedForeground)
  }

  private func passOn(_ email: String) -> some View {
    VStack(alignment: .leading, spacing: 8) {
      Text(
        "This server can’t send emails. Send them its address to sign up, and invite them again once they have:"
      )
      .type(Typography.meta).foregroundStyle(Tone.mutedForeground)
      if let server = session.server {
        CopyRow(text: server.absoluteString, name: "Copy")
      }
    }
  }
}

/// A line of text with a button that copies it.
private struct CopyRow: View {
  let text: String
  let name: LocalizedStringKey
  @State private var copied = false

  var body: some View {
    HStack(spacing: 4) {
      Text(text).type(Typography.body).foregroundStyle(Tone.foreground)
        .lineLimit(1).truncationMode(.middle)
      Spacer(minLength: 4)
      Button {
        UIPasteboard.general.string = text
        copied = true
      } label: {
        Text(copied ? "Copied" : name).type(Typography.rowMedium).foregroundStyle(Tone.primaryText)
          .padding(.horizontal, 12).frame(minHeight: 44).contentShape(.rect)
      }
      .buttonStyle(.plain)
    }
    .padding(.leading, 12)
    .frame(minHeight: 48)
    .background(Tone.fillQuiet, in: .rect(cornerRadius: Corner.control, style: .continuous))
    .task(id: copied) {
      guard copied else { return }
      try? await Task.sleep(for: .seconds(2))
      copied = false
    }
  }
}

/// A key's fingerprint, to compare with the one on their phone.
struct SecurityCode: View {
  let fingerprint: String

  /// Eight groups of four, on two rows.
  private var rows: [String] {
    let all = Array(fingerprint.filter { !$0.isWhitespace })
    let groups = stride(from: 0, to: all.count, by: 4).map { String(all[$0..<min($0 + 4, all.count)]) }
    return stride(from: 0, to: groups.count, by: 4).map {
      groups[$0..<min($0 + 4, groups.count)].joined(separator: " ")
    }
  }

  var body: some View {
    VStack(spacing: 2) { ForEach(Array(rows.enumerated()), id: \.offset) { Text($1) } }
      .font(.body.monospaced())
      .foregroundStyle(Tone.foreground)
      .frame(maxWidth: .infinity)
      .padding(.vertical, 12)
      .background(Tone.fillQuiet, in: .rect(cornerRadius: Corner.control, style: .continuous))
      .textSelection(.enabled)
      .accessibilityElement(children: .combine)
      .accessibilityLabel("Security code")
      .accessibilityValue(rows.joined(separator: " "))
  }
}

private struct PersonDetails: View {
  let person: Members.Person

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 16) {
        HStack(spacing: 12) {
          Face(avatar: person.avatar, size: 48)
          VStack(alignment: .leading, spacing: 0) {
            Text(person.said).type(Typography.sheetTitle).foregroundStyle(Tone.foreground)
            Text(
              [person.email == person.name ? nil : person.email, ShareSheet.role(person.role)]
                .compactMap { $0 }.joined(separator: " · ")
            )
            .type(Typography.xs).foregroundStyle(Tone.mutedForeground)
          }
        }
        if person.keyChanged { Problem("Their key changed since you last shared with them.") }
        if !person.fingerprint.isEmpty {
          VStack(alignment: .leading, spacing: 8) {
            Text("Security code").type(Typography.label).foregroundStyle(Tone.mutedForeground)
            SecurityCode(fingerprint: person.fingerprint)
            if !person.me {
              Text(
                "Same code on their phone (Settings › Profile)? Then it’s really them."
              )
              .type(Typography.xs).foregroundStyle(Tone.mutedForeground)
            }
          }
        }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
      .padding(20)
    }
    .background(Tone.card)
    .navigationBarTitleDisplayMode(.inline)
  }
}

/// "Anyone with the link": who has it sees the list, and can't change it.
private struct LinkPart: View {
  @Environment(Session.self) private var session
  let name: String
  let share: EnsydoKit.ShareLink
  let members: Members?
  @State private var days: Int? = 30
  @State private var layout = EnsydoKit.ShareLink.Layout.list
  @State private var working = false
  @State private var failed = false
  @State private var turningOff = false

  var body: some View {
    let link = share.link
    VStack(alignment: .leading, spacing: 8) {
      Text("Anyone with the link").type(Typography.section).foregroundStyle(Tone.foreground)
        .accessibilityAddTraits(.isHeader)
      Text(state).type(Typography.meta).foregroundStyle(Tone.mutedForeground)
      if link.on {
        if let url = link.url { CopyRow(text: url, name: "Copy") }
        if share.owner {
          choice("Shows as", Self.layout(link.layout ?? .list)) {
            layouts(link.layout ?? .list) { to in run { await session.sharing.setLinkLayout(share.list, to) } }
          }
          choice("Expires", String(localized: "Change…")) {
            ForEach(Self.terms, id: \.self) { term in
              Button(Self.term(term)) {
                run { await session.sharing.setLinkExpiry(share.list, days: term) }
              }
            }
          }
        } else {
          Text("Only the owner can copy, change or turn it off.")
            .type(Typography.xs).foregroundStyle(Tone.mutedForeground)
        }
        if let opens { Text(opens).type(Typography.xs).foregroundStyle(Tone.mutedForeground) }
        if share.owner {
          Button("Turn off link") { turningOff = true }
            .type(Typography.row).foregroundStyle(Tone.destructive)
            .buttonStyle(.plain).frame(minHeight: 44)
        }
      } else {
        choice("Expires", Self.term(days)) {
          ForEach(Self.terms, id: \.self) { term in
            Toggle(Self.term(term), isOn: .init(get: { days == term }, set: { if $0 { days = term } }))
          }
        }
        choice("Shows as", Self.layout(layout)) { layouts(layout) { layout = $0 } }
        if share.offline {
          Text("Needs a connection. You can turn it off any time.")
            .type(Typography.xs).foregroundStyle(Tone.mutedForeground)
        }
        WideButton("Create link", quiet: true) {
          run { await session.sharing.createLink(share.list, days: days, layout: layout) }
        }
        .disabled(share.offline)
      }
      if failed { Problem("That didn’t work. Check your connection and try again.") }
    }
    .disabled(working)
    .alert("Turn off the link?", isPresented: $turningOff) {
      Button("Turn off", role: .destructive) { run { await session.sharing.turnOffLink(share.list) } }
      Button("Cancel", role: .cancel) {}
    } message: {
      Text(off)
    }
  }

  private func run(_ work: @escaping () async -> Bool) {
    guard !working else { return }
    (working, failed) = (true, false)
    Task {
      failed = !(await work())
      working = false
    }
  }

  private var state: String {
    guard share.link.on else { return String(localized: "Off. Only the people above can open it.") }
    guard let until = share.link.expiresAt.flatMap(Words.moment) else {
      return String(localized: "View only · never expires")
    }
    return String(localized: "View only · expires \(until.formatted(.dateTime.day().month(.wide)))")
  }

  private var opens: String? {
    guard let opens = share.link.opens else { return nil }
    guard opens > 0, let last = share.link.lastOpenedAt.flatMap(Words.moment) else {
      return String(localized: "Not opened yet")
    }
    let when = last.formatted(
      Date.FormatStyle(date: .abbreviated, time: .shortened, locale: Formats.shared.locale))
    return String(localized: "Opened \(opens) times, last \(when)")
  }

  private var off: String {
    let others = (members?.people ?? []).filter { !$0.me && !$0.invited }.map(\.said)
    return [
      String(localized: "It stops working right away. People who opened it keep what they already saw."),
      String(localized: "Ensydo makes a new key for “\(name)”, so the old link can’t read anything new."),
      others.isEmpty
        ? nil
        : String(localized: "\(others.formatted(.list(type: .and))) get the new key on their next sync."),
    ].compactMap { $0 }.joined(separator: " ")
  }

  private func choice(
    _ title: LocalizedStringKey, _ value: String, @ViewBuilder _ options: () -> some View
  ) -> some View {
    let options = options()
    return HStack {
      Text(title).type(Typography.row).foregroundStyle(Tone.foreground)
      Spacer(minLength: 8)
      Menu { options } label: {
        HStack(spacing: 4) {
          Text(value).type(Typography.row)
          Glyph(.chevronDown, 14)
        }
        .foregroundStyle(Tone.mutedForeground)
        .frame(minHeight: 44).contentShape(.rect)
      }
      .buttonStyle(.plain)
    }
    .accessibilityElement(children: .combine)
  }

  @ViewBuilder private func layouts(
    _ on: EnsydoKit.ShareLink.Layout, _ pick: @escaping (EnsydoKit.ShareLink.Layout) -> Void
  ) -> some View {
    ForEach([EnsydoKit.ShareLink.Layout.list, .board], id: \.self) { one in
      Toggle(Self.layout(one), isOn: .init(get: { on == one }, set: { if $0 { pick(one) } }))
    }
  }

  private static let terms: [Int?] = [1, 7, 30, nil]
  private static func term(_ days: Int?) -> String {
    days.map { String(localized: "In \($0) days") } ?? String(localized: "Never")
  }
  private static func layout(_ layout: EnsydoKit.ShareLink.Layout) -> String {
    layout == .board ? String(localized: "Board") : String(localized: "List")
  }
}
