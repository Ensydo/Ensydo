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
  { SyncPoll(pauses: pauses, sync: server.sync, random: { random }, now: { 0 }) }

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

  @MainActor private final class Time {
    var now = 1000.0
    var reconnects = 0
  }

  private func live(_ server: Server, _ time: Time, random: Double = 0.5) -> SyncPoll {
    SyncPoll(
      sync: server.sync, reconnect: { time.reconnects += 1 }, random: { random }, now: { time.now })
  }

  @Test func whileTheStreamIsUpNothingIsPolled() async throws {
    let (server, time) = (Server(), Time())
    let poll = live(server, time)
    poll.run()
    try await until { poll.pause == 30 }
    // Connected: one sync for what was pushed before, then only the watch for silence.
    poll.heard("ready")
    try await until { server.syncs == 2 && poll.pause == 60 }
    time.now += 25
    poll.heard("ping")
    #expect(poll.pause == 60)
    poll.heard("sync")
    try await until { server.syncs == 3 && poll.pause == 60 }
    poll.down()
    #expect(!poll.live)
    #expect(poll.pause == 30)
    poll.stop()
  }

  @Test func anEventWhileASyncRunsGetsOneOfItsOwn() async throws {
    let (server, time) = (Server(), Time())
    let (gate, open) = AsyncStream.makeStream(of: Void.self)
    server.gate = gate
    let poll = live(server, time)
    poll.heard("ready")
    try await until { server.syncs == 1 }
    poll.heard("sync")
    open.finish()
    try await until { server.syncs == 2 && poll.pause == 60 }
    poll.stop()
  }

  @Test func afterAShortCutItCatchesUpAtARandomMoment() async throws {
    let (server, time) = (Server(), Time())
    let poll = live(server, time)
    poll.heard("ready")
    try await until { server.syncs == 1 && poll.pause == 60 }
    poll.down()
    time.now += 10
    poll.heard("ready")
    #expect(poll.pause == 15)
    #expect(server.syncs == 1)
    // Something new needn't wait for it, and is the catch-up too.
    poll.heard("sync")
    try await until { server.syncs == 2 && poll.pause == 60 }
    // A long cut is caught up with at once.
    poll.down()
    time.now += 200
    poll.heard("ready")
    try await until { server.syncs == 3 }
    poll.stop()
  }

  @Test func aStreamGoneQuietIsConnectedAnew() async throws {
    let (server, time) = (Server(), Time())
    let poll = live(server, time)
    poll.heard("ready")
    try await until { server.syncs == 1 && poll.pause == 60 }
    poll.online()
    try await until { server.syncs == 2 && poll.pause == 60 }
    #expect(time.reconnects == 0)
    time.now += 61
    poll.online()
    #expect(time.reconnects == 1)
    #expect(!poll.live)
    try await until { server.syncs == 3 && poll.pause == 30 }
    poll.stop()
  }

  // One failed sync while the stream stays up: the server's pings (every 25 s) come before every
  // pause ends. A change waited on the phone until the next edit (8nq2R9Xq).
  // @feature:sync.live
  @Test func theStreamsPingsDontPutARetryOffHoweverLongThePause() async throws {
    let (server, time) = (Server(), Time())
    server.ok = false
    // The longest pauses: 45 s, 90 s, 180 s.
    let poll = live(server, time, random: 1)
    poll.heard("ready")
    var ping = time.now + 25
    for (n, pause) in SyncPoll.usual.enumerated() {
      try await until { server.syncs == n + 1 && poll.pause == pause * 1.5 }
      let due = time.now + pause * 1.5
      while ping < due {
        time.now = ping
        poll.heard("ping")
        try #require(poll.pause == due - ping)
        ping += 25
      }
      #expect(server.syncs == n + 1)
      time.now = due
      poll.heard("ping")
    }
    try await until { server.syncs == 4 && poll.pause == 180 }
    poll.stop()
  }

  // Neither does what else asks for the timer anew: the stream dropping and coming back, whose
  // catch-up may be later than the retry, and the app leaving the screen.
  @Test func nothingElsePutsARetryOffEither() async throws {
    let (server, time) = (Server(), Time())
    server.ok = false
    let poll = live(server, time)
    poll.heard("ready")
    try await until { server.syncs == 1 && poll.pause == 30 }
    time.now += 20
    poll.down()
    #expect(poll.pause == 10)
    poll.heard("ready")
    #expect(poll.pause == 10)
    poll.down()
    poll.heard("ready")
    #expect(poll.pause == 10)
    poll.show(false)
    #expect(poll.pause == 10)
    time.now += 10
    poll.heard("ping")
    // It's the catch-up as well: none follows it.
    try await until { server.syncs == 2 && poll.pause == 60 }
    poll.stop()
  }

  // A catch-up that's due sooner doesn't wait for the retry.
  @Test func aCatchUpBeforeTheRetryRunsFirst() async throws {
    let (server, time) = (Server(), Time())
    server.ok = false
    let poll = live(server, time)
    poll.heard("ready")
    try await until { server.syncs == 1 && poll.pause == 30 }
    poll.down()
    time.now += 5
    poll.heard("ready")
    #expect(poll.pause == 15)
    poll.stop()
  }

  // Back online the stream connects again too, and its catch-up doesn't put the quick retry off.
  @Test func aQuickRetryBeforeTheCatchUpRunsFirst() async throws {
    let (server, time) = (Server(), Time())
    let poll = live(server, time, random: 0.75)
    poll.heard("ready")
    try await until { server.syncs == 1 && poll.pause == 60 }
    poll.down()
    server.ok = false
    poll.online()
    try await until { server.syncs == 2 && poll.pause == 3.75 }
    poll.heard("ready")
    #expect(poll.pause == 3.75)
    poll.stop()
  }

  // @feature:sync.live
  @Test func backOnlineAFailedSyncIsSoonTriedAgainForAWhileThenWithTheUsualPauses() async throws {
    let (server, time) = (Server(), Time())
    let poll = live(server, time)
    poll.heard("ready")
    try await until { server.syncs == 1 && poll.pause == 60 }
    server.ok = false
    poll.online()
    // Every 3 s, for 30 s.
    for n in 2...11 {
      try await until { server.syncs == n && poll.pause == 3 }
      time.now += 3
      poll.heard("ping")
    }
    // The server is down for long: no more of the quick ones, and the usual pauses from the first.
    try await until { server.syncs == 12 && poll.pause == 30 }
    // Coming on screen isn't coming back online.
    time.now += 5
    poll.show(true)
    try await until { server.syncs == 13 && poll.pause == 60 }
    time.now += 5
    poll.show(true)
    try await until { server.syncs == 14 && poll.pause == 120 }
    // Coming back online is: quick ones again, then the first of the usual pauses.
    poll.online()
    try await until { server.syncs == 15 && poll.pause == 3 }
    time.now += SyncPoll.onlineFor
    poll.show(true)
    try await until { server.syncs == 16 && poll.pause == 30 }
    poll.stop()
  }
}
