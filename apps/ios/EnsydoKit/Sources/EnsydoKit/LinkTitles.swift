import EnsydoCore
import Foundation

#if canImport(FoundationNetworking)
  import FoundationNetworking
#endif

/// Links typed or pasted into a task get their page's title, as Android's LinkTitles.kt: the phone
/// reads each page itself, so no server sees the link and it works without an account. Which links,
/// the title in the page and putting it in are the core's. The website sees the visit: Settings ›
/// Privacy's "Titles for links" stops it on this phone. Neither links nor titles are logged.
// @feature:tasks.link-titles
@MainActor
final class LinkTitles {
  /// The setting, kept on the device by the app; on unless switched off.
  static let key = "link titles"
  static var on: Bool { UserDefaults.standard.object(forKey: key) as? Bool ?? true }

  /// Links of one task that are read at most; the rest stay as they are.
  static let most = 20
  /// Pages read at the same time at most.
  static let atOnce = 4

  private let fetch: @Sendable (URL) async -> String?
  private let on: @MainActor () -> Bool
  /// What was found, by address (nil: the page has none), so that a link typed twice is read once.
  private var known: [String: String?] = [:]

  init(
    on: @escaping @MainActor () -> Bool = { LinkTitles.on },
    fetch: @escaping @Sendable (URL) async -> String? = { await WebPage.html($0) }
  ) {
    (self.on, self.fetch) = (on, fetch)
  }

  /// The bare links in `text` that `before` doesn't have in any form.
  nonisolated static func new(in text: String, before: String, server: String) -> [String] {
    guard text.localizedCaseInsensitiveContains("http") else { return [] }
    return linksToTitle(text: text, server: server).filter { url in
      let bare = url.hasSuffix("/") ? String(url.dropLast()) : url
      return before.range(of: bare, options: .caseInsensitive) == nil
    }
  }

  /// The titles of those of `urls` that have one.
  func titles(_ urls: [String]) async -> [String: String] {
    guard on() else { return [:] }
    let urls = Array(urls.prefix(Self.most))
    var left = urls.filter { known[$0] == nil }[...]
    while !left.isEmpty, on() {
      let now = left.prefix(Self.atOnce)
      left = left.dropFirst(Self.atOnce)
      await withTaskGroup(of: (String, read: Bool, title: String?).self) { group in
        for url in now {
          group.addTask { [fetch] in
            guard let page = URL(string: url), let html = await fetch(page) else {
              return (url, false, nil)
            }
            return (url, true, pageTitle(html: html))
          }
        }
        // One that wasn't reached is asked again the next time it's typed.
        for await (url, read, title) in group where read { known.updateValue(title, forKey: url) }
      }
    }
    // Switched off while the pages were read: none of it is used.
    guard on() else { return [:] }
    let found = urls.reduce(into: [String: String]()) { found, url in
      if case .some(.some(let title)) = known[url] { found[url] = title }
    }
    if known.count > 200 { known = [:] }
    return found
  }
}

/// A page read from the internet for its title: only over https, never from the network the phone
/// is on, without cookies, passwords or a cache.
enum WebPage {
  /// Read at most this far.
  static let most = 1024 * 1024
  /// For the whole page, its redirects included.
  static let time: TimeInterval = 15
  static let hops = 5

  static func html(_ url: URL) async -> String? {
    let until = Date() + time
    var at = url
    for _ in 0...hops {
      let left = until.timeIntervalSinceNow
      guard left > 0, let host = host(at) else { return nil }
      guard await Task.detached(operation: { resolvesPublic(host) }).value else { return nil }
      switch await PageRead(at, seconds: left).run() {
      case .moved(let to):
        guard let next = URL(string: to, relativeTo: at)?.absoluteURL else { return nil }
        at = next
      case .page(let html): return html
      case .nothing: return nil
      }
    }
    return nil
  }

  /// The host of an address that may be asked: https, no name or password in it, and a name that can
  /// be on the internet.
  static func host(_ url: URL) -> String? {
    guard url.scheme?.lowercased() == "https", url.user == nil, url.password == nil,
      var host = url.host?.lowercased()
    else { return nil }
    while host.hasSuffix(".") { host.removeLast() }
    if host.hasPrefix("["), host.hasSuffix("]") { host = String(host.dropFirst().dropLast()) }
    if host.contains(":") { return host }
    guard host.contains("."),
      ![".local", ".lan", ".home.arpa", ".internal", ".localhost"].contains(where: host.hasSuffix),
      host != "home.arpa"
    else { return nil }
    return host
  }

  /// All the addresses `host` has are on the internet.
  static func resolvesPublic(_ host: String) -> Bool {
    var hints = addrinfo()
    hints.ai_family = AF_UNSPEC
    #if os(Linux)
      hints.ai_socktype = Int32(SOCK_STREAM.rawValue)
    #else
      hints.ai_socktype = SOCK_STREAM
    #endif
    var first: UnsafeMutablePointer<addrinfo>?
    guard getaddrinfo(host, nil, &hints, &first) == 0, let first else { return false }
    defer { freeaddrinfo(first) }
    for one in sequence(first: first, next: { $0.pointee.ai_next }) {
      guard let address = one.pointee.ai_addr else { return false }
      let bytes: [UInt8]
      switch one.pointee.ai_family {
      case AF_INET:
        bytes = address.withMemoryRebound(to: sockaddr_in.self, capacity: 1) {
          withUnsafeBytes(of: $0.pointee.sin_addr) { Array($0) }
        }
      case AF_INET6:
        bytes = address.withMemoryRebound(to: sockaddr_in6.self, capacity: 1) {
          withUnsafeBytes(of: $0.pointee.sin6_addr) { Array($0) }
        }
      default: return false
      }
      guard isPublic(bytes) else { return false }
    }
    return true
  }

  /// An address on the internet: not this phone, its network, the carrier's shared one, a benchmark,
  /// a group or a reserved one. An IPv6 address that carries an IPv4 one is judged by that.
  static func isPublic(_ b: [UInt8]) -> Bool {
    if b.count == 4 {
      return switch (b[0], b[1]) {
      case (0, _), (10, _), (127, _), (224..., _), (100, 64...127), (169, 254), (172, 16...31),
        (192, 168), (198, 18...19):
        false
      case (192, 0): b[2] != 0
      default: true
      }
    }
    guard b.count == 16 else { return false }
    func v4(_ from: Int) -> Bool { isPublic(Array(b[from..<from + 4])) }
    // Mapped (::ffff:a.b.c.d) and compatible (::a.b.c.d); ::1 and :: are 0.0.0.x.
    if b[..<10].allSatisfy({ $0 == 0 }), b[10] == b[11], b[10] == 0 || b[10] == 0xff { return v4(12) }
    // NAT64: 64:ff9b::/96, and 64:ff9b:1::/48 for local use.
    if b[..<4] == [0, 0x64, 0xff, 0x9b] { return b[4..<12].allSatisfy { $0 == 0 } && v4(12) }
    // 6to4.
    if b[..<2] == [0x20, 0x02] { return v4(2) }
    // Only 2000::/3 is given out for the internet.
    return b[0] & 0xe0 == 0x20
  }
}

/// One request of a page, ended once it isn't one or enough of it is here.
final class PageRead: NSObject, URLSessionDataDelegate, @unchecked Sendable {
  enum End: Sendable, Equatable { case page(String), moved(String), nothing }

  private let request: URLRequest
  private let seconds: TimeInterval
  // Only on the session's queue, one call at a time.
  private var data = Data()
  private var latin = false
  private var end: End?
  private var waiting: CheckedContinuation<End, Never>?

  init(_ url: URL, seconds: TimeInterval) {
    var r = URLRequest(url: url)
    // The app's name only: no device, no version.
    r.setValue("Ensydo", forHTTPHeaderField: "User-Agent")
    r.setValue(
      "text/html, application/xhtml+xml;q=0.9, */*;q=0.1", forHTTPHeaderField: "Accept")
    (request, self.seconds) = (r, seconds)
  }

  func run() async -> End {
    let config = URLSessionConfiguration.ephemeral
    config.timeoutIntervalForRequest = min(8, seconds)
    config.timeoutIntervalForResource = seconds
    config.urlCache = nil
    config.httpCookieStorage = nil
    config.httpShouldSetCookies = false
    config.urlCredentialStorage = nil
    // A proxy would look the name up itself.
    config.connectionProxyDictionary = [:]
    let session = URLSession(configuration: config, delegate: self, delegateQueue: nil)
    return await withCheckedContinuation {
      waiting = $0
      session.dataTask(with: request).resume()
      session.finishTasksAndInvalidate()
    }
  }

  func urlSession(
    _: URLSession, task _: URLSessionTask, willPerformHTTPRedirection _: HTTPURLResponse,
    newRequest _: URLRequest, completionHandler: @escaping @Sendable (URLRequest?) -> Void
  ) { completionHandler(nil) }

  func urlSession(
    _: URLSession, dataTask _: URLSessionDataTask, didReceive response: URLResponse,
    completionHandler: @escaping @Sendable (URLSession.ResponseDisposition) -> Void
  ) {
    let http = response as? HTTPURLResponse
    let status = http?.statusCode ?? 0
    let type = http?.value(forHTTPHeaderField: "Content-Type")?.lowercased()
    if (300..<400).contains(status), let to = http?.value(forHTTPHeaderField: "Location") {
      end = .moved(to)
    } else if status != 200 || type?.contains("html") == false {
      end = .nothing
    }
    latin = type.map { $0.contains("8859-1") || $0.contains("windows-1252") } ?? false
    completionHandler(end == nil ? .allow : .cancel)
  }

  func urlSession(_: URLSession, dataTask task: URLSessionDataTask, didReceive more: Data) {
    guard end == nil else { return }
    data.append(more.prefix(WebPage.most - data.count))
    guard data.count >= WebPage.most else { return }
    end = .page(text)
    task.cancel()
  }

  func urlSession(_: URLSession, task _: URLSessionTask, didCompleteWithError error: (any Error)?) {
    waiting?.resume(returning: end ?? (error == nil ? .page(text) : .nothing))
    waiting = nil
  }

  private var text: String {
    if latin, let text = String(data: data, encoding: .windowsCP1252) { return text }
    return String(decoding: data, as: UTF8.self)
  }
}

extension Session {
  /// Whether this phone reads the titles of links; a change holds at once.
  public static let linkTitles = LinkTitles.key

  /// The links in a task's text that weren't in it `before` get their pages' titles, in the task as
  /// it is by then.
  public func titleLinks(in id: String, _ text: String, before: String = "") {
    let urls = LinkTitles.new(in: text, before: before, server: server?.absoluteString ?? "")
    guard !urls.isEmpty else { return }
    Task {
      let titles = await pages.titles(urls)
      // A title already known can be here before the text itself is written: once more then.
      for wait in [0, 1] where !titles.isEmpty {
        try? await Task.sleep(for: .seconds(wait))
        guard phase == .open else { return }
        let end = await run(
          [
            "feature": "add", "event": "linkTitles", "now": now, "id": .string(id),
            "titles": .object(titles.mapValues(JSON.string)),
          ], call: "batch")
        guard case .done(let call, nil) = end, call["ids"]?.array?.isEmpty == true else { return }
      }
    }
  }
}
