import Foundation

#if canImport(FoundationNetworking)
  import FoundationNetworking
#endif

/// The server's event stream (`GET /api/sync/events`, server-sent events), as Android's
/// core/SyncStream.kt: `sync` when another device pushed something this account can see, `ping`
/// every 25 s, `ready` on connecting. Reconnected as EventSource does: after the server's `retry:`
/// once a stream worked, else with growing pauses. One that goes quiet is dropped by the request's
/// timeout; a 401 (the session was ended) ends it.
@MainActor
final class SyncStream {
  /// What a connection gives: its status, then its lines. It throws when it fails or goes quiet.
  enum Piece: Sendable, Equatable {
    case status(Int)
    case line(String)
  }
  typealias Connection = AsyncThrowingStream<Piece, any Error>

  /// Pauses before connecting again after a connection that failed, in seconds.
  static let usual = [1.0, 2, 5, 10, 30]

  private let connect: @Sendable () -> Connection
  private let pauses: [Double]
  private let onEvent: (String) -> Void
  private let onDrop: () -> Void
  private var task: Task<Void, Never>?
  /// The pause that's running, for tests.
  private(set) var pause: Double?

  init(
    pauses: [Double] = SyncStream.usual, connect: @escaping @Sendable () -> Connection,
    onEvent: @escaping (String) -> Void, onDrop: @escaping () -> Void
  ) {
    self.pauses = pauses
    self.connect = connect
    self.onEvent = onEvent
    self.onDrop = onDrop
  }

  /// Whether a connection is kept up.
  var started: Bool { task != nil }

  /// Connects, and connects again until `close` or a 401; anew when it's already up.
  func start() {
    close()
    task = Task { [weak self] in await self?.loop() }
  }

  func close() {
    // Cancelling ends the connection too: nobody reads it any more.
    task?.cancel()
    task = nil
    pause = nil
  }

  private func loop() async {
    var failures = 0
    var retry: Double?
    while !Task.isCancelled {
      var blocks = SseBlocks()
      do {
        reading: for try await piece in connect() {
          if Task.isCancelled { return }
          switch piece {
          case .status(401):
            task = nil
            onDrop()
            return
          case .status(let status):
            if !(200..<300).contains(status) { break reading }
          case .line(let line):
            guard let block = blocks.line(line) else { continue }
            retry = block.retry ?? retry
            failures = 0
            if let event = block.event { onEvent(event) }
          }
        }
      } catch {}
      if Task.isCancelled { return }
      onDrop()
      let wait = failures == 0 ? retry ?? pauses[0] : pauses[min(failures, pauses.count - 1)]
      failures += 1
      pause = wait
      try? await Task.sleep(for: .seconds(wait))
      if Task.isCancelled { return }
      pause = nil
    }
  }
}

/// Gathers a server-sent event stream's lines into blocks (a blank line ends one).
struct SseBlocks {
  struct Block: Equatable {
    var event: String?
    /// The server's `retry:`, in seconds.
    var retry: Double?
  }
  private var open: Block?

  /// The block a blank line ends, else nil.
  mutating func line(_ line: String) -> Block? {
    if line.isEmpty {
      defer { open = nil }
      return open
    }
    var block = open ?? Block()
    if let colon = line.firstIndex(of: ":"), colon != line.startIndex {
      var value = line[line.index(after: colon)...]
      if value.first == " " { value.removeFirst() }
      switch line[..<colon] {
      case "event": block.event = String(value)
      case "retry": if let ms = Double(value), ms > 0 { block.retry = ms / 1000 }
      default: break
      }
    }
    open = block
    return nil
  }
}

/// One connection's bytes as lines. (`URLSession.bytes` isn't there on Linux, where the tests run.)
final class LineReader: NSObject, URLSessionDataDelegate, @unchecked Sendable {
  private let out: SyncStream.Connection.Continuation
  /// On the session's queue only.
  private var rest = Data()

  init(_ out: SyncStream.Connection.Continuation) { self.out = out }

  /// A redirect is handed back as it is: the token never follows one to another host.
  func urlSession(
    _ session: URLSession, task: URLSessionTask,
    willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
    completionHandler: @escaping @Sendable (URLRequest?) -> Void
  ) { completionHandler(nil) }

  func urlSession(
    _ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse,
    completionHandler: @escaping @Sendable (URLSession.ResponseDisposition) -> Void
  ) {
    let status = (response as? HTTPURLResponse)?.statusCode ?? 0
    // A page some proxy put there instead is no stream.
    let stream = response.mimeType?.lowercased() == "text/event-stream"
    out.yield(.status(status == 200 && !stream ? 0 : status))
    completionHandler(.allow)
  }

  func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
    rest.append(data)
    while let end = rest.firstIndex(of: UInt8(ascii: "\n")) {
      var line = rest[rest.startIndex..<end]
      if line.last == UInt8(ascii: "\r") { line.removeLast() }
      out.yield(.line(String(decoding: line, as: UTF8.self)))
      rest = Data(rest[rest.index(after: end)...])
    }
  }

  func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: (any Error)?) {
    out.finish(throwing: error)
  }
}
