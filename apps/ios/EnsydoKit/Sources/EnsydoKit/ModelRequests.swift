import EnsydoCore
import Foundation
import Synchronization

#if canImport(FoundationNetworking)
  import FoundationNetworking
#endif

/// Carries out the core's `model` effect (`ModelOp`, crates/ensydo-core/src/features/ask/request.rs):
/// a request to the model the person picked for Ask, which holds their key and their tasks. So
/// nothing beside what the core wrote goes along (no session, no cookies), it goes to that address
/// only (a redirect is answered, never followed), over plain http only to this phone or its own
/// network, and neither the address, the headers nor a body is logged or put into an error.
final class ModelRequests: Sendable {
  /// The most taken of an answer.
  static let most = 4 * 1024 * 1024
  /// For the whole request: a model at home can take minutes, and the person can stop it.
  static let time: TimeInterval = 10 * 60

  /// An address a name stands for: its bytes, and as it's written.
  struct Address: Sendable, Equatable {
    let bytes: [UInt8]
    let text: String
  }

  private struct Running {
    var all: [Int64: Task<Void, Never>] = [:]
    var closed = false
  }

  private let running = Mutex(Running())
  private let look: @Sendable (String) async -> [Address]
  private let seconds: TimeInterval

  init(
    seconds: TimeInterval = ModelRequests.time,
    look: @escaping @Sendable (String) async -> [Address] = { await ModelRequests.addresses($0) }
  ) {
    self.seconds = seconds
    self.look = look
  }

  /// Takes up a `send`, so that a `cancel` from now on finds it. `answered` is called once, whatever
  /// comes of it.
  func begin(_ op: JSON, _ bytes: Data, answered: @escaping @Sendable (Message) -> Void) {
    guard op["op"] == "send", let number = op["request"]?.int, let request = Request(op, bytes) else {
      return answered(Driver.failed("model: unreadable"))
    }
    let taken = running.withLock { running in
      if running.closed { return false }
      running.all[number] = Task { [self] in
        let answer = await answer(request)
        _ = self.running.withLock { $0.all.removeValue(forKey: number) }
        answered(answer)
      }
      return true
    }
    if !taken { answered(Driver.failed("model: closed")) }
  }

  /// Breaks a request off; it's answered with a failure.
  func cancel(_ number: Int64) { running.withLock { $0.all[number] }?.cancel() }

  /// Breaks all of them off and takes up no more: the core they answer is closing. It still gets the
  /// store's answers (Driver.swift), and may ask for a request after them.
  func close() {
    let all = running.withLock { running in
      running.closed = true
      return Array(running.all.values)
    }
    for one in all { one.cancel() }
  }

  private struct Request {
    let method: String
    let url: URL
    let headers: [(String, String)]
    let body: Data?

    init?(_ op: JSON, _ bytes: Data) {
      guard let method = op["method"]?.string, let at = op["url"]?.string, let url = URL(string: at),
        let body = try? Driver.body(op, bytes)
      else { return nil }
      (self.method, self.url) = (method, url)
      self.body = method == "GET" ? nil : body
      headers = Driver.headers(op)
    }
  }

  private func answer(_ request: Request) async -> Message {
    guard let (url, host) = await place(request.url), !Task.isCancelled else {
      return Driver.failed("model: not sent")
    }
    var r = URLRequest(url: url)
    r.httpMethod = request.method
    r.httpBody = request.body
    for (name, value) in request.headers { r.setValue(value, forHTTPHeaderField: name) }
    // Says nothing of the phone or the app's version; without the second iOS sends its languages.
    r.setValue("Ensydo", forHTTPHeaderField: "User-Agent")
    r.setValue("*", forHTTPHeaderField: "Accept-Language")
    if let host { r.setValue(host, forHTTPHeaderField: "Host") }
    guard let (status, body) = await ModelRead(r, seconds: seconds).run() else {
      return Driver.failed("model: no answer")
    }
    let json = #"{"answer":"response","status":\#(status),"body":{"$bytes":[0,\#(body.count)]}}"#
    return Message(json: json, bytes: body)
  }

  /// Where to connect: https as it is; plain http only to an address of this phone or its own
  /// network, and to exactly the address that was looked at, as a second lookup could give another
  /// one. Then with the `Host` it was asked for by. Nil: nowhere.
  func place(_ url: URL) async -> (url: URL, host: String?)? {
    let scheme = url.scheme?.lowercased()
    if scheme == "https" { return (url, nil) }
    guard scheme == "http", var parts = URLComponents(url: url, resolvingAgainstBaseURL: false),
      let name = parts.host?.trimmingCharacters(in: ["[", "]"]), !name.isEmpty,
      let own = await look(name).first(where: { !WebPage.isPublic($0.bytes) })
    else { return nil }
    let host = parts.percentEncodedHost.map { h in parts.port.map { "\(h):\($0)" } ?? h }
    parts.percentEncodedHost =
      own.bytes.count == 16
      // fe80::1%en0: the link it's on.
      ? "[" + own.text.replacingOccurrences(of: "%", with: "%25") + "]" : own.text
    return parts.url.map { ($0, host) }
  }

  /// On a thread of its own, as it waits for the network.
  static func addresses(_ host: String) async -> [Address] {
    await withCheckedContinuation { done in
      DispatchQueue.global(qos: .userInitiated).async { done.resume(returning: lookedUp(host)) }
    }
  }

  static func lookedUp(_ host: String) -> [Address] {
    var hints = addrinfo()
    hints.ai_family = AF_UNSPEC
    #if os(Linux)
      hints.ai_socktype = Int32(SOCK_STREAM.rawValue)
    #else
      hints.ai_socktype = SOCK_STREAM
    #endif
    var first: UnsafeMutablePointer<addrinfo>?
    guard getaddrinfo(host, nil, &hints, &first) == 0, let first else { return [] }
    defer { freeaddrinfo(first) }
    return sequence(first: first, next: { $0.pointee.ai_next }).compactMap { one in
      guard let address = one.pointee.ai_addr, let bytes = WebPage.bytes(of: one.pointee) else {
        return nil
      }
      var text = [CChar](repeating: 0, count: Int(NI_MAXHOST))
      guard
        getnameinfo(
          address, one.pointee.ai_addrlen, &text, socklen_t(text.count), nil, 0, NI_NUMERICHOST) == 0
      else { return nil }
      return Address(
        bytes: bytes,
        text: String(decoding: text.prefix { $0 != 0 }.map(UInt8.init(bitPattern:)), as: UTF8.self))
    }
  }
}

/// One request to a model, ended early once its answer is too long.
private final class ModelRead: NSObject, URLSessionDataDelegate, @unchecked Sendable {
  private let request: URLRequest
  private let seconds: TimeInterval
  // Only on the session's queue, one call at a time.
  private var data = Data()
  private var status: Int?
  private var waiting: CheckedContinuation<(Int, Data)?, Never>?

  init(_ request: URLRequest, seconds: TimeInterval) { (self.request, self.seconds) = (request, seconds) }

  /// Nil: nothing came back, or it was stopped.
  func run() async -> (Int, Data)? {
    let config = URLSessionConfiguration.ephemeral
    // A model says nothing until it's done.
    config.timeoutIntervalForRequest = seconds
    config.timeoutIntervalForResource = seconds
    config.urlCache = nil
    config.httpCookieStorage = nil
    config.httpShouldSetCookies = false
    config.urlCredentialStorage = nil
    // To this address and nobody in between.
    if request.url?.scheme?.lowercased() == "http" { config.connectionProxyDictionary = [:] }
    let session = URLSession(configuration: config, delegate: self, delegateQueue: nil)
    let task = session.dataTask(with: request)
    return await withTaskCancellationHandler {
      await withCheckedContinuation {
        waiting = $0
        task.resume()
        session.finishTasksAndInvalidate()
      }
    } onCancel: {
      task.cancel()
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
    status = (response as? HTTPURLResponse)?.statusCode
    completionHandler(.allow)
  }

  func urlSession(_: URLSession, dataTask task: URLSessionDataTask, didReceive more: Data) {
    guard status != nil else { return }
    data.append(more)
    if data.count > ModelRequests.most {
      status = nil
      task.cancel()
    }
  }

  func urlSession(_: URLSession, task _: URLSessionTask, didCompleteWithError error: (any Error)?) {
    let end = error == nil ? status.map { ($0, data) } : nil
    waiting?.resume(returning: end)
    waiting = nil
  }
}
