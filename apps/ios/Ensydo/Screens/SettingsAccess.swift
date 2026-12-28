import EnsydoKit
import SwiftUI

/// Settings › API keys & agents: the user's agents, and the keys that log in as the user.
// @feature:settings.agents
// @feature:settings.api-keys
struct AccessPage: View {
  let leave: () -> Void
  @State private var access: ExternalAccess
  @State private var sheet: AccessSheet.Start?
  @State private var problem: String?
  @State private var revoking: AccessKey?
  /// `Launch.agent`'s, opened by itself.
  @State private var opened: Agent?

  init(session: Session, leave: @escaping () -> Void) {
    self.leave = leave
    _access = State(initialValue: ExternalAccess(session))
  }

  var body: some View {
    List {
      SettingsGroup("Agents") {
        if access.agentsFailed {
          Problem("Your agents couldn’t be loaded. Are you offline?")
        } else if access.agents?.isEmpty == true {
          Text("No agents yet.").foregroundStyle(Tone.mutedForeground)
        }
        ForEach(access.agents ?? []) { agent in
          NavigationLink { AgentPage(agent, access: access, leave: leave) } label: { row(agent) }
            .accessibilityIdentifier("agent row")
        }
        if access.agents != nil {
          AccessWay("Add an agent", .add) { sheet = .agent }
        }
      }
      SettingsGroup(
        "API keys",
        hint:
          "An API key logs in as you and opens all your lists: whoever has it can read and change everything. For an assistant, use an agent instead (only the lists you add it to). Revoking a key logs it out at once, but what it already downloaded stays with whoever had it."
      ) {
        KeyRows(access: access, agent: nil, problem: problem, sheet: $sheet, revoking: $revoking)
      }
    }
    .settingsList()
    .animation(.snappy, value: access.agents)
    .animation(.snappy, value: access.keys)
    .task {
      await access.load()
      await launch()
    }
    .refreshable { await access.load() }
    .revokes($revoking, of: nil, access: access, problem: $problem)
    .navigationDestination(item: $opened) { AgentPage($0, access: access, leave: leave) }
    .sheet(item: $sheet) { AccessSheet(start: $0, access: access).tint(Tone.primaryText) }
  }

  private func row(_ agent: Agent) -> some View {
    VStack(alignment: .leading, spacing: 0) {
      Text(verbatim: agent.said).type(Typography.rowMedium).foregroundStyle(Tone.foreground)
      Group {
        if agent.sessions.isEmpty {
          Text("Not connected")
        } else {
          ForEach(agent.sessions) { Text(verbatim: $0.said) }
        }
      }
      .type(Typography.meta).foregroundStyle(Tone.mutedForeground)
    }
    .padding(.vertical, 6)
    .accessibilityElement(children: .combine)
  }

  /// `-settings agents -agent <name>`: that one, made if there's none.
  private func launch() async {
    guard let wanted = Launch.agent, opened == nil, let agents = access.agents else { return }
    if !agents.contains(where: { $0.name == wanted }) { _ = await access.addAgent(wanted) }
    opened = access.agents?.first { $0.name == wanted }
  }
}

/// An agent's own page: where it's logged in, its keys, its name, and the way to be rid of it.
// @feature:settings.agents
// @feature:settings.agent-keys
private struct AgentPage: View {
  let id: String
  let access: ExternalAccess
  let leave: () -> Void
  @Environment(\.dismiss) private var dismiss
  /// As it was when the page opened, should it be gone.
  private let first: Agent
  @State private var name: String
  @State private var sheet: AccessSheet.Start?
  /// What didn't work, said where it was tapped.
  private enum Place { case machines, name, remove }
  @State private var problem: (at: Place, words: String)?
  @State private var keyProblem: String?
  @State private var revoking: AccessKey?
  @State private var working = false
  @State private var removing = false

  init(_ agent: Agent, access: ExternalAccess, leave: @escaping () -> Void) {
    id = agent.id
    first = agent
    self.access = access
    self.leave = leave
    _name = State(initialValue: agent.name)
  }

  private var agent: Agent { access.agents?.first { $0.id == id } ?? first }
  private var gone: Bool { access.agents.map { !$0.contains { $0.id == id } } ?? false }
  private var renaming: Bool {
    let new = name.trimmingCharacters(in: .whitespacesAndNewlines)
    return !working && !new.isEmpty && new != agent.name
  }

  var body: some View {
    let agent = agent
    List {
      SettingsGroup("Logged in on") {
        said(.machines)
        if agent.sessions.isEmpty {
          Text("Not connected").foregroundStyle(Tone.mutedForeground)
        }
        ForEach(agent.sessions) { machine in
          HStack(spacing: 12) {
            Text(verbatim: machine.said).foregroundStyle(Tone.foreground)
            Spacer(minLength: 0)
            RowAction("Log out") { run(.machines) { await access.logOutAgent(id, from: machine.id) } }
              .accessibilityLabel("Log out \(Words.device(machine.name))")
          }
        }
        AccessWay("Connect", .add) { sheet = .connect(id) }
        if agent.sessions.count > 1 {
          AccessWay("Log out everywhere", .logOut) { run(.machines) { await access.logOutAgent(id) } }
        }
      }
      .disabled(working)
      SettingsGroup(
        "Keys",
        hint:
          "A key lets a machine log in as \(agent.said), each machine with a login of its own, until you revoke the key: for cloud sessions and other machines that start fresh. It opens only this agent’s lists. Revoking a key logs out every machine that used it."
      ) {
        KeyRows(access: access, agent: id, problem: keyProblem, sheet: $sheet, revoking: $revoking)
      }
      SettingsGroup(
        "Agent name", hint: "Lists you share show the new name once the agent connects again."
      ) {
        FieldAndButton(
          "Agent name", $name, button: "Rename", ready: renaming, quiet: true, id: "agent name"
        ) {
          run(.name) { await access.renameAgent(id, name) }
        }
        said(.name)
      }
      SettingsGroup {
        AccessWay("Remove agent", .trash, destructive: true) { removing = true }
          .accessibilityIdentifier("agent remove")
        said(.remove)
      }
      .disabled(working)
    }
    .settingsList()
    .header(agent.said, finds: false) { Glyph(.robot, 30).foregroundStyle(Tone.mutedForeground) }
    .toolbar { Button("Done", action: leave) }
    .animation(.snappy, value: agent)
    .animation(.snappy, value: access.agentKeys[id])
    .task { await access.loadKeys(of: id) }
    .refreshable {
      await access.loadAgents()
      await access.loadKeys(of: id)
    }
    .revokes($revoking, of: id, access: access, problem: $keyProblem)
    .onChange(of: gone) { if gone { dismiss() } }
    .onChange(of: name) {
      if name.count > AccessSheet.longest { name = String(name.prefix(AccessSheet.longest)) }
    }
    .alert("Remove \(agent.said)?", isPresented: $removing) {
      Button("Remove", role: .destructive) { run(.remove) { await access.removeAgent(id) } }
      Button("Cancel", role: .cancel) {}
    } message: {
      Text(
        "It leaves all your lists (they get new keys) and can’t connect again. Its tasks and comments stay."
      )
    }
    .sheet(item: $sheet) { AccessSheet(start: $0, access: access).tint(Tone.primaryText) }
  }

  @ViewBuilder private func said(_ place: Place) -> some View {
    if let problem, problem.at == place { Problem(verbatim: problem.words) }
  }

  private func run(_ place: Place, _ work: @escaping () async -> String?) {
    guard !working else { return }
    (working, problem) = (true, nil)
    Task {
      problem = await work().map { (place, accessWords($0)) }
      working = false
    }
  }
}

/// The user's keys, or an agent's, and the way to a new one.
private struct KeyRows: View {
  let access: ExternalAccess
  let agent: String?
  let problem: String?
  @Binding var sheet: AccessSheet.Start?
  @Binding var revoking: AccessKey?

  private var keys: [AccessKey]? { agent.map { access.agentKeys[$0] } ?? access.keys }
  private var failed: Bool {
    agent.map { access.agentKeysFailed.contains($0) } ?? access.keysFailed
  }

  var body: some View {
    if let problem { Problem(verbatim: problem) }
    if failed {
      Problem("The keys couldn’t be loaded. Are you offline?")
    } else if keys?.isEmpty == true {
      Text("No keys.").foregroundStyle(Tone.mutedForeground)
    }
    ForEach(keys ?? []) { key in
      HStack(spacing: 12) {
        VStack(alignment: .leading, spacing: 0) {
          Text(verbatim: key.said).type(Typography.rowMedium).foregroundStyle(Tone.foreground)
          Text(verbatim: Self.when(key)).type(Typography.meta)
            .foregroundStyle(Tone.mutedForeground)
        }
        .padding(.vertical, 6)
        .accessibilityElement(children: .combine)
        Spacer(minLength: 0)
        RowAction("Revoke") { revoking = key }
          .accessibilityLabel("Revoke \(key.said)")
      }
    }
    AccessWay(agent == nil ? "New API key" : "Make a key", .add) { sheet = .key(agent) }
      .accessibilityIdentifier("new key")
  }

  private static func when(_ key: AccessKey) -> String {
    let created = Words.ago(key.created)
    return key.usedEver
      ? String(localized: "Created \(created) · last used \(Words.ago(key.used))")
      : String(localized: "Created \(created) · never used")
  }
}

extension View {
  /// Asks before a key is revoked. On the page: a row that's scrolled away shows nothing.
  fileprivate func revokes(
    _ key: Binding<AccessKey?>, of agent: String?, access: ExternalAccess,
    problem: Binding<String?>
  ) -> some View {
    alert(
      "Revoke \(key.wrappedValue?.said ?? "")?",
      isPresented: Binding { key.wrappedValue != nil } set: { if !$0 { key.wrappedValue = nil } },
      presenting: key.wrappedValue
    ) { key in
      Button("Revoke", role: .destructive) {
        problem.wrappedValue = nil
        Task {
          problem.wrappedValue = await access.revokeKey(key.id, of: agent).map { accessWords($0) }
        }
      }
      Button("Cancel", role: .cancel) {}
    } message: { _ in
      Text("Everything logged in with it is logged out at once, and it can’t log in again.")
    }
  }
}

/// A new agent or key: its name, the password if the last log-in is a while ago, then what's shown
/// only once.
private struct AccessSheet: View {
  enum Start: Identifiable, Hashable {
    case agent
    case connect(String)
    /// The user's, or this agent's.
    case key(String?)
    var id: Self { self }
  }

  private enum Step {
    case name
    /// The password first; then what was asked for is done.
    case reauth(then: @MainActor () -> Void)
    case secret(AccessSecret)
    /// Asked for a code, or that went wrong.
    case coding
    case code(AgentPairing)
    case connected
  }

  /// An agent's or a key's name, as long as the core takes it.
  static let longest = 100

  let access: ExternalAccess
  private let start: Start
  @Environment(\.dismiss) private var dismiss
  @State private var step: Step
  /// The agent it's about, once there is one.
  @State private var agent: String?
  @State private var name = ""
  @State private var problem: String?
  @State private var busy = false
  @State private var copied: String?
  @FocusState private var focus: String?

  init(start: Start, access: ExternalAccess) {
    self.start = start
    self.access = access
    switch start {
    case .agent:
      _step = State(initialValue: .name)
      _agent = State(initialValue: nil)
    case .connect(let id):
      _step = State(initialValue: .coding)
      _agent = State(initialValue: id)
    case .key(let id):
      _step = State(initialValue: .name)
      _agent = State(initialValue: id)
    }
  }

  var body: some View {
    SheetForm(title, close: closes ? { dismiss() } : nil) {
      switch step {
      case .name: naming
      case .reauth(let then): ReauthForm(done: then)
      case .secret(let secret): kept(secret)
      case .coding: coding
      case .code(let pairing): code(pairing)
      case .connected:
        FormText("\(said) is connected.")
        WideButton("Done") { dismiss() }
      }
    }
    // A key is shown only once: a stray swipe mustn't take it away.
    .interactiveDismissDisabled(!closes)
    // Nor an ended login, that locks the app.
    .unsaved(holds)
    .task { if case .connect = start { connect() } }
    .onChange(of: name) { if name.count > Self.longest { name = String(name.prefix(Self.longest)) } }
  }

  /// A key is here, or on its way.
  private var holds: Bool {
    if case .secret = step { return true }
    return busy
  }

  private var closes: Bool {
    switch step {
    case .secret, .connected: false
    default: !busy
    }
  }

  private var said: String {
    access.agents?.first { $0.id == agent }?.said ?? String(localized: "Agent")
  }

  private var title: LocalizedStringKey {
    switch step {
    case .reauth: "Confirm it’s you"
    case .coding, .code, .connected: "Connect \(said)"
    case .name, .secret:
      switch start {
      case .key(nil): "New API key"
      case .key: "Key for \(said)"
      default: "Add an agent"
      }
    }
  }

  @ViewBuilder private var naming: some View {
    FormCard {
      switch start {
      case .key(nil): field("Name, e.g. Backup script")
      case .key: field("Name, e.g. Cloud sessions")
      default: field("Name, e.g. Claude")
      }
      FormError(words: problem)
    }
    FormButton(start == .agent ? "Add" : "Create", busy: busy, action: make)
      .disabled(!ready)
      .accessibilityIdentifier("access make")
      .onAppear { focus = "access name" }
  }

  private func field(_ prompt: LocalizedStringKey) -> some View {
    FormField(prompt, $name, id: "access name", focus: $focus).submitLabel(.done).onSubmit(make)
  }

  @ViewBuilder private func kept(_ secret: AccessSecret) -> some View {
    if let login = secret.login {
      FormText(
        "Copy the key now: it’s shown only this once. Save it where the machines keep their secrets, as ENSYDO_API_KEY."
      )
      FormCard {
        KeyBox(lines: [secret.text])
        copy("Copy key", secret.text)
      }
      FormText("Then on each machine:")
      FormCard {
        KeyBox(lines: [login])
        copy("Copy command", login)
      }
      FormText("Keep it secret: it opens \(said)’s lists.")
    } else {
      FormText("Copy your key now: it’s shown only this once. Run this where your script runs:")
      FormCard {
        KeyBox(lines: [secret.text])
        copy("Copy command", secret.text)
      }
      FormText("Keep it secret: it opens all your lists.")
    }
    WideButton("Done") { dismiss() }.accessibilityIdentifier("access done")
  }

  @ViewBuilder private var coding: some View {
    if busy {
      ProgressView().frame(maxWidth: .infinity, minHeight: 96)
    } else {
      FormError(words: problem)
      FormButton("Connect", busy: false, action: connect)
    }
  }

  @ViewBuilder private func code(_ pairing: AgentPairing) -> some View {
    FormText("Run this on the agent’s machine:")
    FormCard {
      KeyBox(lines: [pairing.command])
      copy("Copy command", pairing.command)
    }
    FormText(
      "Works once, for 10 minutes. Anyone with this code can act as this agent in its lists, so don’t share it elsewhere."
    )
    HStack(spacing: 12) {
      ProgressView()
      FormText("Waiting for the agent…")
    }
    .accessibilityElement(children: .combine)
    // Closed any way at all, the code stops working.
    .task(id: pairing) {
      let paired = await access.paired(pairing)
      if paired {
        step = .connected
        return
      }
      await Task { await access.cancel(pairing) }.value
      guard !Task.isCancelled else { return }
      problem = accessWords("code_expired")
      step = .coding
    }
  }

  /// Meant for another of the user's machines: iOS's clipboard between them may take it there.
  private func copy(_ name: LocalizedStringKey, _ text: String) -> some View {
    WideButton(copied == text ? "Copied" : name, quiet: true) {
      Pasteboard.secret(text, shared: true)
      copied = text
    }
  }

  private var ready: Bool { !busy && !name.allSatisfy(\.isWhitespace) }

  private func make() {
    guard ready else { return }
    if start == .agent {
      work(make) { await access.addAgent(name) } then: {
        agent = $0
        step = .coding
        connect()
      }
    } else {
      work(make) { await access.makeKey(name, for: agent) } then: { step = .secret($0) }
    }
  }

  private func connect() {
    guard let agent else { return }
    work(connect) { await access.connect(agent) } then: { step = .code($0) }
  }

  /// When the password is wanted first, that's asked for and `again` does it anew.
  private func work<T: Sendable>(
    _ again: @escaping @MainActor () -> Void,
    _ call: @escaping @MainActor () async -> Result<T, AccountError>,
    then: @escaping @MainActor (T) -> Void
  ) {
    guard !busy else { return }
    (busy, problem) = (true, nil)
    Task {
      let end = await call()
      busy = false
      switch end {
      case .success(let got): then(got)
      case .failure(let why) where why.code == "reauth_required":
        let before = step
        step = .reauth {
          step = before
          again()
        }
      case .failure(let why): problem = accessWords(why.code, agent: agent != nil)
      }
    }
  }
}

/// A row that does something.
private struct AccessWay: View {
  let name: LocalizedStringKey
  let icon: Icon
  let destructive: Bool
  let action: () -> Void

  init(
    _ name: LocalizedStringKey, _ icon: Icon, destructive: Bool = false,
    action: @escaping () -> Void
  ) {
    (self.name, self.icon, self.destructive, self.action) = (name, icon, destructive, action)
  }

  var body: some View {
    Button(action: action) {
      HStack(spacing: 12) {
        Glyph(icon, 18).frame(width: 22)
        Text(name)
      }
      .foregroundStyle(destructive ? Tone.destructive : Tone.primaryText)
    }
  }
}

/// What a row offers at its end.
private struct RowAction: View {
  let name: LocalizedStringKey
  let action: () -> Void

  init(_ name: LocalizedStringKey, action: @escaping () -> Void) {
    (self.name, self.action) = (name, action)
  }

  var body: some View {
    Button(action: action) {
      Text(name).type(Typography.label).foregroundStyle(Tone.mutedForeground)
        .frame(minWidth: 44, minHeight: 44).contentShape(.rect)
    }
    // Plain: a tap elsewhere in the row mustn't do it.
    .buttonStyle(.plain)
  }
}

extension Agent {
  fileprivate var said: String { name.isEmpty ? String(localized: "Agent") : name }
}

extension Agent.Machine {
  fileprivate var said: String {
    String(localized: "\(Words.device(name)) · last active \(Words.ago(active))")
  }
}

extension AccessKey {
  fileprivate var said: String { name ?? String(localized: "Unnamed key") }
}

/// What went wrong, in words. `agent`: it was about an agent's key.
private func accessWords(_ code: String, agent: Bool = false) -> String {
  switch code {
  case "too_many_agents":
    String(localized: "You have as many agents as you can have. Remove one first.")
  case "too_many_api_keys" where agent:
    String(localized: "This agent has as many keys as it can have. Revoke one first.")
  case "too_many_api_keys":
    String(localized: "You have as many API keys as you can have. Revoke one first.")
  case "still_in_lists":
    String(
      localized:
        "It couldn’t be taken out of every shared list, so it still has access. Check your connection and try again.")
  case "code_expired": String(localized: "The code expired. Make a new one with Connect.")
  default: String(localized: "That didn’t work. Check your connection and try again.")
  }
}
