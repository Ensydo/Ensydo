import EnsydoCore
import Foundation
import Synchronization
import Testing

@testable import EnsydoKit

/// The request to a model of the person's own: what goes out, where to, and how it ends.
// @feature:ask.ask
struct ModelRequestTests {
  private final class Asked: Sendable {
    private let all = Mutex<[String]>([])
    var requests: [String] { all.withLock { $0 } }
    func add(_ request: String) { all.withLock { $0.append(request) } }
  }

  private func op(
    _ url: String, method: String = "POST", headers: [(String, String)] = [], body: Data = Data()
  ) -> JSON {
    [
      "op": "send", "request": 7, "method": .string(method), "url": .string(url),
      "headers": .array(headers.map { [.string($0.0), .string($0.1)] }),
      "body": ["$bytes": [2, .int(Int64(body.count))]],
    ]
  }

  private func send(_ models: ModelRequests, _ op: JSON, _ body: Data = Data()) async -> Message {
    await withCheckedContinuation { done in
      models.begin(op, Data([9, 9]) + body) { done.resume(returning: $0) }
    }
  }

  @Test func whatTheCoreWroteGoesOutAndTheAnswerComesBack() async throws {
    let asked = Asked()
    let host = try TinyHost(whole: true) {
      asked.add($0)
      return "HTTP/1.1 429 Slow\r\nset-cookie: a=b\r\ncontent-length: 5\r\n\r\nlater"
    }
    defer { host.stop() }
    let body = Data(#"{"q":"ü"}"#.utf8)
    let models = ModelRequests()
    let first = op(
      host.url + "/v1/chat", headers: [("x-api-key", "k"), ("content-type", "application/json")],
      body: body)
    for _ in 0..<2 {
      let answer = await send(models, first, body)
      #expect(try JSON(text: answer.json) == ["answer": "response", "status": 429, "body": ["$bytes": [0, 5]]])
      #expect(answer.bytes == Data("later".utf8))
    }
    let sent = try #require(asked.requests.last)
    let lines = sent.components(separatedBy: "\r\n")
    #expect(lines.first == "POST /v1/chat HTTP/1.1")
    #expect(lines.last == #"{"q":"ü"}"#)
    let heads = lines.dropFirst().map { $0.lowercased() }
    #expect(heads.contains("x-api-key: k"))
    #expect(heads.contains("user-agent: ensydo"))
    #expect(heads.contains("accept-language: *"))
    #expect(!heads.contains { $0.hasPrefix("cookie:") })
  }

  @Test func aListIsAskedForWithoutABody() async throws {
    let asked = Asked()
    let host = try TinyHost(whole: true) {
      asked.add($0)
      return "HTTP/1.1 200 OK\r\ncontent-length: 2\r\n\r\n{}"
    }
    defer { host.stop() }
    _ = await send(ModelRequests(), op(host.url + "/v1/models", method: "GET"))
    #expect(asked.requests.count == 1)
    #expect(asked.requests.first?.hasPrefix("GET /v1/models ") == true)
    #expect(asked.requests.first?.lowercased().contains("content-length") == false)
  }

  @Test func aRedirectIsAnsweredNotFollowed() async throws {
    let asked = Asked()
    let host = try TinyHost(whole: true) {
      asked.add($0)
      return "HTTP/1.1 307 Over there\r\nlocation: /elsewhere\r\ncontent-length: 0\r\n\r\n"
    }
    defer { host.stop() }
    let answer = await send(ModelRequests(), op(host.url + "/v1"))
    #expect(try JSON(text: answer.json)["status"] == 307)
    #expect(asked.requests.count == 1)
  }

  @Test func tooLongAnAnswerIsAFailure() async throws {
    let host = try TinyHost(whole: true) { _ in
      let long = String(repeating: "a", count: ModelRequests.most + 1)
      return "HTTP/1.1 200 OK\r\ncontent-length: \(long.utf8.count)\r\n\r\n" + long
    }
    defer { host.stop() }
    let answer = await send(ModelRequests(), op(host.url))
    #expect(try JSON(text: answer.json)["answer"] == "failed")
  }

  @Test func stoppedOrClosedItEndsAtOnceAndSaysNothingOfWhatWasSent() async throws {
    let host = try TinyHost(whole: true) { _ in nil }
    defer { host.stop() }
    for close in [false, true] {
      let models = ModelRequests()
      async let answer = send(models, op(host.url + "/secret-path", headers: [("x-api-key", "secret")]))
      try await Task.sleep(for: .milliseconds(200))
      if close { models.close() } else { models.cancel(7) }
      let text = await answer.json
      #expect(try JSON(text: text)["answer"] == "failed")
      #expect(!text.contains("secret") && !text.contains("127.0.0.1"))
    }
  }

  /// The store's last answers can have the core ask for a request after a log-out.
  @Test func closedItSendsNothingMore() async throws {
    let asked = Asked()
    let host = try TinyHost(whole: true) {
      asked.add($0)
      return "HTTP/1.1 200 OK\r\ncontent-length: 2\r\n\r\n{}"
    }
    defer { host.stop() }
    let models = ModelRequests()
    models.close()
    let answer = await send(models, op(host.url))
    #expect(try JSON(text: answer.json)["answer"] == "failed")
    #expect(asked.requests.isEmpty)
  }

  @Test func oneNothingAnswersTimesOut() async throws {
    let host = try TinyHost(whole: true) { _ in nil }
    defer { host.stop() }
    let answer = await send(ModelRequests(seconds: 0.3), op(host.url))
    #expect(try JSON(text: answer.json)["answer"] == "failed")
  }

  /// Plain http only at home, and to the very address that was looked at.
  @Test func whereItMayGo() async throws {
    func models(_ all: [ModelRequests.Address]) -> ModelRequests { ModelRequests(look: { _ in all }) }
    let home = ModelRequests.Address(bytes: [192, 168, 3, 4], text: "home-address")
    let away = ModelRequests.Address(bytes: [93, 184, 215, 14], text: "93.184.215.14")
    let six = ModelRequests.Address(bytes: [0xfe, 0x80] + [UInt8](repeating: 0, count: 13) + [1], text: "fe80::1%en0")
    let url = try #require(URL(string: "http://desk.example:11434/v1/chat?a=b"))

    let there = try #require(await models([away, home]).place(url))
    #expect(there.url.absoluteString == "http://home-address:11434/v1/chat?a=b")
    #expect(there.host == "desk.example:11434")
    #expect(await models([six]).place(url)?.url.absoluteString == "http://[fe80::1%25en0]:11434/v1/chat?a=b")
    #expect(await models([away]).place(url) == nil)
    #expect(await models([]).place(url) == nil)

    let safe = try #require(URL(string: "https://desk.example/v1"))
    #expect(await models([]).place(safe)?.url == safe)
    #expect(await models([]).place(safe)?.host == nil)
    for other in ["ftp://desk.example/v1", "file:///etc/hosts"] {
      #expect(await models([home]).place(try #require(URL(string: other))) == nil)
    }
  }

  @Test func aNameOfThisMachineIsLookedUp() async {
    let all = await ModelRequests.addresses("localhost")
    #expect(!all.isEmpty && all.allSatisfy { !WebPage.isPublic($0.bytes) })
    #expect(all.contains { $0.text == "127.0.0.1" || $0.text == "::1" })
    #expect(await ModelRequests.addresses("nowhere.invalid").isEmpty)
  }
}
