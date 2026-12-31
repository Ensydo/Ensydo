import EnsydoKit
import SwiftUI

/// Who has a list or an area: inviting people, their roles, and the link that shows it to anyone.
struct ShareSheet: View {
  @Environment(Session.self) private var session
  @Environment(\.dismiss) private var dismiss
  private let list: String
  private let name: String
  /// An area: its lists go along, and it has no link.
  private let area: Bool
  /// The user left it: its page has nothing left to show.
  private let left: () -> Void
  @State private var members: ScreenModel<Members>
  @State private var groups: ScreenModel<ShareGroups>
  @State private var access: ExternalAccess
  @State private var link: ScreenModel<EnsydoKit.ShareLink>
  @State private var inviting: Inviting
  @State private var typed = ""
  @State private var working = false
  @State private var problem: Inviting.Problem?
  /// Those added next only look at it.
  @State private var looks = false
  /// Someone just taken out is still in lists inside this one.
  @State private var stillIn: String?
  @State private var asked: Ask?
  @State private var asking = false

  /// What asks before it's done.
  private enum Ask: Hashable {
    case remove(Members.Person), owner(Members.Person), leave(String?), group(ShareGroups.Linked)
  }

  init(
    list: String, name: String, area: Bool = false, session: Session, left: @escaping () -> Void
  ) {
    self.list = list
    self.area = area
    self.name = name.isEmpty ? String(localized: "Untitled") : name
    self.left = left
    _members = State(initialValue: ScreenModel(.page(.members(list)), session.hub))
    _groups = State(initialValue: ScreenModel(.page(.shareGroups(list)), session.hub))
    _access = State(initialValue: ExternalAccess(session))
    _link = State(initialValue: ScreenModel(.page(.shareLink(list)), session.hub))
    _inviting = State(
      initialValue: Inviting(
        list, session.sharing, language: Formats.shared.locale.language.languageCode?.identifier ?? "en"))
  }

  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: 0) {
          Text(
            area
              ? "You choose for each person: change its lists and tasks, or only look at them."
              : "You choose for each person: change its tasks, or only look at them."
          )
            .type(Typography.body).foregroundStyle(Tone.mutedForeground)
            .multilineTextAlignment(.center)
            .frame(maxWidth: .infinity)
            .padding(.bottom, 20)
          if let shown = members.shown.model {
            if shown.canInvite {
              InviteField(
                inviting: inviting, typed: $typed, known: inviting.suggestions(typed, in: shown),
                area: area, looks: shown.routine == true ? nil : $looks)
            }
            if shown.canInvite { agents(in: shown) }
            if let its = groups.shown.model { addable(its, in: members.shown.model) }
            people(shown)
            if let its = groups.shown.model { linked(its) }
          }
          if !area, let shown = link.shown.model, shown.owner || shown.link.on {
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
      .navigationDestination(for: Members.Person.self) {
        PersonDetails(person: $0, routine: members.shown.model?.routine == true)
      }
    }
    .presentationDetents([.large])
    .presentationBackground(Tone.card)
    .animation(.snappy, value: members.shown.model)
    .animation(.snappy, value: groups.shown.model)
    .animation(.snappy, value: link.shown.model)
    .task { await members.run() }
    .task { await groups.run() }
    .task(id: members.shown.model?.canInvite) {
      if members.shown.model?.canInvite == true { await access.loadAgents() }
    }
    .task { if !area { await link.run() } }
    .task { await inviting.load() }
    .alert(title, isPresented: $asking, presenting: asked) { ask in
      switch ask {
      case .remove(let who):
        Button("Remove", role: .destructive) { run { await remove(who) } }
      case .owner(let who):
        Button("Make owner") { run { await session.sharing.makeOwner(list, who.id) } }
      case .leave:
        Button(area ? "Leave area" : "Leave list", role: .destructive) {
          run {
            guard await session.sharing.leave(list) else { return false }
            dismiss()
            left()
            return true
          }
        }
      case .group(let group):
        Button("Stop sharing", role: .destructive) {
          run { await session.sharing.unshare(list, withGroup: group.id) }
        }
      }
      Button("Cancel", role: .cancel) {}
    } message: { ask in
      switch ask {
      case .remove:
        Text(
          area
            ? "They lose its lists and their tasks. You can invite them again."
            : "They lose its tasks. You can invite them again.")
      case .group(let group):
        Text("Who has it only through \(group.said) leaves it; it gets a new key.")
      case .owner where area:
        Text(
          "They can remove people and delete “\(name)”. You stay in it and can still edit, but you can no longer remove anyone or delete the area. Its lists you own go along."
        )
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
    case .group(let group): String(localized: "Stop sharing “\(name)” with \(group.said)?")
    default: String(localized: "Leave “\(name)”?")
    }
  }

  private func ask(_ what: Ask) {
    asked = what
    asking = true
  }

  private func run(_ work: @escaping () async -> Bool) {
    told { await work() ? nil : .offline }
  }

  /// `work`: what went wrong, nil once it's done.
  private func told(_ work: @escaping () async -> Inviting.Problem?) {
    guard !working else { return }
    (working, problem, stillIn) = (true, nil, nil)
    Task {
      problem = await work()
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
      switch problem {
      case .noLooking: Problem("This server is too old for people who only look. Nobody was invited.")
      case .agentFollows: Problem("An agent can’t do more in a list than the person it works for.")
      case nil: EmptyView()
      default: Problem("That didn’t work. Check your connection and try again.")
      }
      if let stillIn { Problem(verbatim: stillIn) }
      ForEach(shown.people) { person($0, routine: shown.routine == true) }
      ForEach(shown.pending) { pending($0) }
      if shown.fetch == .ready || shown.fetch == .refreshing, shown.people.count <= 1, shown.pending.isEmpty {
        Text("Only you so far.").type(Typography.body).foregroundStyle(Tone.mutedForeground)
          .padding(.top, 4)
      }
      if shown.canLeave {
        Button(area ? "Leave area…" : "Leave list…") { ask(.leave(shown.ownerName)) }
          .type(Typography.row).foregroundStyle(Tone.destructive)
          .buttonStyle(.plain)
          .frame(minHeight: 44)
      }
    }
    .disabled(working)
    .padding(.top, 8)
  }

  // @feature:share.agents
  @ViewBuilder private func agents(in shown: Members) -> some View {
    let left = (access.agents ?? []).filter { one in !shown.people.contains { $0.id == one.id } }
    if !left.isEmpty {
      offers("Your agents") {
        ForEach(left) { agent in
          offer(agent.said, id: "add agent") {
            await session.sharing.add(agent: agent.id, to: list) ? nil : .offline
          }
        }
      }
    }
  }

  // @feature:share.groups
  @ViewBuilder private func addable(_ groups: ShareGroups, in shown: Members?) -> some View {
    if !groups.addable.isEmpty {
      offers("Your groups") {
        ForEach(groups.addable) { group in
          offer(group.said, id: "share with group") {
            await session.sharing.share(
              list, withGroup: group.id, viewer: looks && shown?.routine != true)
          }
        }
      }
    }
  }

  private func offers(_ title: LocalizedStringKey, @ViewBuilder _ rows: () -> some View) -> some View {
    VStack(alignment: .leading, spacing: 4) {
      Text(title).type(Typography.label).foregroundStyle(Tone.mutedForeground)
      rows()
    }
    .disabled(working)
    .padding(.top, 16)
  }

  private func offer(
    _ name: String, id: String, _ add: @escaping () async -> Inviting.Problem?
  ) -> some View {
    Button { told(add) } label: {
      HStack(spacing: 12) {
        Glyph(.add, 20).foregroundStyle(Tone.mutedForeground)
        Text("Add \(name)").type(Typography.row).foregroundStyle(Tone.foreground)
        Spacer(minLength: 0)
      }
      .frame(minHeight: 44)
      .contentShape(.rect)
    }
    .buttonStyle(.plain)
    .accessibilityIdentifier(id)
  }

  private func linked(_ groups: ShareGroups) -> some View {
    ForEach(groups.linked) { group in
      HStack(spacing: 12) {
        HStack(spacing: 12) {
          // Two of the others in the space of one.
          ZStack {
            if let one = group.faces.first {
              Face(avatar: one, size: 22).padding(2).background(Tone.card, in: .circle)
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            }
            if group.faces.count > 1 {
              Face(avatar: group.faces[1], size: 22).padding(2).background(Tone.card, in: .circle)
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomTrailing)
            }
          }
          .frame(width: 36, height: 36)
          VStack(alignment: .leading, spacing: 0) {
            Text("Everyone in \(group.said)").type(Typography.rowMedium)
              .foregroundStyle(Tone.foreground)
            Text(
              verbatim: group.people.map { $0.isEmpty ? String(localized: "You") : $0 }
                .joined(separator: ", ")
            )
            .type(Typography.xs).foregroundStyle(Tone.mutedForeground).lineLimit(2)
          }
          Spacer(minLength: 0)
        }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("shared group")
        if groups.owner {
          RoleMenu(role: RoleItems.name(looks: group.looks == true), who: group.said) {
            Section("Goes for everyone in the group.") {
              RoleItems(looks: group.looks == true) { looks in
                told { await session.sharing.setRole(list, ofGroup: group.id, viewer: looks) }
              }
            }
            Button(role: .destructive) { ask(.group(group)) } label: { Text("Remove \(group.said)") }
          }
        } else if group.looks == true {
          Text(RoleItems.name(looks: true)).type(Typography.xs)
            .foregroundStyle(Tone.mutedForeground)
        }
      }
      .frame(minHeight: 52)
    }
    .disabled(working)
  }

  private func person(_ who: Members.Person, routine: Bool) -> some View {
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
      let role = Self.role(who.role, routine: routine)
      if who.canSetRole == true || (!who.invited && (who.canRemove || who.canMakeOwner)) {
        RoleMenu(
          role: who.canSetRole == true ? RoleItems.name(looks: who.looks) : role, who: who.said
        ) {
          if who.canSetRole == true {
            Section {
              RoleItems(looks: who.looks) { looks in
                told { await session.sharing.setRole(list, who.id, viewer: looks) }
              }
            }
          }
          if who.canMakeOwner {
            Button { ask(.owner(who)) } label: { Text("Make owner") }
          }
          if who.canRemove, who.invited {
            Button(role: .destructive) { run { await remove(who) } } label: {
              Text("Withdraw invitation")
            }
          } else if who.canRemove {
            Button(role: .destructive) { ask(.remove(who)) } label: { Text("Remove \(who.said)") }
          }
        }
      } else if who.invited, who.canRemove {
        withdraw(who.said) { await remove(who) }
      } else {
        Text(role).type(Typography.xs).foregroundStyle(Tone.mutedForeground)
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
      if one.canSetRole == true {
        RoleMenu(role: RoleItems.name(looks: one.looks == true), who: one.email) {
          Section {
            RoleItems(looks: one.looks == true) { looks in
              told { await session.sharing.setInviteRole(list, one.id, viewer: looks) }
            }
          }
          if one.canWithdraw {
            Button(role: .destructive) {
              run { await session.sharing.withdraw(list, one.id) }
            } label: {
              Text("Withdraw invitation")
            }
          }
        }
      } else if one.canWithdraw {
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

  /// `routine`: its people watch its routines; any other's look at its tasks.
  static func role(_ role: Members.Role, routine: Bool) -> String {
    switch role {
    case .owner: String(localized: "Owner")
    case .editor: String(localized: "Can change")
    case .viewer: routine ? String(localized: "Watches") : String(localized: "Can look")
    case .invited: String(localized: "Invited")
    case .invitedToWatch:
      routine ? String(localized: "Invited to watch") : String(localized: "Invited to look")
    }
  }
}

extension ShareGroups.Linked {
  var said: String { name ?? String(localized: "Unnamed group") }
}

extension ShareGroups.Addable {
  var said: String { name ?? String(localized: "Unnamed group") }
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
struct InviteField: View {
  let inviting: Inviting
  @Binding var typed: String
  /// Those the user knows who fit it.
  let known: [Inviting.Contact]
  /// What they're invited to is an area.
  var area = false
  /// What those added may do; nil: there's nothing to choose.
  var looks: Binding<Bool>?

  private var ready: Bool { typed.contains("@") && !inviting.busy }
  private var group: Bool { if case .group = inviting.place { true } else { false } }

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      FieldAndButton(
        "Email address", $typed, button: "Add", ready: ready, email: true, id: "invite email"
      ) { invite(typed) }
      .disabled(inviting.busy)
      if let looks { AddingRole(area: area, looks: looks).disabled(inviting.busy) }
      if let question = inviting.question {
        InviteQuestion(question: question, group: group, reply: reply)
          .padding(16)
          .background(Tone.fillQuiet, in: .rect(cornerRadius: Corner.item, style: .continuous))
      }
      if inviting.passOn != nil { PassOn() }
      switch inviting.problem {
      case .alreadyMember where group: Problem("They’re already in this group.")
      case .alreadyMember where area: Problem("They’re already in this area.")
      case .alreadyMember: Problem("They’re already in this list.")
      case .full: Problem("The group is full: it has 50 people with the invitations.")
      case .tooMany: Problem("You’ve sent a lot of invitations today. Try again tomorrow.")
      case .unconfirmed: Problem("Confirm your email first")
      case .noLooking:
        Problem("This server is too old for people who only look. Nobody was invited.")
      case .noRoom, .agentFollows, .offline:
        Problem("That didn’t work. Check your connection and try again.")
      case nil: EmptyView()
      }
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
    Task { if await inviting.invite(email, viewer: looks?.wrappedValue ?? false) { typed = "" } }
  }

  private func reply(_ yes: Bool) {
    Task { if await inviting.answer(yes) { typed = "" } }
  }
}

/// What has to be settled before an invitation goes out: `reply` with yes sends it.
struct InviteQuestion: View {
  let question: Inviting.Question
  /// To a group, not a list.
  var group = false
  let reply: (Bool) -> Void

  var body: some View {
    VStack(alignment: .leading, spacing: 12) {
      switch question {
      case .keyChanged(let email, let fingerprint):
        Text(
          "The key of \(email) changed since you last shared with them. This can mean a new account, or someone pretending to be them."
        )
        .type(Typography.body).foregroundStyle(Tone.foreground)
        SecurityCode(fingerprint: fingerprint)
        WideButton("Trust the new key and invite") { reply(true) }
      // An older server can't keep an invitation: there's nothing to send.
      case .noAccount(_, .unknown, _):
        Text("Nobody with that email uses this server yet (they need to have opened the app once).")
          .type(Typography.body).foregroundStyle(Tone.foreground)
      case .noAccount(let email, let mode, let discovery):
        if discovery || mode == .noMail {
          Text("No one with a confirmed email \(email) uses Ensydo here yet.")
            .type(Typography.body).foregroundStyle(Tone.foreground)
        }
        if mode == .noMail {
          PassOn()
        } else if discovery, mode == .email {
          about(
            group
              ? "They get a link to sign up with that address. Once they have, the group’s invitation goes to them by itself."
              : "They get a link to sign up with that address. Once they have, the list’s invitation goes to them by itself."
          )
          WideButton("Email them an invite") { reply(true) }
        } else if discovery {
          about(
            group
              ? "This server is invite-only: its admin decides who joins. Once they’re in, the group’s invitation goes to them by itself."
              : "This server is invite-only: its admin decides who joins. Once they’re in, the list’s invitation goes to them by itself."
          )
          WideButton("Ask the admin to invite \(email)") { reply(true) }
        } else {
          about("They’ll get an invitation. You’ll see them here once they accept.")
          WideButton("Invite \(email)") { reply(true) }
        }
      }
      WideButton("Cancel", quiet: true) { reply(false) }
    }
  }

  private func about(_ words: LocalizedStringKey) -> some View {
    Text(words).type(Typography.meta).foregroundStyle(Tone.mutedForeground)
  }
}

/// For a server that sends no email: its address, for the user to pass on.
private struct PassOn: View {
  @Environment(Session.self) private var session

  var body: some View {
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
  /// The list holds routines.
  let routine: Bool

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 16) {
        HStack(spacing: 12) {
          Face(avatar: person.avatar, size: 48)
          VStack(alignment: .leading, spacing: 0) {
            Text(person.said).type(Typography.sheetTitle).foregroundStyle(Tone.foreground)
            Text(
              [
                person.email == person.name ? nil : person.email,
                ShareSheet.role(person.role, routine: routine),
              ].compactMap { $0 }.joined(separator: " · ")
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
