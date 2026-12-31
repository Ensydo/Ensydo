import Foundation
import Testing

@testable import EnsydoKit

/// Fetching a calendar by its link, as `packages/kernel/src/shell/calendar-fetch.ts` does.
struct CalendarFetchTests {
  /// Hosts that answer as told, and what they were asked.
  final class Hosts: CalendarNet, @unchecked Sendable {
    typealias Answer = @Sendable (CalendarFetch.Request) throws -> CalendarFetch.Hop
    private let lock = NSLock()
    private var all: [CalendarFetch.Request] = []
    private let answer: Answer
    var asked: [CalendarFetch.Request] { lock.withLock { all } }

    init(_ answer: @escaping Answer) { self.answer = answer }

    func get(_ request: CalendarFetch.Request, within _: Double) async throws -> CalendarFetch.Hop {
      lock.withLock { all.append(request) }
      return try answer(request)
    }
  }

  static func file(_ text: String = "BEGIN:VCALENDAR", _ headers: [String: String] = [:]) -> CalendarFetch.Hop {
    .init(status: 200, headers: headers, body: Data(text.utf8))
  }
  static func to(_ place: String, _ status: Int = 302) -> CalendarFetch.Hop {
    .init(status: status, headers: ["location": place], body: Data())
  }

  func fetch(_ link: String, _ hosts: Hosts) async -> CalendarFetch.Result {
    await CalendarFetch.fetch(link, etag: nil, modified: nil, over: hosts)
  }

  // @feature:calendars.add-ics
  @Test(arguments: [
    ("webcal://cal.example/a.ics", "https://cal.example/a.ics"),
    ("WebCals://cal.example/a.ics", "https://cal.example/a.ics"),
    ("  https://cal.example/a b\n.ics?x=1|2  ", "https://cal.example/a%20b.ics?x=1%7C2"),
    ("https://cal.example/a%2Fb/ü.ics", "https://cal.example/a%2Fb/%C3%BC.ics"),
    ("https://cal.example/100%.ics", "https://cal.example/100%25.ics"),
    ("https://cal.example", "https://cal.example/"),
    ("https://cal.example?id=2#top", "https://cal.example/?id=2"),
    (#"https:\\cal.example\a.ics"#, nil),
    ("https://bücher.example/a%2Fb.ics", "https://xn--bcher-kva.example/a%2Fb.ics"),
    ("https://ann:p%40s@cal.example:8443/a.ics", "https://ann:p%40s@cal.example:8443/a.ics"),
    ("http://cal.example:5232/me/", "http://cal.example:5232/me/"),
    ("ftp://cal.example/a.ics", nil), ("cal.example/a.ics", nil), ("https:///a.ics", nil), ("", nil),
    ("javascript://cal.example/%0aalert(1)", nil),
  ]) func aLinkIsReadAsBrowsersDo(_ raw: String, _ url: String?) {
    #expect(CalendarFetch.link(raw)?.absoluteString == url)
  }

  @Test func whatIsKeptIsAskedAfter() async throws {
    let hosts = Hosts { _ in .init(status: 304, headers: ["etag": "\"2\""], body: Data("no".utf8)) }
    let got = await CalendarFetch.fetch(
      "https://cal.example/a.ics", etag: "\"1\"", modified: "Mon, 28 Dec 2026 04:00:00 GMT",
      over: hosts)
    #expect(got == .fetched(status: 304, etag: "\"2\"", modified: nil, body: Data()))
    let asked = try #require(hosts.asked.first)
    #expect(asked.headers["if-none-match"] == "\"1\"")
    #expect(asked.headers["if-modified-since"] == "Mon, 28 Dec 2026 04:00:00 GMT")
    #expect(asked.headers["authorization"] == nil)
  }

  @Test func credentialsBecomeAHeaderAndStayWithTheirHost() async {
    let hosts = Hosts {
      switch $0.url.absoluteString {
      case "https://cal.example/a.ics": Self.to("/b.ics")
      case "https://cal.example/b.ics": Self.to("https://other.example/c.ics")
      default: Self.file()
      }
    }
    _ = await fetch("https://ann:p%40ss@cal.example/a.ics", hosts)
    let basic = "Basic " + Data("ann:p@ss".utf8).base64EncodedString()
    #expect(hosts.asked.map(\.url.absoluteString) == [
      "https://cal.example/a.ics", "https://cal.example/b.ics", "https://other.example/c.ics",
    ])
    #expect(hosts.asked.map { $0.headers["authorization"] } == [basic, basic, nil])
  }

  @Test func redirectsAreFollowedFiveTimes() async {
    let round = Hosts { _ in Self.to("/again") }
    #expect(await fetch("https://cal.example/a.ics", round) == .failed("too_many_redirects"))
    #expect(round.asked.count == 6)
    let fifth = Hosts {
      let n = Int($0.url.lastPathComponent) ?? 0
      return n == 5 ? Self.file() : Self.to("/\(n + 1)")
    }
    #expect(
      await fetch("https://cal.example/0", fifth)
        == .fetched(status: 200, etag: nil, modified: nil, body: Data("BEGIN:VCALENDAR".utf8)))
  }

  @Test func aRedirectElsewhereThanHttpIsTheHostsError() async {
    for place in ["file:///etc/passwd", "ftp://cal.example/a", "data:text/calendar,x"] {
      let hosts = Hosts { _ in Self.to(place, 301) }
      #expect(await fetch("https://cal.example/a.ics", hosts) == .failed("upstream", status: 301))
      #expect(hosts.asked.count == 1)
    }
    let nowhere = Hosts { _ in .init(status: 302, headers: [:], body: Data()) }
    #expect(await fetch("https://cal.example/a.ics", nowhere) == .failed("upstream", status: 302))
  }

  @Test func whatGoesWrongHasItsCode() async {
    let refused = Hosts { _ in .init(status: 404, headers: [:], body: Data()) }
    #expect(await fetch("https://cal.example/a.ics", refused) == .failed("upstream", status: 404))
    let slow = Hosts { _ in throw CalendarFetch.Failure.code("timeout") }
    #expect(await fetch("https://cal.example/a.ics", slow) == .failed("timeout"))
    let gone = Hosts { _ in throw URLError(.cannotFindHost) }
    #expect(await fetch("https://cal.example/a.ics", gone) == .failed("unreachable"))
    let plane = Hosts { _ in throw CalendarFetch.Failure.offline }
    #expect(await fetch("https://cal.example/a.ics", plane) == .offline)
    #expect(CalendarFetch.answer(.offline) == nil)
    #expect(await fetch("nonsense", refused) == .failed("invalid_url"))
  }

  @Test func theTimeIsForAllHopsTogether() async {
    final class Watch: @unchecked Sendable { var now = 0.0 }
    let watch = Watch()
    let hosts = Hosts { _ in
      watch.now += 9
      return Self.to("/next")
    }
    let got = await CalendarFetch.fetch(
      "https://cal.example/a.ics", etag: nil, modified: nil, over: hosts, clock: { watch.now })
    #expect(got == .failed("timeout"))
    #expect(hosts.asked.count == 3)
  }

  @Test func aFileThatIsNotUtf8IsReadAsBrowsersDo() async {
    let hosts = Hosts { _ in
      .init(status: 200, headers: [:], body: Data([0xEF, 0xBB, 0xBF, 0x41, 0xFF, 0x42]))
    }
    #expect(
      await fetch("https://cal.example/a.ics", hosts)
        == .fetched(status: 200, etag: nil, modified: nil, body: Data("A\u{FFFD}B".utf8)))
  }

  /// The phone's own HTTP, against a host on this machine.
  struct OverHttp {
    @Test(.timeLimit(.minutes(1))) func aFileARedirectAndARefusal() async throws {
      let host = try TinyHost { path in
        switch path {
        case "/a.ics": "HTTP/1.1 200 OK\r\nETag: \"7\"\r\nContent-Length: 15\r\n\r\nBEGIN:VCALENDAR"
        case "/moved": "HTTP/1.1 302 Found\r\nLocation: /a.ics\r\nContent-Length: 0\r\n\r\n"
        case "/large": "HTTP/1.1 200 OK\r\nContent-Length: 99000000\r\n\r\nBEGIN"
        default: "HTTP/1.1 403 Forbidden\r\nContent-Length: 2\r\n\r\nno"
        }
      }
      defer { host.stop() }
      let net = CalendarHttp()
      func get(_ path: String) async -> CalendarFetch.Result {
        await CalendarFetch.fetch("\(host.url)\(path)", etag: nil, modified: nil, over: net)
      }
      let file = CalendarFetch.Result.fetched(
        status: 200, etag: "\"7\"", modified: nil, body: Data("BEGIN:VCALENDAR".utf8))
      #expect(await get("/a.ics") == file)
      #expect(await get("/moved") == file)
      #expect(await get("/large") == .failed("too_large"))
      #expect(await get("/secret") == .failed("upstream", status: 403))
      host.stop()
      #expect(await get("/a.ics") == .failed("unreachable"))
    }

    @Test(.timeLimit(.minutes(1))) func aHostThatNeverAnswersIsLeft() async throws {
      let host = try TinyHost { _ in nil }
      defer { host.stop() }
      let request = try #require(
        CalendarFetch.link("\(host.url)/a.ics").flatMap {
          CalendarFetch.request($0, etag: nil, modified: nil)
        })
      await #expect(throws: CalendarFetch.Failure.code("timeout")) {
        try await CalendarHttp().get(request, within: 0.5)
      }
    }
  }
}

/// A host on this machine that says what it's told to, one connection at a time; nil: nothing.
final class TinyHost: @unchecked Sendable {
  let url: String
  private let socket: Int32
  private let lock = NSLock()
  private var open = true
  private var silent: [Int32] = []

  /// `answer` is told the path, or with `whole` the request as it came, headers and body.
  init(whole: Bool = false, _ answer: @escaping @Sendable (String) -> String?) throws {
    #if canImport(Glibc)
      let stream = Int32(SOCK_STREAM.rawValue)
    #else
      let stream = SOCK_STREAM
    #endif
    let fd = Foundation.socket(AF_INET, stream, 0)
    var at = sockaddr_in()
    at.sin_family = sa_family_t(AF_INET)
    at.sin_addr.s_addr = inet_addr("127.0.0.1")
    var size = socklen_t(MemoryLayout<sockaddr_in>.size)
    let bound = withUnsafeMutablePointer(to: &at) {
      $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
        bind(fd, $0, size) == 0 && listen(fd, 8) == 0 && getsockname(fd, $0, &size) == 0
      }
    }
    guard bound else { throw URLError(.cannotConnectToHost) }
    socket = fd
    url = "http://127.0.0.1:\(UInt16(bigEndian: at.sin_port))"
    Thread.detachNewThread { [self] in
      while true {
        let one = accept(fd, nil, nil)
        guard one >= 0 else {
          // Only here, where nothing takes from it any more: once closed, its number can be the
          // next host's, whose requests this one would then answer.
          close(fd)
          return
        }
        guard let said = answer(whole ? Self.request(one) : Self.path(one)) else {
          lock.withLock { silent.append(one) }
          continue
        }
        let bytes = Array(said.replacingOccurrences(of: "\r\n\r\n", with: "\r\nConnection: close\r\n\r\n").utf8)
        _ = send(one, bytes, bytes.count, 0)
        close(one)
      }
    }
  }

  private static func path(_ one: Int32) -> String {
    let line = request(one).split(separator: " ")
    return line.count > 1 ? String(line[1]) : ""
  }

  private static func request(_ one: Int32) -> String {
    var all: [UInt8] = []
    var part = [UInt8](repeating: 0, count: 65536)
    while true {
      let text = String(decoding: all, as: UTF8.self)
      if let head = text.range(of: "\r\n\r\n") {
        let length = text[..<head.lowerBound].lowercased().split(separator: "\r\n")
          .first { $0.hasPrefix("content-length:") }
          .flatMap { Int($0.dropFirst(15).trimmingCharacters(in: .whitespaces)) }
        if text[head.upperBound...].utf8.count >= length ?? 0 { return text }
      }
      let n = recv(one, &part, part.count, 0)
      guard n > 0 else { return text }
      all += part.prefix(n)
    }
  }

  func stop() {
    lock.withLock {
      guard open else { return }
      open = false
      // Ends the `accept`, and with it the thread.
      shutdown(socket, Int32(SHUT_RDWR))
      silent.forEach { close($0) }
    }
  }
}
