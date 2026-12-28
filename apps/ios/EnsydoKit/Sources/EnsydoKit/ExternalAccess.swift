import Foundation
import Observation

// Settings › API keys & agents: the user's keys, their agents and each agent's keys. The core has
// all of it (features/access.rs); this keeps what the page shows and the commands to run elsewhere.

public struct AccessKey: Decodable, Hashable, Sendable, Identifiable {
  public let id: String
  /// Nil when it has none, or it can't be read here.
  public let name: String?
  public let created: Devices.Ago?
  public let usedEver: Bool
  public let used: Devices.Ago?
}

public struct Agent: Decodable, Hashable, Sendable, Identifiable {
  /// A machine it's logged in on.
  public struct Machine: Decodable, Hashable, Sendable, Identifiable {
    public let id: String
    public let name: Devices.Name
    public let active: Devices.Ago?
  }
  public let id: String
  /// Empty: the app words it.
  public let name: String
  public let sessions: [Machine]
  /// A code waits to be used.
  public let pairingExpiresAt: String?
}

/// What a machine runs to log in. Shown once, kept in no log.
public struct AccessSecret: Hashable, Sendable, CustomStringConvertible, CustomReflectable {
  /// The user's: the command with the key in it. An agent's: the key alone.
  public let text: String
  /// The command for an agent's key, which that machine has among its secrets.
  public let login: String?
  public var description: String { "AccessSecret(…)" }
  public var customMirror: Mirror { Mirror(self, children: [:]) }
}

/// An agent's code on the screen, until it's used or runs out.
public struct AgentPairing: Hashable, Sendable, CustomStringConvertible, CustomReflectable {
  public let agent: String
  public let command: String
  public let expires: Date
  /// Where the agent was logged in before.
  let before: Set<String>
  public var description: String { "AgentPairing(…)" }
  public var customMirror: Mirror { Mirror(self, children: [:]) }
}

// @feature:settings.agents
// @feature:settings.agent-keys
// @feature:settings.api-keys
@MainActor @Observable public final class ExternalAccess {
  /// Nil until they're here.
  public private(set) var agents: [Agent]?
  public private(set) var keys: [AccessKey]?
  public private(set) var agentKeys: [String: [AccessKey]] = [:]
  public private(set) var agentsFailed = false
  public private(set) var keysFailed = false
  public private(set) var agentKeysFailed: Set<String> = []

  @ObservationIgnored private let sharing: Sharing
  @ObservationIgnored private let server: String
  @ObservationIgnored private let email: String?

  public convenience init(_ session: Session) {
    self.init(session.sharing, server: session.server, email: session.email)
  }

  init(_ sharing: Sharing, server: URL?, email: String?) {
    self.sharing = sharing
    self.server = (server?.absoluteString ?? "").trimmingCharacters(in: ["/"])
    self.email = email
  }

  public func load() async {
    async let agents: Void = loadAgents()
    async let keys: Void = loadKeys()
    _ = await (agents, keys)
  }

  public func loadAgents() async {
    let end = await ask("agents")
    let read = Self.read(end["agents"], as: [Agent].self)
    if let read { agents = read }
    agentsFailed = read == nil
  }

  /// The user's keys, or those of this agent.
  public func loadKeys(of agent: String? = nil) async {
    let read = Self.read(
      await ask(agent == nil ? "apiKeys" : "agentKeys", agent)["keys"], as: [AccessKey].self)
    if let agent {
      if let read { agentKeys[agent] = read }
      if read == nil { agentKeysFailed.insert(agent) } else { agentKeysFailed.remove(agent) }
    } else {
      if let read { keys = read }
      keysFailed = read == nil
    }
  }

  // Each change answers what went wrong, in the core's word for it: `reauth_required` when the
  // password is to be asked first.

  public func makeKey(_ name: String, for agent: String? = nil) async
    -> Result<AccessSecret, AccountError>
  {
    let end = await ask(
      agent == nil ? "addApiKey" : "addAgentKey", agent,
      agent == nil ? ["name": .string(name)] : ["name": .string(name), "email": JSON(email)])
    guard end["outcome"] == "keyAdded", let key = end["key"]?.string else { return .failure(why(end)) }
    // Shown at once: it's nowhere else, and the rows can wait.
    Task { await loadKeys(of: agent) }
    return .success(
      agent == nil
        ? AccessSecret(text: "ensydo login \(server) --key \(key)", login: nil)
        : AccessSecret(text: key, login: "ensydo login \(server) --key -"))
  }

  /// What uses the key is logged out at once.
  public func revokeKey(_ id: String, of agent: String? = nil) async -> String? {
    let end = await ask(agent == nil ? "revokeApiKey" : "revokeAgentKey", agent, ["id": .string(id)])
    await loadKeys(of: agent)
    // Its machines are logged out with it.
    if agent != nil { await loadAgents() }
    return done(end)
  }

  /// Its id: it's connected next.
  public func addAgent(_ name: String) async -> Result<String, AccountError> {
    let end = await ask("addAgent", nil, ["name": .string(Self.trimmed(name))])
    guard end["outcome"] == "agentAdded", let id = end["id"]?.string else { return .failure(why(end)) }
    await loadAgents()
    return .success(id)
  }

  public func renameAgent(_ id: String, _ name: String) async -> String? {
    await change("renameAgent", id, ["name": .string(Self.trimmed(name))])
  }

  /// From one machine, or from all of them.
  public func logOutAgent(_ id: String, from machine: String? = nil) async -> String? {
    await change("signOutAgent", id, machine.map { ["session": .string($0)] } ?? [:])
  }

  public func removeAgent(_ id: String) async -> String? { await change("removeAgent", id) }

  /// A new code for the agent; one still open stops working.
  public func connect(_ id: String) async -> Result<AgentPairing, AccountError> {
    let before = agents?.first { $0.id == id }?.sessions.map(\.id) ?? []
    let end = await ask("connectAgent", id, ["email": JSON(email)])
    guard end["outcome"] == "paired", let code = end["code"]?.string else { return .failure(why(end)) }
    return .success(
      AgentPairing(
        agent: id, command: "ensydo login \(server) --agent \(code)",
        expires: end["expiresAt"]?.string.flatMap(Self.time) ?? Date(timeIntervalSinceNow: 600),
        before: Set(before)))
  }

  /// Waits for the agent to use its code: false when it ran out, or nobody waits anymore.
  public func paired(_ pairing: AgentPairing, every: Duration = .seconds(3)) async -> Bool {
    while true {
      do { try await Task.sleep(for: every) } catch { return false }
      await loadAgents()
      if Task.isCancelled { return false }
      let agent = agents?.first { $0.id == pairing.agent }
      // Used up, and on a machine it wasn't on.
      if let agent, agent.pairingExpiresAt == nil,
        agent.sessions.contains(where: { !pairing.before.contains($0.id) })
      {
        return true
      }
      if pairing.expires < .now { return false }
    }
  }

  /// The code on the screen is closed: nobody can use it anymore.
  public func cancel(_ pairing: AgentPairing) async {
    _ = await ask("cancelPairing", pairing.agent)
    await loadAgents()
  }

  private func change(_ event: String, _ agent: String, _ rest: [String: JSON] = [:]) async
    -> String?
  {
    let end = await ask(event, agent, rest)
    await loadAgents()
    return done(end)
  }

  private func ask(_ event: String, _ agent: String? = nil, _ rest: [String: JSON] = [:]) async
    -> JSON
  {
    await sharing.ask(event, agent.map { ["agent": .string($0)] } ?? [:], rest, of: "access")
  }

  /// The keyboard's suggestions leave a space behind them.
  private static func trimmed(_ name: String) -> String {
    name.trimmingCharacters(in: .whitespacesAndNewlines)
  }

  private func why(_ end: JSON) -> AccountError { AccountError(end["code"]?.string ?? "failed") }

  private func done(_ end: JSON) -> String? { end["outcome"] == "done" ? nil : why(end).code }

  private static func read<T: Decodable>(_ json: JSON?, as: T.Type) -> T? {
    json.flatMap { try? JSONDecoder().decode(T.self, from: Data($0.text.utf8)) }
  }

  /// The server's times have their milliseconds.
  static func time(_ iso: String) -> Date? {
    (try? Date(iso, strategy: .iso8601.year().month().day().time(includingFractionalSeconds: true)))
      ?? (try? Date(iso, strategy: .iso8601))
  }
}
