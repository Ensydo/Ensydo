import Foundation
#if canImport(FoundationNetworking)
  import FoundationNetworking
#endif
import Testing

@testable import EnsydoKit

/// Android's SyncStreamTest.kt.
@MainActor
struct SyncStreamTests {
  /// Gives each connection the next of `answers`, the last one's again and again.
  private final class Server: @unchecked Sendable {
    private let lock = NSLock()
    private var answers: [[SyncStream.Piece]]
    private(set) var connections = 0
    /// Connections nobody reads any more.
    private(set) var left = 0
    /// Whether a connection stays open after its lines.
    let open: Bool

    init(_ answers: [[SyncStream.Piece]], open: Bool = false) {
      self.answers = answers
      self.open = open
    }

    func connect() -> SyncStream.Connection {
      let pieces = lock.withLock {
        connections += 1
        return answers.count > 1 ? answers.removeFirst() : answers[0]
      }
      return AsyncThrowingStream { out in
        out.onTermination = { _ in self.lock.withLock { self.left += 1 } }
        for piece in pieces { out.yield(piece) }
        if !open { out.finish(throwing: URLError(.networkConnectionLost)) }
      }
    }
  }

  @MainActor private final class Heard {
    var events: [String] = []
    var drops = 0
  }

  private func stream(_ server: Server, _ heard: Heard, _ pauses: [Double]) -> SyncStream {
    SyncStream(
      pauses: pauses, connect: { server.connect() }, onEvent: { heard.events.append($0) },
      onDrop: { heard.drops += 1 })
  }

  private func until(_ what: () -> Bool) async throws {
    for _ in 0..<1000 where !what() { try await Task.sleep(for: .milliseconds(2)) }
    try #require(what())
  }

  private static let ready: [SyncStream.Piece] = [
    .status(200), .line("event: ready"), .line("data: "), .line("retry: 20"), .line(""),
  ]

  @Test func saysEachEventsNameAndConnectsAgainAfterTheServersRetry() async throws {
    let heard = Heard()
    let server = Server([Self.ready + [.line("event: sync"), .line("data: "), .line("")], Self.ready])
    let stream = stream(server, heard, [60])
    stream.start()
    try await until { server.connections >= 2 && heard.events.count >= 3 }
    #expect(heard.events.prefix(3) == ["ready", "sync", "ready"])
    stream.close()
  }

  @Test func failedConnectionsAreTriedAgainWithGrowingPauses() async throws {
    let heard = Heard()
    let server = Server([[.status(502), .line("event: ready"), .line("")]])
    let stream = stream(server, heard, [0.02, 0.03, 0.04])
    stream.start()
    var pauses: [Double] = []
    for n in 1...4 {
      try await until { heard.drops == n && stream.pause != nil }
      pauses.append(try #require(stream.pause))
    }
    #expect(pauses == [0.02, 0.03, 0.04, 0.04])
    // What an error's page says is no event.
    #expect(heard.events == [])
    stream.close()
  }

  @Test func anEndedSessionEndsIt() async throws {
    let heard = Heard()
    let server = Server([[.status(401)]], open: true)
    let stream = stream(server, heard, [0.001])
    stream.start()
    #expect(stream.started)
    try await until { !stream.started }
    try await Task.sleep(for: .milliseconds(30))
    #expect(server.connections == 1)
    #expect(heard.drops == 1)
  }

  @Test func closedItLeavesItsConnectionAndMakesNoOther() async throws {
    let heard = Heard()
    let server = Server([Self.ready], open: true)
    let stream = stream(server, heard, [0.001])
    stream.start()
    try await until { heard.events == ["ready"] }
    stream.close()
    try await until { server.left == 1 }
    try await Task.sleep(for: .milliseconds(30))
    #expect(server.connections == 1)
    // The app closed it itself: that's no drop.
    #expect(heard.drops == 0)
  }

  @Test func blocksEndAtABlankLine() {
    var blocks = SseBlocks()
    #expect(blocks.line("") == nil)
    #expect(blocks.line(": a comment") == nil)
    #expect(blocks.line("event:sync") == nil)
    #expect(blocks.line("retry: 1500") == nil)
    #expect(blocks.line("retry: soon") == nil)
    #expect(blocks.line("") == .init(event: "sync", retry: 1.5))
    #expect(blocks.line("") == nil)
  }

  /// Lines cut anywhere, a character in two parts too.
  @Test func linesArePutTogetherFromPieces() async throws {
    let (lines, out) = SyncStream.Connection.makeStream()
    let reader = LineReader(out)
    let session = URLSession(configuration: .ephemeral)
    let task = session.dataTask(with: try #require(URL(string: "http://127.0.0.1:9")))
    let bytes = Data("event: gr\u{fc}n\r\n\nda".utf8)
    for cut in [bytes.prefix(10), bytes.dropFirst(10)] {
      reader.urlSession(session, dataTask: task, didReceive: Data(cut))
    }
    reader.urlSession(session, task: task, didCompleteWithError: nil)
    var read: [SyncStream.Piece] = []
    for try await line in lines { read.append(line) }
    #expect(read == [.line("event: gr\u{fc}n"), .line("")])
  }
}
