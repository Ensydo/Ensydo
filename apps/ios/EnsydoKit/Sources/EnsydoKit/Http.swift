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
  /// It goes without the account's login.
  public var anonymous = false
  /// Another server than the account's, by its origin: never with the account's login.
  public var server: String?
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

  /// A session lives on by itself until it's told that no more comes.
  deinit { session.finishTasksAndInvalidate() }

  /// https to any server; plain http only to this phone or its own network, a self-hosted server at
  /// home: over the internet anyone on the way could read the login (Android's `serverConnection`).
  /// iOS looks names up by itself, so of names only those count that aren't the internet's.
  public static func allowed(_ server: URL) -> Bool {
    if server.scheme?.lowercased() == "https" { return true }
    guard server.scheme?.lowercased() == "http",
      let host = server.host(percentEncoded: false)?.lowercased()
        .trimmingCharacters(in: ["[", "]"]), !host.isEmpty
    else { return false }
    if let a = bytes(host, AF_INET, 4) {
      return switch (a[0], a[1]) {
      case (127, _), (10, _), (172, 16...31), (192, 168), (169, 254), (100, 64...127): true
      default: false
      }
    }
    // fe80::1%en0: the link it's on isn't part of the address.
    if let a = bytes(String(host.prefix { $0 != "%" }), AF_INET6, 16) {
      return a[0] & 0xfe == 0xfc || (a[0] == 0xfe && a[1] & 0xc0 == 0x80)
        || a == [UInt8](repeating: 0, count: 15) + [1]
    }
    if host.hasSuffix(".local") { return true }
    // One word is a name of the own network. A number isn't one: 134744072 is 8.8.8.8 too.
    return !host.contains(".") && !host.contains(":") && host.first?.isLetter == true
  }

  private static func bytes(_ host: String, _ family: Int32, _ count: Int) -> [UInt8]? {
    var out = [UInt8](repeating: 0, count: count)
    return inet_pton(family, host, &out) == 1 ? out : nil
  }

  public func send(_ request: ServerRequest) async throws -> (status: Int, body: Data) {
    var r = try prepared(request)
    if request.method != "GET" { r.httpBody = request.body }
    let probe = base.contains(":8081")
    let from = SyncPoll.clock()
    if probe { print("PROBE \(from) ask \(request.method) \(request.path)") }
    do {
      let (data, response) = try await session.data(for: r)
      guard let http = response as? HTTPURLResponse else { throw URLError(.badServerResponse) }
      if probe { print("PROBE \(SyncPoll.clock()) \(http.statusCode) \(request.method) \(request.path) since \(from)") }
      return (http.statusCode, data)
    } catch {
      if probe { print("PROBE \(SyncPoll.clock()) ERROR \(error) \(request.path) since \(from)") }
      throw error
    }
  }

  func prepared(_ request: ServerRequest) throws -> URLRequest {
    guard let url = URL(string: base + request.path), Self.allowed(url) else {
      throw URLError(.badURL)
    }
    var r = URLRequest(url: url)
    r.setValue(Self.app, forHTTPHeaderField: "User-Agent")
    r.httpMethod = request.method
    if let token, !request.anonymous, request.server == nil {
      r.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
    }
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
      guard let url, Self.allowed(url) else { return out.finish(throwing: URLError(.badURL)) }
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
class NoRedirects: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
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
