import Foundation
import Synchronization
import Testing

@testable import EnsydoKit

#if canImport(Glibc)
  import Glibc
#endif

/// Links typed into a task: the core names them, the phone reads their pages, the core finds the
/// titles and puts them in.
@MainActor @Suite struct LinkTitlesTests {
  /// Which pages were asked for.
  final class Asked: Sendable {
    private let all = Mutex<[String]>([])
    func add(_ url: URL) { all.withLock { $0.append(url.absoluteString) } }
    var sorted: [String] { all.withLock { $0.sorted() } }
  }

  // @feature:tasks.link-titles
  @Test func onlyLinksStillWrittenAsTheirAddressAndNew() {
    let text =
      "Read https://example.com/docs and [mine](https://m.org)\nSee https://app.ensydo.com/t/Ab12Cd34 <https://b.org>"
    let server = "https://app.ensydo.com"
    #expect(
      LinkTitles.new(in: text, before: "", server: server) == [
        "https://example.com/docs", "https://b.org",
      ])
    // There before, as itself or with a title of its own.
    #expect(
      LinkTitles.new(in: text, before: "[b](https://B.org/)", server: server) == [
        "https://example.com/docs"
      ])
    #expect(LinkTitles.new(in: "Call Anna", before: "", server: server) == [])
  }

  // @feature:tasks.link-titles
  @Test func eachPageIsReadOnceAndOnlyTitlesAreKept() async {
    let asked = Asked()
    let pages = [
      "https://example.com/docs": "<html><head><title>The docs &amp; more</title></head></html>",
      "https://example.com/untitled": "<html><body>No title</body></html>",
    ]
    let titles = LinkTitles(on: { true }) { asked.add($0); return pages[$0.absoluteString] }
    let urls = ["https://example.com/docs", "https://example.com/untitled", "https://offline.org"]
    #expect(await titles.titles(urls) == ["https://example.com/docs": "The docs & more"])
    // Again: what was read isn't read again; what wasn't reached is.
    #expect(await titles.titles(urls) == ["https://example.com/docs": "The docs & more"])
    #expect(asked.sorted == urls + ["https://offline.org"])
  }

  // @feature:tasks.link-titles
  @Test func switchedOffNothingIsReadOrUsed() async {
    let asked = Asked()
    var on = false
    let titles = LinkTitles(on: { on }) { asked.add($0); return "<title>T</title>" }
    #expect(await titles.titles(["https://example.com/a"]).isEmpty)
    #expect(asked.sorted == [])
    on = true
    #expect(await titles.titles(["https://example.com/a"]) == ["https://example.com/a": "T"])

    // Switched off while the page is on its way.
    let late = Mutex(true)
    let cut = LinkTitles(on: { late.withLock { $0 } }) { _ in
      late.withLock { $0 = false }
      return "<title>T</title>"
    }
    #expect(await cut.titles(["https://example.com/a"]).isEmpty)
  }

  // @feature:tasks.link-titles
  @Test func aTaskReadsNoMoreThanItsShare() async {
    let asked = Asked()
    let titles = LinkTitles(on: { true }) { asked.add($0); return nil }
    _ = await titles.titles((0..<50).map { "https://example.com/\($0)" })
    #expect(asked.sorted.count == LinkTitles.most)
  }

  private func bytes(_ address: String) -> [UInt8] {
    var four = in_addr()
    if inet_pton(AF_INET, address, &four) == 1 { return withUnsafeBytes(of: four) { Array($0) } }
    var six = in6_addr()
    #expect(inet_pton(AF_INET6, address, &six) == 1)
    return withUnsafeBytes(of: six) { Array($0) }
  }

  // @feature:tasks.link-titles
  @Test(arguments: [
    "127.0.0.1", "0.0.0.0", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.7.25",
    "169.254.169.254", "100.64.0.1", "192.0.0.1", "224.0.0.1", "255.255.255.255", "198.18.0.1",
    "198.19.255.255", "::1", "::", "fe80::1", "fec0::1", "fd00::1", "ff02::1",
    "::ffff:192.168.7.25", "::7f00:1", "::c0a8:719", "64:ff9b::c0a8:719", "64:ff9b::7f00:1",
    "64:ff9b:1::5db8:d822", "2002:c0a8:719::1", "2002:a9fe:a9fe::",
  ]) func anAddressOfTheNetworkAround(_ address: String) {
    #expect(!WebPage.isPublic(bytes(address)))
  }

  // @feature:tasks.link-titles
  @Test(arguments: [
    "93.184.216.34", "1.1.1.1", "172.32.0.1", "100.128.0.1", "198.20.0.1", "2606:4700::1111",
    "::ffff:93.184.216.34", "64:ff9b::5db8:d822", "2002:5db8:d822::1",
  ]) func anAddressOnTheInternet(_ address: String) {
    #expect(WebPage.isPublic(bytes(address)))
  }

  // @feature:tasks.link-titles
  @Test func onlyHttpsAddressesOnTheInternetAreAsked() throws {
    for url in [
      "http://example.com/", "https://router/", "https://localhost/", "https://printer.local/",
      "https://nas.lan./", "https://x.home.arpa/", "https://db.internal/", "ftp://example.com/",
      "https://me:secret@example.com/", "https://me@example.com/", "file:///etc/passwd",
    ] { #expect(WebPage.host(try #require(URL(string: url))) == nil, "\(url)") }
    for (url, host) in [
      ("https://Example.com/a", "example.com"), ("https://93.184.216.34/", "93.184.216.34"),
      ("https://[2606:4700::1111]/", "2606:4700::1111"),
      ("https://internal.example.com/", "internal.example.com"),
    ] { #expect(WebPage.host(try #require(URL(string: url))) == host) }
    // An address of the network around is refused before anything connects, however it's written.
    for host in ["127.0.0.1", "127.1", "2130706433", "192.168.7.25", "::1"] {
      #expect(!WebPage.resolvesPublic(host), "\(host)")
    }
    #expect(WebPage.resolvesPublic("1.1.1.1"))
  }

  // @feature:tasks.link-titles
  @Test func aRequestTakesOnlyAPageAndNeverFollows() async throws {
    let big = String(repeating: "x", count: WebPage.most + 300_000)
    let site = try TinyHost { path -> String? in
      return switch path {
      case "/moved": "HTTP/1.1 302 Found\r\nLocation: /page\r\nContent-Length: 0\r\n\r\n"
      case "/gone": "HTTP/1.1 404 Not Found\r\nContent-Type: text/html\r\nContent-Length: 2\r\n\r\nno"
      case "/file": "HTTP/1.1 200 OK\r\nContent-Type: image/png\r\nContent-Length: 2\r\n\r\nno"
      case "/big":
        "HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: \(big.count)\r\n\r\n\(big)"
      case "/silent": nil
      default: "HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: 9\r\n\r\n<p>ü</p>"
      }
    }
    defer { site.stop() }
    func read(_ path: String, seconds: TimeInterval = 10) async throws -> PageRead.End {
      await PageRead(try #require(URL(string: site.url + path)), seconds: seconds).run()
    }
    #expect(try await read("/page") == .page("<p>ü</p>"))
    #expect(try await read("/moved") == .moved("/page"))
    #expect(try await read("/gone") == .nothing)
    #expect(try await read("/file") == .nothing)
    #expect(try await read("/silent", seconds: 1) == .nothing)
    guard case .page(let part) = try await read("/big") else {
      Issue.record("no page")
      return
    }
    #expect(part.utf8.count == WebPage.most)
  }
}

extension SessionTests {
  // @feature:tasks.link-titles
  @Test func aLinkInANewTaskAndInItsNotesGetsItsTitle() async throws {
    let session = try await started()
    session.pages = LinkTitles(on: { true }) { "<title>Page of \($0.host ?? "")</title>" }
    let id = try #require(await session.add("Read https://a.org/x and rest", from: .other))
    let card = try await screen(session, .task(id), as: TaskCard.self) {
      $0.row.title.contains("Page of")
    }
    #expect(card.row.title == "Read [Page of a.org](https://a.org/x) and rest")
    // In the notes only what wasn't there before.
    session.note(card.row, "https://b.org and https://c.org")
    session.titleLinks(in: id, "https://b.org and https://c.org", before: "https://b.org")
    let noted = try await screen(session, .task(id), as: TaskCard.self) {
      $0.body.contains("Page of")
    }
    #expect(noted.body == "https://b.org and [Page of c.org](https://c.org)")
    #expect(session.problem == nil)
  }
}
