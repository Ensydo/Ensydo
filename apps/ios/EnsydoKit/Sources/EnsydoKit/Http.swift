import Foundation

#if canImport(FoundationNetworking)
  import FoundationNetworking
#endif

/// A request of the core's `server` effect, as it asked for it.
public struct ServerRequest: Sendable {
  public let method: String
  /// Below the server's `/api`.
  public let path: String
  public let headers: [(String, String)]
  public let body: Data?
}

/// Sends the core's requests to the server. Throws when nothing came back (offline, a timeout);
/// a refusal is an answer like any other.
public protocol Transport: Sendable {
  func send(_ request: ServerRequest) async throws -> (status: Int, body: Data)
}

/// Local mode: no server, every request fails as offline.
public struct NoServer: Transport {
  public init() {}
  public func send(_ request: ServerRequest) async throws -> (status: Int, body: Data) {
    throw URLError(.notConnectedToInternet)
  }
}

extension NoServer: FileNet {
  func upload(_: ServerRequest, from _: URL, sent _: @escaping @Sendable (Double) -> Void)
    async throws -> (status: Int, body: Data)
  { throw URLError(.notConnectedToInternet) }

  func download(_: ServerRequest, to _: URL) async throws -> (status: Int, body: Data) {
    throw URLError(.notConnectedToInternet)
  }
}

/// The user's server over HTTPS, with the session's token once there is one.
public final class Http: Transport {
  private let base: String
  private let lock = NSLock()
  private nonisolated(unsafe) var held: String?
  private let session: URLSession

  /// The session's token: none until a sign-in gives it.
  public var token: String? {
    get { lock.withLock { held } }
    set { lock.withLock { held = newValue } }
  }

  /// The server pings its event stream every 25 s: silence for this long means it's dead.
  private static let quiet = 60.0

  public init(server: URL, token: String?) {
    base = server.absoluteString.trimmingCharacters(in: ["/"]) + "/api"
    held = token
    // Nothing of the account on disk outside the store: no cache, no cookies.
    let config = URLSessionConfiguration.ephemeral
    config.timeoutIntervalForRequest = 60
    config.urlCache = nil
    config.httpShouldSetCookies = false
    session = URLSession(configuration: config, delegate: NoRedirects(), delegateQueue: nil)
  }

  public func send(_ request: ServerRequest) async throws -> (status: Int, body: Data) {
    var r = try prepared(request)
    if request.method != "GET" { r.httpBody = request.body }
    let (data, response) = try await session.data(for: r)
    guard let http = response as? HTTPURLResponse else { throw URLError(.badServerResponse) }
    return (http.statusCode, data)
  }

  private func prepared(_ request: ServerRequest) throws -> URLRequest {
    guard let url = URL(string: base + request.path) else { throw URLError(.badURL) }
    var r = URLRequest(url: url)
    r.setValue(Self.app, forHTTPHeaderField: "User-Agent")
    r.httpMethod = request.method
    if let token { r.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
    for (name, value) in request.headers { r.setValue(value, forHTTPHeaderField: name) }
    return r
  }

  /// How this app is named in the list of devices: the server keeps "Browser · iOS" of it, which
  /// no browser is (each says which one it is). No version, no model.
  static let app = "Ensydo (iPhone)"

  /// Opens the server's event stream; it closes when nobody reads it any more.
  func events() -> SyncStream.Connection {
    let url = URL(string: base + "/sync/events")
    let token = token
    return AsyncThrowingStream { out in
      guard let url else { return out.finish(throwing: URLError(.badURL)) }
      var r = URLRequest(url: url)
      r.timeoutInterval = Self.quiet
      r.setValue("text/event-stream", forHTTPHeaderField: "Accept")
      r.setValue(Self.app, forHTTPHeaderField: "User-Agent")
      if let token { r.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
      let config = URLSessionConfiguration.ephemeral
      config.timeoutIntervalForRequest = Self.quiet
      config.urlCache = nil
      config.httpShouldSetCookies = false
      // Its own session: the delegate is one connection's.
      let session = URLSession(configuration: config, delegate: LineReader(out), delegateQueue: nil)
      let task = session.dataTask(with: r)
      out.onTermination = { _ in
        task.cancel()
        session.finishTasksAndInvalidate()
      }
      task.resume()
    }
  }
}

/// A redirect is handed back as it is: the token never follows one to another host.
private class NoRedirects: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
  func urlSession(
    _ session: URLSession, task: URLSessionTask,
    willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
    completionHandler: @escaping @Sendable (URLRequest?) -> Void
  ) { completionHandler(nil) }
}

extension Http: FileNet {
  func upload(
    _ request: ServerRequest, from file: URL, sent: @escaping @Sendable (Double) -> Void
  ) async throws -> (status: Int, body: Data) {
    let (data, response) = try await session.upload(
      for: prepared(request), fromFile: file, delegate: Sending(sent))
    guard let http = response as? HTTPURLResponse else { throw URLError(.badServerResponse) }
    return (http.statusCode, data)
  }

  func download(_ request: ServerRequest, to file: URL) async throws -> (status: Int, body: Data) {
    let (got, response) = try await session.download(for: prepared(request))
    defer { try? FileManager.default.removeItem(at: got) }
    guard let http = response as? HTTPURLResponse else { throw URLError(.badServerResponse) }
    do {
      // Why it was refused, which is short.
      guard (200..<300).contains(http.statusCode) else {
        return (http.statusCode, try Data(contentsOf: got))
      }
      try? FileManager.default.removeItem(at: file)
      try FileManager.default.moveItem(at: got, to: file)
    } catch { throw LocalFileError() }
    return (http.statusCode, Data())
  }
}

/// How much of a file went up.
private final class Sending: NoRedirects, @unchecked Sendable {
  private let sent: @Sendable (Double) -> Void
  init(_ sent: @escaping @Sendable (Double) -> Void) { self.sent = sent }

  func urlSession(
    _ session: URLSession, task: URLSessionTask, didSendBodyData bytesSent: Int64,
    totalBytesSent: Int64, totalBytesExpectedToSend: Int64
  ) {
    if totalBytesExpectedToSend > 0 {
      sent(min(1, Double(totalBytesSent) / Double(totalBytesExpectedToSend)))
    }
  }
}
