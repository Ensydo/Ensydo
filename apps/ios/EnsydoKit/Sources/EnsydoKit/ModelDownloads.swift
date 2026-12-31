import EnsydoCore
import Foundation

#if canImport(Compression)
  import Compression
#endif
#if canImport(FoundationNetworking)
  import FoundationNetworking
#endif

/// Gets search by meaning's model, as `MeaningRunner` asks for it: one download at a time.
protocol ModelDownloading: Sendable {
  /// In place of the one under way. `auto`: when Wi-Fi and power are there.
  func start(
    _ files: MeaningFiles, server: URL, auto: Bool,
    _ tell: @escaping @Sendable (ModelDownloads.Event) -> Void)
  func cancel()
  /// Deletes the model, and what's there of it.
  func remove(_ files: MeaningFiles)
}

/// Fetches one file of the model, public and the same for everyone: no login goes with it.
protocol ModelNet: Sendable {
  /// Into `file`, `most` bytes at most. `auto`: when Wi-Fi and power are there.
  func get(
    _ url: URL, to file: URL, most: UInt64, auto: Bool, got: @escaping @Sendable (UInt64) -> Void
  ) async throws
  /// Stops all, those of an earlier start of the app too.
  func stop() async
}

/// The files the core lists as missing, from where the server says the model is, unpacked beside
/// the model's and handed to the core, which checks each by its hash and keeps or deletes it.
/// Nothing here decides whether a file is right.
final class ModelDownloads: ModelDownloading, @unchecked Sendable {
  enum Event: Equatable, Sendable {
    case progress(UInt64, of: UInt64)
    case done
    /// The server offers no model.
    case unavailable
    /// It didn't get through.
    case lost
    /// What came isn't the model's.
    case wrong
  }

  struct TooLong: Error {}
  struct Refused: Error { let status: Int }

  private let net: any ModelNet
  private let ask: @Sendable (URL) async throws -> (status: Int, body: Data)
  private let unpack: @Sendable (URL, URL, UInt64) throws -> Void
  private let lock = NSLock()
  private nonisolated(unsafe) var running: Task<Void, Never>?

  init(
    net: any ModelNet = ModelHttp.shared,
    ask: @escaping @Sendable (URL) async throws -> (status: Int, body: Data) = ModelDownloads.instance,
    unpack: @escaping @Sendable (URL, URL, UInt64) throws -> Void = { try Gunzip.file($0, to: $1, most: $2) }
  ) {
    (self.net, self.ask, self.unpack) = (net, ask, unpack)
  }

  /// What the server says of itself: without a login, and over plain http only at home (`Http`).
  static func instance(_ server: URL) async throws -> (status: Int, body: Data) {
    try await Http(server: server, token: nil).send(
      ServerRequest(method: "GET", path: "/instance", headers: [], body: nil))
  }

  func start(
    _ files: MeaningFiles, server: URL, auto: Bool, _ tell: @escaping @Sendable (Event) -> Void
  ) {
    lock.withLock {
      let before = running
      before?.cancel()
      running = Task.detached(priority: .utility) { [self] in
        // The model's files have one writer at a time.
        await before?.value
        let end = await run(files, server, auto, tell)
        if !Task.isCancelled { tell(end) }
      }
    }
  }

  func cancel() { stop {} }

  func remove(_ files: MeaningFiles) {
    // At once for who looks, and again when the one stopped can't bring a file back.
    Self.delete(files)
    stop { Self.delete(files) }
  }

  private func stop(_ then: @escaping @Sendable () -> Void) {
    lock.withLock {
      let before = running
      before?.cancel()
      running = Task.detached(priority: .utility) { [net] in
        await before?.value
        await net.stop()
        then()
      }
    }
  }

  private static func delete(_ files: MeaningFiles) {
    for folder in [files.models, files.packed] { try? FileManager.default.removeItem(at: folder) }
  }

  /// What iOS handed over and nobody took, of another model.
  private static func sweep(_ folder: URL, but listed: Set<String>) {
    let there = (try? FileManager.default.contentsOfDirectory(atPath: folder.path)) ?? []
    for name in there where !listed.contains(name) {
      try? FileManager.default.removeItem(at: folder.appendingPathComponent(name))
    }
  }

  private func run(
    _ files: MeaningFiles, _ server: URL, _ auto: Bool, _ tell: @escaping @Sendable (Event) -> Void
  ) async -> Event {
    do {
      let (status, body) = try await ask(server)
      guard status == 200 else { return .lost }
      guard
        let base = meaningBaseOfInstance(
          server: server.absoluteString, json: String(decoding: body, as: UTF8.self))
      else { return .unavailable }
      for folder in [files.models, files.packed] { try Files.plain(folder) }
      // An earlier model's, and a download cut off.
      try? meaningSweep(modelsDir: files.models.path)
      let list = meaningDownloads(modelsDir: files.models.path, base: base)
      let listed = Set(list.map(\.sha256))
      Self.sweep(files.packed, but: listed)
      // Again at the end: iOS hands over what ended while the app was gone only once it's asked for
      // a file. What was cut off is still of use, once all are unpacked nothing is.
      var done = false
      defer { Self.sweep(files.packed, but: done ? [] : listed) }
      let total = list.reduce(0) { $0 + $1.download }
      var before: UInt64 = 0
      for file in list {
        try Task.checkCancellation()
        guard let url = URL(string: file.url), Http.allowed(url) else { return .unavailable }
        let packed = files.packed.appendingPathComponent(file.sha256)
        let part = files.models.appendingPathComponent(file.sha256 + ".part")
        defer { for left in [packed, part] { try? FileManager.default.removeItem(at: left) } }
        let start = before
        try await net.get(url, to: packed, most: file.download, auto: auto) {
          tell(.progress(start + $0, of: total))
        }
        try Task.checkCancellation()
        do {
          try unpack(packed, part, file.size)
          try meaningKeepDownload(
            modelsDir: files.models.path, tmp: part.path, sha256: file.sha256)
        } catch {
          // Not the model's, or no room for it: the same again would only be downloaded in vain.
          return .wrong
        }
        before += file.download
        tell(.progress(before, of: total))
      }
      done = true
      return .done
    } catch is TooLong { return .wrong } catch { return .lost }
  }
}

/// Unpacks a gzip file piece by piece: the model is too large to hold in memory twice.
enum Gunzip {
  struct Broken: Error {}

  /// Where the packed bytes begin (RFC 1952).
  static func header(_ d: Data) throws -> Int {
    let d = Data(d)
    guard d.count >= 18, d[0] == 0x1f, d[1] == 0x8b, d[2] == 8 else { throw Broken() }
    let flags = d[3]
    var at = 10
    if flags & 4 != 0 { at += 2 + Int(d[10]) + Int(d[11]) << 8 }
    // The file's name, and a comment.
    for flag in [UInt8(8), 16] where flags & flag != 0 {
      guard at < d.count, let end = d[at...].firstIndex(of: 0) else { throw Broken() }
      at = end + 1
    }
    if flags & 2 != 0 { at += 2 }
    guard at < d.count else { throw Broken() }
    return at
  }

  static func file(_ packed: URL, to file: URL, most: UInt64) throws {
    #if canImport(Compression)
      let from = try FileHandle(forReadingFrom: packed)
      defer { try? from.close() }
      let piece = 1 << 16
      guard let first = try from.read(upToCount: piece) else { throw Broken() }
      try from.seek(toOffset: UInt64(try header(first)))
      FileManager.default.createFile(atPath: file.path, contents: nil)
      let to = try FileHandle(forWritingTo: file)
      defer { try? to.close() }
      var size: UInt64 = 0
      do {
        // (What stands after the packed bytes is the checksum: the core checks a better one.)
        let filter = try InputFilter(.decompress, using: .zlib) { try from.read(upToCount: $0) }
        // (Each piece is let go of at once: nothing else empties the pool in here.)
        while try autoreleasepool(invoking: {
          guard let some = try filter.readData(ofLength: piece), !some.isEmpty else { return false }
          size += UInt64(some.count)
          if size > most { throw Broken() }
          try to.write(contentsOf: some)
          return true
        }) {}
      } catch is FilterError { throw Broken() }
    #else
      throw Broken()
    #endif
  }
}

/// Which download is whose, whatever order iOS says things in: a download may be of an earlier start
/// of the app, and end before anyone here waits for it.
final class ModelLanding: @unchecked Sendable {
  struct Key: Hashable, Sendable {
    let session: ObjectIdentifier
    let task: Int
  }

  private struct Waiter {
    let file: URL
    let most: UInt64
    let got: @Sendable (UInt64) -> Void
    /// Stops the download.
    let stop: @Sendable () -> Void
    let end: CheckedContinuation<Void, any Error>
    var shown: UInt64 = 0
    /// What went wrong with the file itself.
    var failed: (any Error)?
  }

  private let lock = NSLock()
  private nonisolated(unsafe) var waiting: [Key: Waiter] = [:]
  /// Those that ended with nobody waiting for them.
  private nonisolated(unsafe) var ended: Set<Key> = []
  private nonisolated(unsafe) var folder: URL?

  /// Where files nobody waits for go. Known only once the app asks for one: its folder's path may
  /// have changed since the download began.
  func land(in folder: URL) { lock.withLock { self.folder = folder } }

  /// The file's there already, and may be the one meant.
  static func there(_ file: URL, most: UInt64) -> Bool {
    let size = try? FileManager.default.attributesOfItem(atPath: file.path)[.size] as? NSNumber
    return size.map { $0.uint64Value <= most } ?? false
  }

  /// Until the download has ended, `file` there or an error thrown. `begin` lets it go.
  func wait(
    for key: Key, file: URL, most: UInt64, got: @escaping @Sendable (UInt64) -> Void,
    stop: @escaping @Sendable () -> Void, begin: () -> Void
  ) async throws {
    try await withCheckedThrowingContinuation { end in
      let late = lock.withLock {
        if ended.remove(key) != nil { return true }
        waiting[key] = Waiter(file: file, most: most, got: got, stop: stop, end: end)
        return false
      }
      guard late else { return begin() }
      if Self.there(file, most: most) {
        end.resume()
      } else {
        end.resume(throwing: URLError(.networkConnectionLost))
      }
    }
  }

  func progress(_ key: Key, _ now: UInt64) {
    let then = lock.withLock { () -> (@Sendable () -> Void)? in
      guard let one = waiting[key] else { return nil }
      if now > one.most {
        waiting[key]?.failed = ModelDownloads.TooLong()
        return one.stop
      }
      // Not at every packet: each is a line drawn anew.
      guard now - min(now, one.shown) >= 1 << 20 else { return nil }
      waiting[key]?.shown = now
      return { one.got(now) }
    }
    then?()
  }

  /// A download's file, `name` its own. It's gone from `location` once this returns.
  func landed(_ key: Key, name: String?, at location: URL, status: Int) {
    let done = lock.withLock { () -> Waiter? in
      guard let one = waiting[key] else {
        guard status == 200, let name, let folder else { return nil }
        let file = folder.appendingPathComponent(URL(fileURLWithPath: name).lastPathComponent)
        // Asked for anew before iOS handed this one over: it's what is waited for.
        if let (new, one) = waiting.first(where: { $0.value.file.path == file.path }) {
          guard (try? Self.take(location, one)) != nil else { return nil }
          waiting[new] = nil
          return one
        }
        try? FileManager.default.removeItem(at: file)
        try? FileManager.default.moveItem(at: location, to: file)
        return nil
      }
      do {
        guard status == 200 else { throw ModelDownloads.Refused(status: status) }
        try Self.take(location, one)
      } catch { waiting[key]?.failed = error }
      return nil
    }
    done?.stop()
    done?.end.resume()
  }

  private static func take(_ location: URL, _ one: Waiter) throws {
    guard there(location, most: one.most) else { throw ModelDownloads.TooLong() }
    try? FileManager.default.removeItem(at: one.file)
    try FileManager.default.moveItem(at: location, to: one.file)
  }

  func ended(_ key: Key, _ error: (any Error)?) {
    let one = lock.withLock { () -> Waiter? in
      guard let one = waiting.removeValue(forKey: key) else {
        ended.insert(key)
        return nil
      }
      return one
    }
    if let wrong = one?.failed ?? error { one?.end.resume(throwing: wrong) } else { one?.end.resume() }
  }
}

/// The model's files over the network, going on while the app isn't in front: iOS does the download,
/// and hands it over when the app is there again. One by itself is iOS' to time: on Wi-Fi, mostly
/// while charging.
final class ModelHttp: NSObject, ModelNet, URLSessionDownloadDelegate, @unchecked Sendable {
  static let shared = ModelHttp()

  private let landing = ModelLanding()
  private let lock = NSLock()
  private nonisolated(unsafe) var sessions: [Bool: URLSession] = [:]

  private func session(_ auto: Bool) -> URLSession {
    lock.withLock {
      if let there = sessions[auto] { return there }
      #if canImport(FoundationNetworking)
        let config = URLSessionConfiguration.ephemeral
      #else
        let config = URLSessionConfiguration.background(
          withIdentifier: "com.ensydo.ios.model.\(auto ? "auto" : "now")")
        config.isDiscretionary = auto
        // The app isn't started for it: it has it when it's opened next.
        config.sessionSendsLaunchEvents = false
        config.allowsCellularAccess = !auto
        config.allowsExpensiveNetworkAccess = !auto
        config.allowsConstrainedNetworkAccess = !auto
      #endif
      config.urlCache = nil
      config.httpShouldSetCookies = false
      config.httpAdditionalHeaders = ["User-Agent": Http.app]
      let made = URLSession(configuration: config, delegate: self, delegateQueue: nil)
      sessions[auto] = made
      return made
    }
  }

  private func tasks(_ session: URLSession) async -> [URLSessionTask] {
    await withCheckedContinuation { all in session.getAllTasks { all.resume(returning: $0) } }
  }

  func stop() async {
    for auto in [false, true] { for task in await tasks(session(auto)) { task.cancel() } }
  }

  /// One of an earlier start of the app that's still under way at iOS; any other is stopped. One
  /// asked for by hand does for one by itself, not the other way round: that one may wait for days.
  private func old(_ url: URL, auto: Bool) async -> (URLSession, URLSessionTask)? {
    var found: (URLSession, URLSessionTask)?
    for its in [false, true] {
      let session = session(its)
      for task in await tasks(session) {
        if found == nil, auto || !its, task.state == .running, task.originalRequest?.url == url {
          found = (session, task)
        } else {
          task.cancel()
        }
      }
    }
    return found
  }

  func get(
    _ url: URL, to file: URL, most: UInt64, auto: Bool, got: @escaping @Sendable (UInt64) -> Void
  ) async throws {
    // Before the sessions are there: iOS hands over what ended before this start of the app.
    landing.land(in: file.deletingLastPathComponent())
    let old = await old(url, auto: auto)
    if old == nil, ModelLanding.there(file, most: most) { return }
    let session = old?.0 ?? session(auto)
    let task = old?.1 ?? session.downloadTask(with: url)
    task.taskDescription = file.lastPathComponent
    try await withTaskCancellationHandler {
      try await landing.wait(
        for: key(session, task), file: file, most: most, got: got, stop: { task.cancel() }
      ) {
        task.resume()
        // Cancelled before it was there to be.
        if Task.isCancelled { task.cancel() }
      }
    } onCancel: {
      task.cancel()
    }
  }

  private func key(_ session: URLSession, _ task: URLSessionTask) -> ModelLanding.Key {
    .init(session: ObjectIdentifier(session), task: task.taskIdentifier)
  }

  func urlSession(
    _ session: URLSession, downloadTask: URLSessionDownloadTask, didWriteData bytesWritten: Int64,
    totalBytesWritten: Int64, totalBytesExpectedToWrite: Int64
  ) { landing.progress(key(session, downloadTask), UInt64(max(0, totalBytesWritten))) }

  func urlSession(
    _ session: URLSession, downloadTask: URLSessionDownloadTask, didFinishDownloadingTo location: URL
  ) {
    landing.landed(
      key(session, downloadTask), name: downloadTask.taskDescription, at: location,
      status: (downloadTask.response as? HTTPURLResponse)?.statusCode ?? 0)
  }

  func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: (any Error)?) {
    landing.ended(key(session, task), error)
  }
}
