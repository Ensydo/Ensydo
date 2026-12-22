import Foundation
import Testing

@testable import EnsydoKit

/// The web's sync-poll.test.ts and Android's SyncPollTest.kt, for what iOS has of it.
@MainActor
struct SyncPollTests {
  @MainActor private final class Server {
    var ok = true
    var syncs = 0
    /// Holds the first sync until it's opened.
    var gate: AsyncStream<Void>?

    func sync() async -> Bool {
      syncs += 1
      if let gate {
        self.gate = nil
        for await _ in gate {}
      }
      return ok
    }
  }

  private func poll(_ server: Server, _ pauses: [Double] = SyncPoll.usual, random: Double = 0.5)
    -> SyncPoll
  { SyncPoll(pauses: pauses, sync: server.sync, random: { random }) }

  private func until(_ what: () -> Bool) async throws {
    for _ in 0..<1000 where !what() { try await Task.sleep(for: .milliseconds(2)) }
    try #require(what())
  }

  @Test func aFailedSyncIsTriedAgainWithAGrowingPauseUntilOneWorks() async throws {
    let server = Server()
    server.ok = false
    let poll = poll(server, [0.02, 0.03, 0.04])
    poll.run()
    var pauses: [Double] = []
    for n in 1...4 {
      try await until { server.syncs == n && poll.pause != nil }
      pauses.append(try #require(poll.pause))
    }
    // Capped at the last step.
    #expect(pauses == [0.02, 0.03, 0.04, 0.04])
    server.ok = true
    try await until { server.syncs == 5 && poll.pause != nil }
    // Then the polls' own pause, which has grown meanwhile (as on Android).
    #expect(poll.pause == 0.04)
    poll.stop()
    #expect(poll.pause == nil)
  }

  @Test func offScreenItOnlyTriesAFailedSyncAgain() async throws {
    let server = Server()
    let poll = poll(server)
    poll.run()
    try await until { poll.pause == 30 }
    poll.show(false)
    #expect(poll.pause == nil)
    // Shown again: it catches up at once.
    poll.show(true)
    try await until { server.syncs == 2 && poll.pause == 30 }
    poll.show(false)
    server.ok = false
    poll.run()
    try await until { server.syncs == 3 && poll.pause == 30 }
    poll.stop()
  }

  @Test func aSyncAskedForWhileOneRunsFollowsItOnce() async throws {
    let server = Server()
    let (gate, open) = AsyncStream.makeStream(of: Void.self)
    server.gate = gate
    let poll = poll(server)
    poll.run()
    try await until { server.syncs == 1 }
    poll.run()
    poll.run()
    open.finish()
    try await until { poll.pause != nil }
    #expect(server.syncs == 2)
    poll.stop()
  }

  @Test func thePausesAreSpreadByHalfEitherWay() async throws {
    let poll = poll(Server(), random: 0)
    poll.run()
    try await until { poll.pause != nil }
    #expect(poll.pause == 15)
    poll.stop()
  }
}
