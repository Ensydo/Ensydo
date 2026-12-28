import Foundation
import Testing

@testable import EnsydoKit

#if canImport(FoundationNetworking)
  import FoundationNetworking
#endif

/// Feedback to the team over the real core, the server that takes it made up.
@MainActor
struct FeedbackTests {
  private let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
  private let device = FeedbackDevice(
    version: "1.2.3", platform: "iOS 18.0 (iPhone app)", device: "iPhone17,1", language: "en (en-GB)")

  /// Answers as `status` says, nothing while offline; keeps what it was sent.
  private final class Desk: Transport, @unchecked Sendable {
    private let lock = NSLock()
    private var kept: [(path: String, body: JSON)] = []
    private var answers: [String: JSON] = [:]
    private var now: Int? = 201

    var sent: [(path: String, body: JSON)] { lock.withLock { kept } }
    var status: Int? {
      get { lock.withLock { now } }
      set { lock.withLock { now = newValue } }
    }
    func answer(_ path: String, _ json: JSON) { lock.withLock { answers[path] = json } }

    func send(_ request: ServerRequest) async throws -> (status: Int, body: Data) {
      let (status, answer) = lock.withLock { (now, answers[request.path]) }
      guard let status else { throw URLError(.notConnectedToInternet) }
      let body = try JSON(text: String(decoding: request.body ?? Data(), as: UTF8.self))
      lock.withLock { kept.append((request.path, body)) }
      return (status, Data((answer ?? ["id": "x"]).text.utf8))
    }
  }

  private final class Clock: @unchecked Sendable {
    private let lock = NSLock()
    private var ahead = 0.0
    var now: Date { Date(timeIntervalSinceNow: lock.withLock { ahead }) }
    func skip(_ seconds: Double) { lock.withLock { ahead += seconds } }
  }

  private func session(_ desk: Desk, _ clock: Clock = Clock()) async -> Session {
    let s = Session(keys: MemoryKeys(), folder: folder, clock: { clock.now })
    s.feedbackServer = "https://desk.example"
    s.elsewhere = { url -> any Transport in
      if url.absoluteString == "https://desk.example" { return desk }
      return NoServer()
    }
    await s.start()
    await s.startLocal()
    return s
  }

  private func wait(_ what: String, _ there: () -> Bool) async throws {
    for _ in 0..<1000 {
      if there() { return }
      try await Task.sleep(for: .milliseconds(10))
    }
    Issue.record("never: \(what)")
  }

  // @feature:feedback.send
  @Test func itGoesAsShownAndNothingElse() async throws {
    let desk = Desk()
    let s = await session(desk)
    let f = s.feedback
    #expect(!f.ready)
    f.text = "The list jumps"
    f.email = "ana@"
    #expect(!f.ready)
    f.email = " ana@example.com "
    f.picture = Data([1, 2, 3])
    #expect(f.ready)
    await f.go(device: device, locale: "en", account: false)
    #expect(f.end == .sent)
    #expect(f.text.isEmpty && f.picture == nil)

    let sent = try #require(desk.sent.first)
    #expect(desk.sent.filter { $0.path == "/feedback" }.count == 1)
    #expect(sent.path == "/feedback")
    #expect(sent.body["text"] == "The list jumps")
    #expect(sent.body["mode"] == "local")
    #expect(sent.body["email"] == "ana@example.com")
    #expect(sent.body["screenshot"]?["data"] == "AQID")
    #expect(sent.body["device"]?["device"] == "iPhone17,1")
    #expect(sent.body["device"]?["platform"] == "iOS 18.0 (iPhone app)")
    try await wait("in the list") { f.threads.first?.status == "sent" }
    #expect(f.threads.first?.messages.first?.screenshot == true)

    f.begin()
    f.text = "Again"
    f.withDevice = false
    await f.go(device: device, locale: "en", account: true)
    let second = try #require(desk.sent.last)
    #expect(second.body["device"] == nil && second.body["email"] == nil)
  }

  // @feature:feedback.offline-queue
  @Test func writtenOfflineItGoesOnceTheNetworkIsBack() async throws {
    let desk = Desk()
    desk.status = nil
    let s = await session(desk)
    s.feedback.text = "From the train"
    await s.feedback.go(device: device, locale: "en", account: false)
    #expect(s.feedback.end == .kept)
    try await wait("waiting") { s.feedback.threads.first?.status == "waiting" }
    desk.status = 201
    s.online()
    try await wait("sent") { s.feedback.threads.first?.status == "sent" }
    #expect(desk.sent.filter { $0.path == "/feedback" }.count == 1)
  }

  // @feature:feedback.send
  @Test func refusedTheTextStays() async throws {
    let desk = Desk()
    desk.status = 400
    let s = await session(desk)
    s.feedback.text = "Hello"
    await s.feedback.go(device: device, locale: "en", account: false)
    #expect(s.feedback.end == .refused)
    #expect(s.feedback.text == "Hello")
    #expect(s.problem == nil)
  }

  // @feature:feedback.thread
  @Test func aReplyIsNewUntilItsSeenAndCanBeAnswered() async throws {
    let desk = Desk()
    let clock = Clock()
    let s = await session(desk, clock)
    let f = s.feedback
    f.text = "Where is dark mode?"
    await f.go(device: device, locale: "en", account: false)
    try await wait("sent") { f.threads.first?.status == "sent" }
    let mine = try #require(f.threads.first)
    let said = ISO8601DateFormatter().string(from: clock.now.addingTimeInterval(60))
    desk.answer(
      "/feedback/replies",
      [
        "threads": [
          [
            "id": .string(mine.id), "status": "replied", "createdAt": .string(mine.createdAt),
            "messages": [
              ["id": .string(mine.id), "text": "Where is dark mode?", "at": .string(mine.createdAt)],
              ["id": "r1", "team": true, "text": "Settings, Appearance.", "at": .string(said)],
            ],
          ]
        ]
      ])
    clock.skip(3600)
    f.look()
    try await wait("the reply") { f.unread == [mine.id] }
    #expect(f.threads.first?.messages.last?.team == true)
    f.seen(mine.id)
    try await wait("seen") { f.unread.isEmpty }
    f.answer(mine.id, "  Found it ")
    try await wait("the answer") { desk.sent.last?.path == "/feedback/threads/\(mine.id)" }
    #expect(desk.sent.last?.body["text"] == "Found it")
  }

  /// The account's login goes to its own server only, and never with what's said to be anonymous.
  @Test func theLoginStaysAtHome() throws {
    let home = Http(server: try #require(URL(string: "https://home.example")), token: "t0ken")
    func login(_ request: ServerRequest) throws -> String? {
      try home.prepared(request).value(forHTTPHeaderField: "Authorization")
    }
    var ask = ServerRequest(method: "GET", path: "/x", headers: [], body: nil)
    #expect(try login(ask) == "Bearer t0ken")
    ask.anonymous = true
    #expect(try login(ask) == nil)
    ask.anonymous = false
    ask.server = "https://desk.example"
    #expect(try login(ask) == nil)
  }
}
