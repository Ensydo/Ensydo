import Foundation
import Testing

@testable import EnsydoKit

/// What a page of keys and agents does, against a stand-in for the core that answers as told.
@MainActor
struct ExternalAccessTests {
  @MainActor final class Stand {
    var sent: [JSON] = []
    /// What each event ends with, in order; the last one stays.
    var ends: [String: [JSON]] = ["agents": [["outcome": "agents", "agents": []]]]
    var sharing: Sharing!
    var access: ExternalAccess!

    init() {
      sharing = Sharing { [weak self] feature, fields in
        // Rows still being read as the test ends.
        guard let self else { return false }
        sent.append(.object(fields))
        let event = fields["event"]?.string ?? ""
        let end = ends[event]?.first ?? ["outcome": "failed", "code": "unreachable"]
        if ends[event]?.count ?? 0 > 1 { ends[event]?.removeFirst() }
        var call: [String: JSON] = ["call": .string(event)]
        call["agent"] = fields["agent"]
        Task { self.sharing.ended(feature, .object(call), end) }
        return true
      }
      access = ExternalAccess(
        sharing, server: URL(string: "https://tasks.example.com/"), email: "me@example.com")
    }
  }

  private func agent(on machines: [String], waits: Bool = false) -> JSON {
    let sessions = machines.map { id -> JSON in
      ["id": .string(id), "name": ["kind": "cli", "browser": nil, "os": nil], "active": nil]
    }
    return [
      "outcome": "agents",
      "agents": [
        [
          "id": "a1", "name": "Claude", "sessions": .array(sessions),
          "pairingExpiresAt": waits ? "2030-01-01T00:00:00.000Z" : nil,
        ]
      ],
    ]
  }

  // @feature:settings.api-keys
  // @feature:settings.agent-keys
  @Test func aKeyComesWithWhatToRun() async throws {
    let s = Stand()
    s.ends["addApiKey"] = [["outcome": "keyAdded", "id": "k", "key": "secret-1"]]
    s.ends["addAgentKey"] = [["outcome": "keyAdded", "id": "k", "key": "secret-2"]]
    let mine = try await s.access.makeKey("Backup").get()
    #expect(mine.text == "ensydo login https://tasks.example.com --key secret-1")
    #expect(mine.login == nil)
    let agents = try await s.access.makeKey("Cloud", for: "a1").get()
    #expect(agents.text == "secret-2")
    #expect(agents.login == "ensydo login https://tasks.example.com --key -")
    #expect(s.sent.first { $0["event"] == "addAgentKey" }?["email"] == "me@example.com")
    // Not in a log by accident either.
    var dumped = ""
    dump(agents, to: &dumped)
    #expect(!"\(agents) \(String(reflecting: agents)) \(dumped)".contains("secret-2"))
  }

  // @feature:settings.agents
  @Test(.timeLimit(.minutes(1))) func anAgentIsConnectedOnceItIsOnAnotherMachine() async throws {
    let s = Stand()
    s.ends["agents"] = [
      agent(on: ["m1"]), agent(on: ["m1"], waits: true), agent(on: ["m1", "m2"]),
    ]
    s.ends["connectAgent"] = [
      ["outcome": "paired", "code": "ABC", "expiresAt": "2030-01-01T00:00:00.000Z"]
    ]
    await s.access.loadAgents()
    let pairing = try await s.access.connect("a1").get()
    #expect(pairing.command == "ensydo login https://tasks.example.com --agent ABC")
    #expect(!String(reflecting: pairing).contains("ABC"))
    #expect(await s.access.paired(pairing, every: .milliseconds(1)))
    #expect(s.access.agents?.first?.sessions.count == 2)
  }

  @Test(.timeLimit(.minutes(1))) func aCodeRunsOut() async throws {
    let s = Stand()
    s.ends["agents"] = [agent(on: ["m1"])]
    s.ends["connectAgent"] = [
      ["outcome": "paired", "code": "ABC", "expiresAt": "2020-01-01T00:00:00.000Z"]
    ]
    await s.access.loadAgents()
    let pairing = try await s.access.connect("a1").get()
    #expect(!(await s.access.paired(pairing, every: .milliseconds(1))))
  }

  @Test func whatFailsSaysWhyAndKeepsWhatIsShown() async {
    let s = Stand()
    s.ends["agents"] = [agent(on: []), ["outcome": "failed", "code": "unreachable"]]
    await s.access.loadAgents()
    s.ends["addAgent"] = [["outcome": "failed", "code": "reauth_required"]]
    #expect(await s.access.addAgent("Claude") == .failure(AccountError("reauth_required")))
    #expect(await s.access.removeAgent("a1") == "unreachable")
    #expect(s.access.agentsFailed)
    #expect(s.access.agents?.count == 1)
  }

  // @feature:settings.agents
  @Test func aNameGoesWithoutTheKeyboardsSpaces() async {
    let s = Stand()
    s.ends["addAgent"] = [["outcome": "agentAdded", "id": "a1"]]
    s.ends["renameAgent"] = [["outcome": "done"]]
    _ = await s.access.addAgent("Claude ")
    _ = await s.access.renameAgent("a1", " Claudia ")
    #expect(s.sent.compactMap { $0["name"]?.string } == ["Claude", "Claudia"])
  }

  // @feature:settings.api-keys
  @Test(.timeLimit(.minutes(1))) func aKeyIsShownBeforeTheRowsAreHere() async throws {
    let s = Stand()
    s.ends["addApiKey"] = [["outcome": "keyAdded", "id": "k", "key": "secret-1"]]
    let sent = s.sent.count
    _ = try await s.access.makeKey("Backup").get()
    #expect(s.sent.dropFirst(sent).compactMap { $0["event"]?.string } == ["addApiKey"])
  }
}
