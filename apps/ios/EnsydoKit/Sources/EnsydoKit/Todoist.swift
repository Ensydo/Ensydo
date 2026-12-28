import Foundation

#if canImport(FoundationNetworking)
  import FoundationNetworking
#endif

/// Reads a Todoist account, as Android's TodoistFetch.kt: this phone asks Todoist with the token the
/// user pasted, and nothing else sees it (not our server, not the disk, not a log). One call for all
/// that's open, then the tasks completed in the last year, three months at a time, as `completed`;
/// a plan without that archive gives none. What it means is the core's to read.
enum Todoist {
  /// Why there's nothing: the token was refused, or Todoist answered with this status.
  enum Failure: Error, Hashable { case refused, status(Int) }

  typealias Ask = @Sendable (URLRequest) async throws -> (status: Int, body: Data)

  private static let api = "https://api.todoist.com/api/v1"

  /// The phone's own; a redirect isn't followed, so the token goes to Todoist only.
  static let online: Ask = { request in
    let config = URLSessionConfiguration.ephemeral
    config.timeoutIntervalForRequest = 60
    config.urlCache = nil
    config.httpShouldSetCookies = false
    let session = URLSession(configuration: config, delegate: NoRedirects(), delegateQueue: nil)
    defer { session.finishTasksAndInvalidate() }
    let (data, response) = try await session.data(for: request)
    guard let http = response as? HTTPURLResponse else { throw URLError(.badServerResponse) }
    return (http.statusCode, data)
  }

  static func read(token: String, now: Date, ask: Ask) async throws -> JSON {
    let token = token.trimmingCharacters(in: .whitespacesAndNewlines)
    // Anything else can't go in a header, and Todoist wouldn't take it.
    guard !token.isEmpty, token.utf8.allSatisfy({ (0x21...0x7e).contains($0) }) else {
      throw Failure.refused
    }
    func request(_ path: String) throws -> URLRequest {
      guard let url = URL(string: api + path) else { throw URLError(.badURL) }
      var r = URLRequest(url: url)
      r.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
      return r
    }

    var sync = try request("/sync")
    sync.httpMethod = "POST"
    sync.setValue(
      "application/x-www-form-urlencoded;charset=UTF-8", forHTTPHeaderField: "Content-Type")
    sync.httpBody = Data("sync_token=*&resource_types=\(encoded(#"["all"]"#))".utf8)
    let open = try await ask(sync)
    if open.status == 401 || open.status == 403 { throw Failure.refused }
    guard (200..<300).contains(open.status) else { throw Failure.status(open.status) }
    guard case .object(var account) = try JSONDecoder().decode(JSON.self, from: open.body) else {
      throw URLError(.cannotParseResponse)
    }

    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = .gmt
    var completed: [JSON] = []
    var until = now
    windows: for _ in 0..<4 {
      guard let since = calendar.date(byAdding: .month, value: -3, to: until) else { break }
      var cursor: String?
      // So a broken cursor can't go on forever.
      for _ in 0..<100 {
        var path = "/tasks/completed/by_completion_date?since=\(encoded(iso(since)))"
        path += "&until=\(encoded(iso(until)))&limit=200"
        if let cursor { path += "&cursor=\(encoded(cursor))" }
        let answer = try await ask(try request(path))
        // No archive on this plan: the open tasks are what counts.
        guard (200..<300).contains(answer.status) else { break windows }
        let page = try JSONDecoder().decode(JSON.self, from: answer.body)
        completed += page["items"]?.array ?? []
        cursor = page["next_cursor"]?.string
        if (cursor ?? "").isEmpty { break }
      }
      until = since
    }
    account["completed"] = .array(completed)
    return .object(account)
  }

  private static func iso(_ at: Date) -> String {
    at.formatted(Date.ISO8601FormatStyle(includingFractionalSeconds: true))
  }

  private static func encoded(_ s: String) -> String {
    let plain = CharacterSet(
      charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~")
    return s.addingPercentEncoding(withAllowedCharacters: plain) ?? ""
  }
}
