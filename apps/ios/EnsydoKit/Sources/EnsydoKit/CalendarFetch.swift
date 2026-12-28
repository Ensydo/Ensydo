import Foundation

#if canImport(FoundationNetworking)
  import FoundationNetworking
#endif

/// Gets one address for `CalendarFetch`, redirects handed back as they are.
public protocol CalendarNet: Sendable {
  /// Within `time` seconds. Throws a `CalendarFetch.Failure`, or anything (read as unreachable).
  func get(_ request: CalendarFetch.Request, within time: Double) async throws -> CalendarFetch.Hop
}

/// A calendar's file fetched by its link, for the core's `calendar` effect: what
/// `packages/kernel/src/shell/calendar-fetch.ts` and Android's core/CalendarFetch.kt do, with the
/// same limits and codes. Straight from where it's hosted, never through the Ensydo server. The
/// link opens the calendar and the file says what's in it: neither is ever logged.
public enum CalendarFetch {
  /// The largest file taken, decompressed.
  static let most = 10 * 1024 * 1024
  /// Seconds for the whole fetch, redirects included.
  static let time = 20.0
  static let redirects = 5

  public struct Request: Sendable, Equatable {
    /// Without the link's credentials.
    public let url: URL
    public let headers: [String: String]
  }

  /// One answer of the host.
  public struct Hop: Sendable {
    public let status: Int
    /// By their names in small letters.
    public let headers: [String: String]
    /// Decompressed; read only of a 200.
    public let body: Data

    public init(status: Int, headers: [String: String], body: Data) {
      self.status = status
      self.headers = headers
      self.body = body
    }
  }

  public enum Failure: Error, Equatable {
    /// This device has no network.
    case offline
    /// One of the codes `calendarError` words, never the link or what the host said.
    case code(String)
  }

  enum Result: Equatable {
    /// 200, or 304 without a body: it's as it was.
    case fetched(status: Int, etag: String?, modified: String?, body: Data)
    /// With the host's status when it refused.
    case failed(String, status: Int? = nil)
    case offline
  }

  static func fetch(
    _ raw: String, etag: String?, modified: String?, over net: any CalendarNet,
    clock: () -> Double = { Date().timeIntervalSinceReferenceDate }
  ) async -> Result {
    guard var url = link(raw) else { return .failed("invalid_url") }
    let end = clock() + time
    do {
      for _ in 0...redirects {
        let left = end - clock()
        if left <= 0 { return .failed("timeout") }
        guard let request = request(url, etag: etag, modified: modified) else {
          return .failed("unreachable")
        }
        let hop = try await net.get(request, within: left)
        let (tag, changed) = (hop.headers["etag"], hop.headers["last-modified"])
        switch hop.status {
        case 200:
          if hop.body.count > most { return .failed("too_large") }
          return .fetched(status: 200, etag: tag, modified: changed, body: text(hop.body))
        case 304: return .fetched(status: 304, etag: tag, modified: changed, body: Data())
        case 300..<400:
          guard let next = hop.headers["location"].flatMap({ redirect(url, to: $0) }) else {
            return .failed("upstream", status: hop.status)
          }
          url = next
        default: return .failed("upstream", status: hop.status)
        }
      }
      return .failed("too_many_redirects")
    } catch Failure.offline {
      return .offline
    } catch Failure.code(let code) {
      return .failed(code)
    } catch {
      return .failed(clock() >= end ? "timeout" : "unreachable")
    }
  }

  /// A link as the user pasted it: `webcal://` means `https://`, and only http(s) with a host is one.
  static func link(_ raw: String) -> URL? {
    var text = raw.trimmingCharacters(in: .whitespacesAndNewlines)
    text.removeAll { $0.isNewline || $0 == "\t" }
    guard let colon = text.range(of: "://") else { return nil }
    let scheme: String
    switch text[..<colon.lowerBound].lowercased() {
    case "http": scheme = "http"
    case "https", "webcal", "webcals": scheme = "https"
    default: return nil
    }
    let rest = text[colon.upperBound...].replacingOccurrences(of: "\\", with: "/")
    let end = rest.firstIndex { "/?#".contains($0) } ?? rest.endIndex
    let place = rest[..<end]
    // The host by itself: read together with a path, its letters would have that encoded twice.
    let host = place.lastIndex(of: "@").map { place.index(after: $0) } ?? place.startIndex
    guard let read = URLComponents(string: "\(scheme)://\(place[host...])"),
      let name = read.encodedHost, !name.isEmpty
    else { return nil }
    let port = read.port.map { ":\($0)" } ?? ""
    let path = rest[end...].prefix { $0 != "#" }
    return URL(
      string: "\(scheme)://\(loose(String(place[..<host])))\(name)\(port)"
        + (path.hasPrefix("/") ? "" : "/") + loose(String(path)))
  }

  /// What an address can't hold, percent-encoded, as browsers do; `%2F` stays as it is.
  private static func loose(_ text: String) -> String {
    let bytes = Array(text.utf8)
    let plain = Set(
      "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~:/?#[]@!$&'()*+,;=".utf8)
    func hex(_ at: Int) -> Bool { at < bytes.count && Character(UnicodeScalar(bytes[at])).isHexDigit }
    return bytes.indices.map { at in
      let byte = bytes[at]
      return plain.contains(byte) || (byte == UInt8(ascii: "%") && hex(at + 1) && hex(at + 2))
        ? String(UnicodeScalar(byte)) : String(format: "%%%02X", Int(byte))
    }.joined()
  }

  /// The link's credentials go along to a place named without its host, never to another host.
  private static func redirect(_ from: URL, to place: String) -> URL? {
    let place = place.trimmingCharacters(in: .whitespacesAndNewlines)
      .replacingOccurrences(of: "\\", with: "/")
    return URL(string: loose(place), relativeTo: from).flatMap { link($0.absoluteString) }
  }

  /// Nil for credentials that aren't readable.
  static func request(_ url: URL, etag: String?, modified: String?) -> Request? {
    guard var parts = URLComponents(url: url, resolvingAgainstBaseURL: true) else { return nil }
    var headers = [
      "accept": "text/calendar, */*;q=0.5", "user-agent": "ensydo-calendar/1 (+https://ensydo.com)",
    ]
    if let etag, !etag.isEmpty { headers["if-none-match"] = etag }
    if let modified, !modified.isEmpty { headers["if-modified-since"] = modified }
    let (user, password) = (parts.percentEncodedUser ?? "", parts.percentEncodedPassword ?? "")
    if !user.isEmpty || !password.isEmpty {
      guard let user = user.removingPercentEncoding, let password = password.removingPercentEncoding
      else { return nil }
      headers["authorization"] = "Basic " + Data("\(user):\(password)".utf8).base64EncodedString()
    }
    parts.percentEncodedUser = nil
    parts.percentEncodedPassword = nil
    return parts.url.map { Request(url: $0, headers: headers) }
  }

  /// UTF-8 whatever came: what isn't is replaced, and a mark at the start left out.
  private static func text(_ body: Data) -> Data {
    let mark: [UInt8] = [0xEF, 0xBB, 0xBF]
    let start = body.starts(with: mark) ? body.dropFirst(mark.count) : body
    return Data(String(decoding: start, as: UTF8.self).utf8)
  }

  /// The core's `Fetched` or `FetchFailed`; nil when offline, which isn't the calendar's fault.
  static func answer(_ result: Result) -> (JSON, Data)? {
    func text(_ value: String?) -> JSON { value.map(JSON.string) ?? .null }
    switch result {
    case .offline: return nil
    case .fetched(let status, let etag, let modified, let body):
      return (
        [
          "answer": "fetched", "status": .int(Int64(status)), "etag": text(etag),
          "lastModified": text(modified), "body": ["$bytes": [0, .int(Int64(body.count))]],
        ], body
      )
    case .failed(let code, let status):
      return (
        [
          "answer": "fetchFailed", "error": .string(code),
          "upstreamStatus": status.map { .int(Int64($0)) } ?? .null,
        ], Data()
      )
    }
  }
}

/// The phone's own HTTP: nothing kept, no cookies, certificates checked as always.
public struct CalendarHttp: CalendarNet {
  public init() {}

  public func get(_ request: CalendarFetch.Request, within time: Double) async throws
    -> CalendarFetch.Hop
  {
    let config = URLSessionConfiguration.ephemeral
    config.urlCache = nil
    config.httpCookieStorage = nil
    config.httpShouldSetCookies = false
    config.urlCredentialStorage = nil
    config.timeoutIntervalForRequest = time
    config.timeoutIntervalForResource = time
    var r = URLRequest(url: request.url, cachePolicy: .reloadIgnoringLocalCacheData)
    for (name, value) in request.headers { r.setValue(value, forHTTPHeaderField: name) }
    let reader = CalendarReader()
    // Its own session: the delegate is one answer's.
    let session = URLSession(configuration: config, delegate: reader, delegateQueue: nil)
    defer { session.invalidateAndCancel() }
    let task = session.dataTask(with: r)
    // A host that trickles is cut off at the end too, whatever the timeouts above count.
    let watch = Task {
      try await Task.sleep(for: .seconds(time))
      reader.stop(task, "timeout")
    }
    defer { watch.cancel() }
    return try await withCheckedThrowingContinuation { reader.start(task, $0) }
  }
}

private final class CalendarReader: NSObject, URLSessionDataDelegate, @unchecked Sendable {
  private let lock = NSLock()
  private var out: CheckedContinuation<CalendarFetch.Hop, any Error>?
  private var answer: HTTPURLResponse?
  private var body = Data()

  func start(_ task: URLSessionTask, _ out: CheckedContinuation<CalendarFetch.Hop, any Error>) {
    lock.withLock { self.out = out }
    task.resume()
  }

  func stop(_ task: URLSessionTask, _ code: String) {
    end(.failure(CalendarFetch.Failure.code(code)))
    task.cancel()
  }

  private func end(_ result: Swift.Result<CalendarFetch.Hop, any Error>) {
    lock.withLock {
      defer { out = nil }
      return out
    }?.resume(with: result)
  }

  private func hop(_ response: HTTPURLResponse) -> CalendarFetch.Hop {
    let headers = ["etag", "last-modified", "location"].compactMap { name in
      response.value(forHTTPHeaderField: name).map { (name, $0) }
    }
    return .init(
      status: response.statusCode, headers: Dictionary(uniqueKeysWithValues: headers), body: body)
  }

  func urlSession(
    _: URLSession, task _: URLSessionTask, willPerformHTTPRedirection _: HTTPURLResponse,
    newRequest _: URLRequest, completionHandler: @escaping @Sendable (URLRequest?) -> Void
  ) { completionHandler(nil) }

  func urlSession(
    _: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse,
    completionHandler: @escaping @Sendable (URLSession.ResponseDisposition) -> Void
  ) {
    completionHandler(.allow)
    guard let http = response as? HTTPURLResponse else { return stop(dataTask, "unreachable") }
    answer = http
    if http.statusCode != 200 {
      // What a refusal says isn't read.
      end(.success(hop(http)))
      dataTask.cancel()
    } else if http.expectedContentLength > Int64(CalendarFetch.most) {
      stop(dataTask, "too_large")
    }
  }

  func urlSession(_: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
    if body.count + data.count > CalendarFetch.most { return stop(dataTask, "too_large") }
    body.append(data)
  }

  func urlSession(_: URLSession, task _: URLSessionTask, didCompleteWithError error: (any Error)?) {
    if let answer, error == nil { return end(.success(hop(answer))) }
    let failure: CalendarFetch.Failure =
      switch (error as? URLError)?.code {
      case .notConnectedToInternet, .dataNotAllowed, .internationalRoamingOff: .offline
      case .timedOut: .code("timeout")
      #if canImport(Darwin)
        // iOS lets apps ask over https only.
        case .appTransportSecurityRequiresSecureConnection: .code("insecure")
      #endif
      default: .code("unreachable")
      }
    end(.failure(failure))
  }
}
