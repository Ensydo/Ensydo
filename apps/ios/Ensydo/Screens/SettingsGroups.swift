import EnsydoKit
import SwiftUI

/// Settings › Groups: family and friends to share with all at once, and a field for a new one.
// @feature:groups.manage
struct GroupsPage: View {
  /// Out of the account and its settings.
  let leave: () -> Void
  @Environment(Session.self) private var session
  @State private var model: ScreenModel<Groups>
  @State private var name = ""
  @State private var problem: Inviting.Problem?
  @State private var working = false
  /// `Launch.group`'s, opened by itself.
  @State private var opened: Groups.Group?

  init(hub: ScreenHub, leave: @escaping () -> Void) {
    self.leave = leave
    _model = State(initialValue: ScreenModel(.page(.groups), hub))
  }

  private var ready: Bool { !working && !name.allSatisfy(\.isWhitespace) }

  var body: some View {
    let shown = model.shown.model
    List {
      SettingsGroup {
        if let problem {
          Problem(verbatim: Self.words(problem, owner: ""))
        } else if shown?.offline == true || shown?.fetch == .failed {
          Problem("That didn’t work. Check your connection and try again.")
        }
        ForEach(shown?.groups ?? []) { group in
          NavigationLink { GroupPage(group, session: session, leave: leave) } label: { row(group) }
            .accessibilityIdentifier("group row")
        }
        if let shown, shown.groups.isEmpty, shown.fetch == .ready || shown.fetch == .refreshing {
          Text(
            "No groups yet. Make one for your family or friends, then share areas and lists with all of them at once."
          )
          .foregroundStyle(Tone.mutedForeground)
        }
        if shown != nil {
          FieldAndButton(
            "Name of a new group", $name, button: "Create", ready: ready, id: "new group name",
            go: create)
        }
      }
    }
    .settingsList()
    .animation(.snappy, value: shown)
    .task { await model.run() }
    .navigationDestination(item: $opened) { GroupPage($0, session: session, leave: leave) }
    .onChange(of: name) { if name.count > GroupPage.longest { name = String(name.prefix(GroupPage.longest)) } }
    .onChange(of: shown?.fetch, initial: true) { launch() }
    .onChange(of: shown?.groups) { launch() }
  }

  private func row(_ group: Groups.Group) -> some View {
    HStack(spacing: 12) {
      HStack(spacing: -8) {
        ForEach(Array(group.faces.enumerated()), id: \.offset) {
          // A ring in the row's colour sets each circle off the one under it.
          Face(avatar: $1, size: 28).padding(2).background(Tone.cardsCard, in: .circle)
        }
      }
      VStack(alignment: .leading, spacing: 0) {
        Text(verbatim: group.said).type(Typography.rowMedium).foregroundStyle(Tone.foreground)
        Text(verbatim: Self.count(group)).type(Typography.meta).foregroundStyle(Tone.mutedForeground)
      }
    }
    .padding(.vertical, 6)
    .accessibilityElement(children: .combine)
  }

  private static func count(_ group: Groups.Group) -> String {
    let people = String(localized: "\(group.count) people")
    return group.mine ? "\(people) · \(String(localized: "Owner"))" : people
  }

  private func create() {
    guard ready else { return }
    (working, problem) = (true, nil)
    Task {
      problem = await session.sharing.createGroup(name)
      if problem == nil { name = "" }
      working = false
    }
  }

  /// `-settings groups -group <name>`: that one, made if there's none.
  private func launch() {
    guard let wanted = Launch.group, let shown = model.shown.model, shown.fetch == .ready,
      opened == nil
    else { return }
    if let there = shown.groups.first(where: { $0.name == wanted }) {
      opened = there
    } else if name.isEmpty {
      name = wanted
      create()
    }
  }

  static func words(_ problem: Inviting.Problem, owner: String) -> String {
    switch problem {
    case .alreadyMember: String(localized: "They’re already in this group.")
    case .tooMany: String(localized: "You’ve sent a lot of invitations today. Try again tomorrow.")
    case .unconfirmed: String(localized: "Confirm your email first")
    case .full: String(localized: "The group is full: it has 50 people with the invitations.")
    case .noRoom:
      String(
        localized:
          "\(owner)’s account doesn’t have enough room for your lists. You’re still in the group.")
    case .offline: String(localized: "That didn’t work. Check your connection and try again.")
    }
  }
}

extension Groups.Group {
  fileprivate var said: String { name ?? String(localized: "Unnamed group") }
  fileprivate var owner: String {
    ownerName.isEmpty ? String(localized: "Someone") : ownerName
  }
}

extension Groups.Person {
  fileprivate var said: String {
    if !name.isEmpty { return name }
    return email.flatMap { $0.isEmpty ? nil : $0 } ?? String(localized: "Someone")
  }
}

/// A group's own page: who's in it, its name, what it has, and the way out of it. It closes once
/// the group is gone: ended, left, or the user was removed.
private struct GroupPage: View {
  /// A group's name, as long as the core takes it.
  static let longest = 100

  let id: String
  let leave: () -> Void
  @Environment(Session.self) private var session
  @Environment(\.dismiss) private var dismiss
  /// As the page before had it, until this one has its own.
  private let first: Groups.Group
  @State private var model: ScreenModel<Groups>
  @State private var inviting: Inviting
  @State private var typed = ""
  @State private var name: String
  @State private var problem: Inviting.Problem?
  @State private var working = false
  @State private var asked: Ask?
  @State private var asking = false
  @State private var leaving: Leaving?

  private enum Ask: Hashable { case owner(Groups.Person), remove(Groups.Person), end }
  /// What of the user's the group has, when they leave.
  private struct Leaving: Identifiable {
    let id = UUID()
    let owned: [Sharing.Owned]
  }

  init(_ group: Groups.Group, session: Session, leave: @escaping () -> Void) {
    id = group.id
    first = group
    self.leave = leave
    _name = State(initialValue: group.name ?? "")
    _model = State(initialValue: ScreenModel(.page(.groups), session.hub))
    _inviting = State(
      initialValue: Inviting(
        .group(group.id), session.sharing,
        language: Formats.shared.locale.language.languageCode?.identifier ?? "en"))
  }

  private var group: Groups.Group { model.shown.model?.groups.first { $0.id == id } ?? first }
  /// The groups are here, and it's not among them.
  private var gone: Bool {
    guard let shown = model.shown.model, shown.fetch == .ready || shown.fetch == .refreshing else {
      return false
    }
    return !shown.groups.contains { $0.id == id }
  }

  private var renaming: Bool {
    let new = name.trimmingCharacters(in: .whitespacesAndNewlines)
    return !working && !new.isEmpty && new != group.name
  }

  var body: some View {
    let group = group
    List {
      if let problem {
        SettingsGroup { Problem(verbatim: GroupsPage.words(problem, owner: group.owner)) }
      } else if model.shown.model?.offline == true {
        SettingsGroup { Problem("That didn’t work. Check your connection and try again.") }
      }
      SettingsGroup(
        "People",
        hint: group.mine
          ? "Everyone here gets what’s shared with the group. Only you invite and remove people."
          : "\(group.owner) owns the group: only they invite and remove people."
      ) {
        ForEach(group.people) { person($0) }
        ForEach(group.pending) { pending($0) }
        if group.mine {
          InviteField(
            inviting: inviting, typed: $typed, known: inviting.suggestions(typed, in: group)
          )
          .padding(.vertical, 8)
        }
      }
      .disabled(working)
      if group.mine {
        SettingsGroup("Group name") {
          FieldAndButton(
            "Group name", $name, button: "Rename", ready: renaming, quiet: true, id: "group name"
          ) {
            run { await session.sharing.renameGroup(id, name) }
          }
        }
      }
      SettingsGroup("Shared with this group") {
        if group.shared.isEmpty {
          Text(
            "Nothing yet. In the web app, share an area or list with “Everyone in \(group.said)” from its Share dialog."
          )
          .foregroundStyle(Tone.mutedForeground)
        }
        ForEach(group.shared) { one in
          SettingsLabel(
            verbatim: one.name.isEmpty ? String(localized: "Untitled") : one.name,
            one.area ? .area : .list)
        }
      }
      SettingsGroup(
        hint: group.mine ? "To leave, make someone else the owner first." : nil
      ) {
        if group.mine {
          way("End group", .trash) { ask(.end) }.accessibilityIdentifier("group end")
        } else {
          way("Leave group", .logOut, go).accessibilityIdentifier("group leave")
        }
      }
      .disabled(working)
    }
    .settingsList()
    .header(group.said, finds: false) {
      Glyph(.people, 30).foregroundStyle(Tone.mutedForeground)
    }
    .toolbar { Button("Done", action: leave) }
    .animation(.snappy, value: group)
    .task { await model.run() }
    .task { await inviting.load() }
    .task {
      for email in Launch.groupWith where first.mine && first.people.count == 1 {
        _ = await inviting.invite(email, viewer: false)
      }
    }
    .onChange(of: gone) { if gone { dismiss() } }
    .onChange(of: name) { if name.count > Self.longest { name = String(name.prefix(Self.longest)) } }
    .alert(title, isPresented: $asking, presenting: asked) { ask in
      switch ask {
      case .owner(let who):
        Button("Make owner") { run { await session.sharing.makeOwner(who.id, ofGroup: id) } }
      case .remove(let who):
        Button("Remove", role: .destructive) {
          run { await session.sharing.remove(who.id, fromGroup: id) }
        }
      case .end:
        Button("End group", role: .destructive) { run { await session.sharing.endGroup(id) } }
      }
      Button("Cancel", role: .cancel) {}
    } message: { ask in
      switch ask {
      case .owner:
        Text(
          "They invite and remove people from then on and can end the group. You stay in it, and what you shared with it stays yours."
        )
      case .remove(let who):
        Text("\(who.said) leaves what they have only through \(group.said); each list gets a new key.")
      case .end: Text("Everyone keeps what’s shared with them, as normal shares.")
      }
    }
    .sheet(item: $leaving) { leaving in
      LeaveGroupSheet(group: group.said, owner: group.owner, owned: leaving.owned) { lists in
        run { await session.sharing.leaveGroup(id, handing: lists) }
      }
      .tint(Tone.primaryText)
    }
  }

  private var title: String {
    let group = group.said
    return switch asked {
    case .owner(let who): String(localized: "Make \(who.said) the owner of \(group)?")
    case .remove(let who): String(localized: "Remove \(who.said) from \(group)?")
    default: String(localized: "End \(group)?")
    }
  }

  private func ask(_ what: Ask) {
    asked = what
    asking = true
  }

  private func run(_ work: @escaping () async -> Inviting.Problem?) {
    guard !working else { return }
    (working, problem) = (true, nil)
    Task {
      problem = await work()
      working = false
    }
  }

  private func go() {
    guard !working else { return }
    (working, problem) = (true, nil)
    Task {
      if let owned = await session.sharing.owned(inGroup: id) {
        leaving = Leaving(owned: owned)
      } else {
        problem = .offline
      }
      working = false
    }
  }

  private func way(_ name: LocalizedStringKey, _ icon: Icon, _ action: @escaping () -> Void)
    -> some View
  {
    Button(action: action) {
      HStack(spacing: 12) {
        Glyph(icon, 18).frame(width: 22)
        Text(name)
      }
      .foregroundStyle(Tone.destructive)
    }
  }

  private func person(_ who: Groups.Person) -> some View {
    let role =
      who.invited
      ? String(localized: "Invited")
      : who.owner ? String(localized: "Owner") : String(localized: "Member")
    return HStack(spacing: 12) {
      HStack(spacing: 12) {
        Face(avatar: who.avatar, size: 36)
        VStack(alignment: .leading, spacing: 0) {
          HStack(spacing: 6) {
            Text(verbatim: who.said).type(Typography.rowMedium).foregroundStyle(Tone.foreground)
              .lineLimit(1)
            if who.me { Text("(you)").type(Typography.xs).foregroundStyle(Tone.mutedForeground) }
          }
          if let email = who.email, email != who.said {
            Text(verbatim: email).type(Typography.xs).foregroundStyle(Tone.mutedForeground)
              .lineLimit(1)
          }
        }
        Spacer(minLength: 0)
      }
      .accessibilityElement(children: .combine)
      if who.canWithdraw {
        withdraw(who.email ?? who.said) { await session.sharing.remove(who.id, fromGroup: id) }
      } else if who.canManage {
        Menu {
          Button { ask(.owner(who)) } label: { Text("Make owner") }
          Button(role: .destructive) { ask(.remove(who)) } label: { Text("Remove \(who.said)") }
        } label: {
          HStack(spacing: 4) {
            Text(verbatim: role).type(Typography.xs)
            Glyph(.chevronDown, 12)
          }
          .foregroundStyle(Tone.mutedForeground)
          .frame(minWidth: 44, minHeight: 44)
          .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(Text(verbatim: "\(who.said): \(role)"))
      } else {
        Text(verbatim: role).type(Typography.xs).foregroundStyle(Tone.mutedForeground)
      }
    }
    .frame(minHeight: 52)
  }

  private func pending(_ one: Members.Pending) -> some View {
    HStack(spacing: 12) {
      Tone.fillQuiet.frame(width: 36, height: 36).clipShape(.circle)
        .overlay { Glyph(.mail, 16).foregroundStyle(Tone.mutedForeground) }
      VStack(alignment: .leading, spacing: 0) {
        Text(verbatim: one.email).type(Typography.rowMedium).foregroundStyle(Tone.foreground)
          .lineLimit(1)
        Text(
          one.via == "admin"
            ? "Requested · waiting for the admin" : "Invited · waiting for them to join"
        )
        .type(Typography.xs).foregroundStyle(Tone.mutedForeground)
      }
      Spacer(minLength: 0)
      if one.canWithdraw {
        withdraw(one.email) { await session.sharing.withdraw(one.id, fromGroup: id) }
      }
    }
    .frame(minHeight: 52)
  }

  private func withdraw(_ who: String, _ work: @escaping () async -> Inviting.Problem?) -> some View {
    Button("Withdraw") { run(work) }
      .type(Typography.label).foregroundStyle(Tone.mutedForeground)
      .buttonStyle(.plain)
      .frame(minHeight: 44)
      .accessibilityLabel("Withdraw the invitation to \(who)")
  }
}

/// Leaving: what goes with it, and the user's own lists the group has, which its owner can get.
private struct LeaveGroupSheet: View {
  let group: String
  let owner: String
  let owned: [Sharing.Owned]
  /// The lists that go to the owner.
  let leave: ([String]) -> Void
  @Environment(\.dismiss) private var dismiss
  @State private var handing = false

  var body: some View {
    VStack(alignment: .leading, spacing: 12) {
      Text("Leave \(group)?").type(Typography.sheetTitle).foregroundStyle(Tone.foreground)
        .accessibilityAddTraits(.isHeader)
      Text("You leave what you have only through \(group).")
        .type(Typography.body).foregroundStyle(Tone.mutedForeground)
      if !owned.isEmpty {
        Text("Yours, shared with the group:").type(Typography.body)
          .foregroundStyle(Tone.mutedForeground)
        ForEach(owned) { list in
          Text(verbatim: list.name.isEmpty ? String(localized: "Untitled") : list.name)
            .type(Typography.row).foregroundStyle(Tone.foreground)
        }
        Toggle(isOn: $handing) {
          Text("Hand them to \(owner)").type(Typography.row).foregroundStyle(Tone.foreground)
        }
        .frame(minHeight: 44)
      }
      WideButton("Leave", destructive: true) {
        dismiss()
        leave(handing ? owned.map(\.id) : [])
      }
      .accessibilityIdentifier("group leave confirm")
      WideButton("Cancel", quiet: true) { dismiss() }
    }
    .padding(20)
    .fitted()
  }
}
