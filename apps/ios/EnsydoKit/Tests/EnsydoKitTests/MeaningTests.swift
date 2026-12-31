import EnsydoCore
import Foundation
import Testing

@testable import EnsydoKit

/// When search by meaning reads, what stops it, and what it says (rOhEQvBu). The index is a
/// pretend one: the real one needs the model. What must happen is waited for, however slow the
/// machine; only what must not happen gets a short wait. One at a time, as the runners share a queue.
@Suite(.serialized) struct MeaningTests {
  final class Index: MeaningIndex, @unchecked Sendable {
    private let lock = NSLock()
    private nonisolated(unsafe) var now: MeaningState
    private nonisolated(unsafe) var log: [String] = []
    private nonisolated(unsafe) var throwing: MeaningError?
    private let finds: String
    /// Runs in each round, and in each search: a slow one waits there.
    private let during: @Sendable (String) -> Void

    init(
      available: Bool = true, present: Bool = true, total: UInt64 = 0, finds: String = "t1",
      during: @escaping @Sendable (String) -> Void = { _ in }
    ) {
      (self.finds, self.during) = (finds, during)
      now = MeaningState(
        available: available, present: present, loaded: false, indexed: 0, total: total,
        done: total == 0)
    }

    var calls: [String] { lock.withLock { log } }
    func count(_ call: String) -> Int { calls.count { $0 == call } }
    func set(_ change: (inout MeaningState) -> Void) { lock.withLock { change(&now) } }
    func fail(_ error: MeaningError?) { lock.withLock { throwing = error } }

    func state() throws -> MeaningState { lock.withLock { now } }
    func changed() throws {
      lock.withLock {
        log.append("changed")
        (now.indexed, now.done) = (0, false)
      }
    }
    func round() throws -> Bool {
      lock.withLock { log.append("round") }
      during("round")
      return try lock.withLock {
        if let throwing { throw throwing }
        now.indexed = min(now.total, now.indexed + 1)
        now.done = now.indexed == now.total
        return now.done
      }
    }
    func search(_ text: String) throws -> String {
      lock.withLock { log.append("search \(text)") }
      during("search")
      return #"[{"id":"\#(finds)","row":0,"key":"k"}]"#
    }
    func release() throws { lock.withLock { log.append("release") } }
  }

  final class Downloads: ModelDownloading, @unchecked Sendable {
    private let lock = NSLock()
    private nonisolated(unsafe) var log: [String] = []
    private nonisolated(unsafe) var tell: (@Sendable (ModelDownloads.Event) -> Void)?
    var calls: [String] { lock.withLock { log } }

    func start(
      _: MeaningFiles, server: URL, auto: Bool,
      _ tell: @escaping @Sendable (ModelDownloads.Event) -> Void
    ) {
      lock.withLock {
        log.append("\(auto ? "auto" : "now") \(server.host() ?? "")")
        self.tell = tell
      }
    }
    func cancel() { lock.withLock { log.append("cancel") } }
    func remove(_: MeaningFiles) { lock.withLock { log.append("remove") } }
    func say(_ event: ModelDownloads.Event) { lock.withLock { tell }?(event) }
  }

  final class Said: @unchecked Sendable {
    private let lock = NSLock()
    private nonisolated(unsafe) var log: [MeaningStatus] = []
    var all: [MeaningStatus] { lock.withLock { log } }
    func add(_ status: MeaningStatus) { lock.withLock { log.append(status) } }
  }

  let index: Index
  let downloads = Downloads()
  let said = Said()
  let opens = Index()
  let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
  static let server = URL(string: "https://tasks.example.com")!

  init() { index = Index(total: 3) }

  func runner(
    _ index: Index? = nil, on: Bool = true, server: URL? = Self.server,
    timing: MeaningTiming = .init(start: 0.02, settle: 0.02, idle: 60, pause: 60, again: 0.05)
  ) -> MeaningRunner {
    let (index, opens) = (index ?? self.index, opens)
    return MeaningRunner(
      on: on, server: server, files: MeaningFiles(folder: folder), downloads: downloads,
      timing: timing,
      open: {
        try opens.changed()
        return index
      }, said: { [said] in said.add($0) })
  }

  func until(_ what: () -> Bool) async {
    for _ in 0..<1000 where !what() { try? await Task.sleep(for: .milliseconds(5)) }
  }
  func aMoment() async { try? await Task.sleep(for: .milliseconds(150)) }

  // @feature:search.by-meaning
  @Test func itReadsTheTasksRoundByRoundAndSaysHowFar() async {
    let run = runner()
    defer { run.close() }
    await until { said.all.last == .ready }
    #expect(index.count("round") == 3)
    #expect(said.all == [.indexing(done: 0, of: 3), .indexing(done: 1, of: 3), .indexing(done: 2, of: 3), .ready])
  }

  // @feature:search.by-meaning
  @Test func changesThatComeTogetherAreReadOnce() async {
    let run = runner(timing: .init(start: 0.02, settle: 0.2, idle: 60, pause: 60))
    defer { run.close() }
    await until { said.all.last == .ready }
    for _ in 0..<5 { run.changed() }
    await until { index.count("round") == 6 }
    #expect(index.count("changed") == 1)
  }

  // @feature:search.by-meaning
  @Test func aCloseBeforeTheStartNeverOpensTheIndex() async {
    let run = runner(timing: .init(start: 0.05))
    run.close()
    await aMoment()
    #expect(opens.calls.isEmpty && said.all.isEmpty)
  }

  // @feature:search.by-meaning
  @Test func aClosedOneWritesAndSaysNothingMore() async {
    let run = runner()
    await until { said.all.last == .ready }
    run.close()
    await MeaningRunner.through()
    let (calls, told) = (index.calls, said.all)
    #expect(calls.last == "release" && downloads.calls == ["cancel"])
    run.changed()
    run.turn(true)
    run.downloadNow(fallback: Self.server)
    await aMoment()
    #expect(index.calls == calls && said.all == told && downloads.calls == ["cancel"])
    #expect(await run.search("tax") == nil)
  }

  // @feature:search.by-meaning
  @Test func whileOffNothingIsOpenedOrDownloaded() async {
    let run = runner(on: false)
    defer { run.close() }
    await until { !said.all.isEmpty }
    run.changed()
    await aMoment()
    #expect(said.all == [.off(present: false)])
    #expect(opens.calls.isEmpty && downloads.calls.isEmpty)
    run.turn(true)
    await until { said.all.last == .ready }
    run.turn(false)
    await until { said.all.last == .off(present: false) }
    #expect(index.calls.last == "release")
    #expect(await run.search("tax") == nil)
  }

  // @feature:search.by-meaning
  @Test func afterATrimNothingIsReadUntilTheAppIsBack() async {
    let run = runner()
    defer { run.close() }
    await until { said.all.last == .ready }
    run.trim()
    run.changed()
    await until { index.count("changed") == 1 }
    await aMoment()
    #expect(index.count("round") == 3 && index.count("release") == 1)
    run.visible(true)
    await until { index.count("round") == 6 }
    #expect(index.count("round") == 6)
  }

  // @feature:search.by-meaning
  @Test func offScreenNothingIsReadHoweverLongItTakes() async {
    let run = runner(timing: .init(start: 0.02, settle: 0.02, idle: 60, pause: 0.02))
    defer { run.close() }
    // Left before the start is through.
    run.visible(false)
    await until { !said.all.isEmpty }
    run.changed()
    run.trim()
    await aMoment()
    #expect(index.count("round") == 0)
    run.visible(true)
    await until { said.all.last == .ready }
    #expect(index.count("round") == 3)
  }

  // @feature:search.by-meaning
  @Test func whatIsAskedDuringALongRoundAddsNoRoundsOfItsOwn() async {
    let (go, first) = (DispatchSemaphore(value: 0), ModelDownloadTests.Log())
    let index = Index(total: 3) { what in
      if what == "round", first.all.isEmpty {
        first.add("in")
        go.wait()
      }
    }
    let run = runner(index)
    defer { run.close() }
    await until { !first.all.isEmpty }
    for _ in 0..<5 {
      run.trim()
      run.visible(true)
      run.turn(true)
    }
    go.signal()
    await until { said.all.last == .ready }
    await aMoment()
    // One more at most: the one that waited when the last was done.
    #expect((3...4).contains(index.count("round")))
  }

  // @feature:search.by-meaning
  @Test func aCloseDuringALongRoundLeavesNoneToCome() async {
    let (go, first) = (DispatchSemaphore(value: 0), ModelDownloadTests.Log())
    let index = Index(total: 3) { _ in
      first.add("in")
      go.wait()
    }
    let run = runner(index)
    await until { !first.all.isEmpty }
    run.changed()
    run.visible(true)
    run.close()
    go.signal()
    await MeaningRunner.through()
    await aMoment()
    #expect(index.calls == ["round", "release"])
  }

  // @feature:search.by-meaning
  @Test func onlyTheNewestOfTheSearchesThatWaitIsDone() async {
    let (go, first) = (DispatchSemaphore(value: 0), ModelDownloadTests.Log())
    let index = Index { what in
      if what == "search", first.all.isEmpty {
        first.add("in")
        go.wait()
      }
    }
    let run = runner(index)
    defer { run.close() }
    await until { said.all.last == .ready }
    let one = Task { await run.search("t") }
    await until { !first.all.isEmpty }
    // Each waits in line before the next is asked for.
    let two = Task { await run.search("ta") }
    await aMoment()
    let three = Task { await run.search("tax") }
    await aMoment()
    go.signal()
    #expect(await one.value != nil)
    #expect(await two.value == nil)
    #expect(await three.value != nil)
    #expect(index.calls.filter { $0.hasPrefix("search") } == ["search t", "search tax"])
    let gone = Task {
      withUnsafeCurrentTask { $0?.cancel() }
      return await run.search("late")
    }
    #expect(await gone.value == nil && index.count("search late") == 0)
  }

  // @feature:search.by-meaning
  @Test func thePauseAfterATrimEndsByItself() async {
    let run = runner(timing: .init(start: 0.02, settle: 0.02, idle: 60, pause: 0.1))
    defer { run.close() }
    await until { said.all.last == .ready }
    run.changed()
    run.trim()
    await until { index.count("round") == 6 }
    #expect(index.count("round") == 6)
  }

  // @feature:search.by-meaning
  @Test func theModelIsFreedOnceNobodyUsesIt() async {
    let run = runner(timing: .init(start: 0.02, idle: 0.05))
    defer { run.close() }
    await until { index.count("release") == 1 }
    _ = await run.search("tax")
    await until { index.count("release") == 2 }
    #expect(index.count("release") == 2)
  }

  // @feature:search.by-meaning
  @Test func theModelIsDownloadedByItselfOnceAndThenTheTasksAreRead() async {
    let index = Index(present: false, total: 1)
    let run = runner(index)
    defer { run.close() }
    await until { !said.all.isEmpty }
    #expect(said.all.last == .absent(auto: true, bytes: meaningDownloadSize()))
    run.changed()
    await until { index.count("changed") == 1 }
    await MeaningRunner.through()
    #expect(downloads.calls.filter { $0 != "cancel" } == ["auto tasks.example.com"])
    downloads.say(.progress(30, of: 60))
    await until { said.all.last == .downloading(percent: 50) }
    #expect(said.all.last == .downloading(percent: 50))
    index.set { $0.present = true }
    downloads.say(.done)
    await until { said.all.last == .ready }
    #expect(said.all.last == .ready)
  }

  // @feature:search.by-meaning
  @Test func withoutAServerNothingIsAskedUntilItsAskedFor() async {
    let run = runner(Index(present: false), server: nil)
    defer { run.close() }
    await until { !said.all.isEmpty }
    #expect(said.all.last == .absent(auto: false, bytes: meaningDownloadSize()))
    #expect(downloads.calls.isEmpty)
    run.downloadNow(fallback: URL(string: "https://ours.example.com")!)
    await until { said.all.last == .downloading(percent: 0) }
    #expect(downloads.calls.last == "now ours.example.com")
    downloads.say(.lost)
    await until { said.all.last == .failed(.download) }
    #expect(said.all.last == .failed(.download))
  }

  // @feature:search.by-meaning
  @Test func aLostDownloadIsTriedAgainAndAWrongOneIsNot() async {
    let run = runner(Index(present: false))
    defer { run.close() }
    await until { downloads.calls.contains("auto tasks.example.com") }
    downloads.say(.lost)
    await until { downloads.calls.count { $0.hasPrefix("auto") } == 2 }
    #expect(downloads.calls.count { $0.hasPrefix("auto") } == 2)
    downloads.say(.wrong)
    await until { said.all.last == .failed(.model) }
    run.changed()
    await aMoment()
    #expect(downloads.calls.count { $0.hasPrefix("auto") } == 2 && said.all.last == .failed(.model))
  }

  // @feature:search.by-meaning
  @Test func afterALostOneAskedForByHandItsTriedAgainByItself() async {
    let run = runner(
      Index(present: false), timing: .init(start: 0.02, settle: 0.02, idle: 60, pause: 60, again: 0.3))
    defer { run.close() }
    await until { !said.all.isEmpty }
    run.downloadNow(fallback: Self.server)
    await until { downloads.calls.contains("now tasks.example.com") }
    downloads.say(.lost)
    await until { said.all.last == .failed(.download) }
    #expect(said.all.last == .failed(.download))
    await until { downloads.calls.last == "auto tasks.example.com" }
    #expect(downloads.calls.last == "auto tasks.example.com")
  }

  // @feature:search.by-meaning
  @Test func aBuildWithoutTheRuntimeSaysSoAndDownloadsNothing() async {
    let run = runner(Index(available: false, present: false))
    defer { run.close() }
    await until { !said.all.isEmpty }
    #expect(said.all == [.unavailable] && downloads.calls.isEmpty)
  }

  // @feature:search.by-meaning
  @Test(arguments: [MeaningError.Absent, .Mismatch(reason: "sha256")])
  func aModelFileThatWentIsDownloadedAgain(_ error: MeaningError) async {
    let run = runner()
    defer { run.close() }
    await until { said.all.last == .ready }
    index.fail(error)
    index.set { $0.present = false }
    run.changed()
    await until { downloads.calls.contains("auto tasks.example.com") }
    #expect(downloads.calls.contains("auto tasks.example.com"))
  }

  // @feature:search.by-meaning
  @Test func theModelIsRemovedOnlyWhileItsOff() async {
    let run = runner()
    defer { run.close() }
    await until { said.all.last == .ready }
    run.removeModel()
    await MeaningRunner.through()
    #expect(!downloads.calls.contains("remove"))
    run.turn(false)
    run.removeModel()
    await until { downloads.calls.contains("remove") }
    #expect(downloads.calls.contains("remove"))
  }
}

/// The download itself, with a pretend network and the core's real check of what came.
struct ModelDownloadTests {
  struct Net: ModelNet {
    let get: @Sendable (URL, URL, UInt64, Bool) async throws -> Void
    func get(
      _ url: URL, to file: URL, most: UInt64, auto: Bool, got: @escaping @Sendable (UInt64) -> Void
    ) async throws { try await get(url, file, most, auto) }
    var stopped: @Sendable () -> Void = {}
    func stop() async { stopped() }
  }
  final class Log: @unchecked Sendable {
    private let lock = NSLock()
    private nonisolated(unsafe) var log: [String] = []
    var all: [String] { lock.withLock { log } }
    func add(_ one: String) { lock.withLock { log.append(one) } }
  }

  let files = MeaningFiles(
    folder: FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString))
  static let server = URL(string: "https://tasks.example.com")!
  static let offers: @Sendable (URL) async throws -> (status: Int, body: Data) = { _ in
    (200, Data(#"{"models":"https://files.example.com/model"}"#.utf8))
  }

  func end(
    _ downloads: ModelDownloads, server: URL = Self.server
  ) async -> ModelDownloads.Event {
    await withCheckedContinuation { done in
      downloads.start(files, server: server, auto: false) {
        if case .progress = $0 { return }
        done.resume(returning: $0)
      }
    }
  }
  var left: [String] {
    [files.models, files.packed].flatMap {
      (try? FileManager.default.contentsOfDirectory(atPath: $0.path)) ?? []
    }
  }

  // @feature:search.by-meaning
  @Test func aFileThatIsntTheModelsIsntKept() async {
    let log = Log()
    let downloads = ModelDownloads(
      net: Net { url, file, most, _ in
        log.add("\(url.host() ?? "") \(most > 0)")
        try Data("something else".utf8).write(to: file)
      }, ask: Self.offers, unpack: { from, to, _ in try FileManager.default.copyItem(at: from, to: to) })
    #expect(await end(downloads) == .wrong)
    #expect(log.all == ["files.example.com true"] && left.isEmpty)
  }

  // @feature:search.by-meaning
  @Test func aServerWithoutAModelOrOutOfReachIsToldApart() async {
    let net = Net { _, _, _, _ in Issue.record("asked for a file") }
    #expect(await end(ModelDownloads(net: net, ask: { _ in (200, Data("{}".utf8)) })) == .unavailable)
    #expect(await end(ModelDownloads(net: net, ask: { _ in (503, Data()) })) == .lost)
    #expect(await end(ModelDownloads(net: net, ask: { _ in throw URLError(.timedOut) })) == .lost)
  }

  // @feature:search.by-meaning
  @Test func plainHttpOverTheInternetIsntAsked() async {
    let net = Net { _, _, _, _ in Issue.record("asked for a file") }
    let far = URL(string: "http://tasks.example.com")!
    #expect(await end(ModelDownloads(net: net), server: far) == .lost)
    let plain = ModelDownloads(
      net: net, ask: { _ in (200, Data(#"{"models":"http://files.example.com/m"}"#.utf8)) })
    #expect(await end(plain) == .unavailable)
  }

  // @feature:search.by-meaning
  @Test func aRemoveWaitsForTheOneThatWritesAndItsFileGoesToo() async throws {
    let log = Log()
    let packed = files.packed
    let downloads = ModelDownloads(
      net: Net { _, _, _, _ in
        log.add("writes")
        // Deaf to being stopped for a while.
        await Task.detached { try? await Task.sleep(for: .milliseconds(100)) }.value
        try FileManager.default.createDirectory(at: packed, withIntermediateDirectories: true)
        try Data("late".utf8).write(to: packed.appendingPathComponent("late"))
        log.add("wrote")
      } stopped: { log.add("stopped") }, ask: Self.offers)
    downloads.start(files, server: Self.server, auto: true) { _ in log.add("told") }
    for _ in 0..<1000 where log.all.isEmpty { try await Task.sleep(for: .milliseconds(5)) }
    downloads.remove(files)
    for _ in 0..<1000 where log.all.count < 3 || FileManager.default.fileExists(atPath: packed.path) {
      try await Task.sleep(for: .milliseconds(5))
    }
    #expect(log.all == ["writes", "wrote", "stopped"] && left.isEmpty)
  }

  // @feature:search.by-meaning
  @Test func twoNeverWriteAtOnce() async throws {
    let log = Log()
    let downloads = ModelDownloads(
      net: Net { _, _, _, auto in
        log.add("in \(auto)")
        await Task.detached { try? await Task.sleep(for: .milliseconds(50)) }.value
        log.add("out \(auto)")
        throw URLError(.networkConnectionLost)
      }, ask: Self.offers)
    downloads.start(files, server: Self.server, auto: true) { _ in log.add("told") }
    for _ in 0..<1000 where log.all.isEmpty { try await Task.sleep(for: .milliseconds(5)) }
    #expect(await end(downloads) == .lost)
    #expect(log.all == ["in true", "out true", "in false", "out false"])
  }

  // @feature:search.by-meaning
  @Test func aCancelStopsWhatIosStillDownloadsTooAndTheNextOneWaitsForThat() async throws {
    let log = Log()
    let downloads = ModelDownloads(
      net: Net { _, _, _, _ in
        log.add("asked")
        throw URLError(.networkConnectionLost)
      } stopped: { log.add("stopped") }, ask: Self.offers)
    downloads.cancel()
    #expect(await end(downloads) == .lost)
    #expect(log.all == ["stopped", "asked"])
  }

  // @feature:search.by-meaning
  @Test func whatWasLeftOfAnotherModelGoes() async throws {
    try Files.plain(files.packed)
    try Data("old".utf8).write(to: files.packed.appendingPathComponent("0abc"))
    let net = Net { [files] _, _, _, _ in
      // And what iOS hands over only once it's asked for a file.
      try Data("late".utf8).write(to: files.packed.appendingPathComponent("0abd"))
      throw URLError(.networkConnectionLost)
    }
    #expect(await end(ModelDownloads(net: net, ask: Self.offers)) == .lost)
    #expect(left.isEmpty)
  }

  // @feature:search.by-meaning
  @Test func aGzipHeaderIsReadPastItsName() throws {
    let bare: [UInt8] = [0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 0, 3]
    let rest = [UInt8](repeating: 7, count: 12)
    #expect(try Gunzip.header(Data(bare + rest)) == 10)
    var named = bare
    named[3] = 8
    #expect(try Gunzip.header(Data(named + [97, 98, 0] + rest)) == 13)
    var more = bare
    more[3] = 4
    #expect(try Gunzip.header(Data(more + [2, 0, 1, 1] + rest)) == 14)
    #expect(throws: Gunzip.Broken.self) { try Gunzip.header(Data(named + rest)) }
    #expect(throws: Gunzip.Broken.self) { try Gunzip.header(Data(rest + bare)) }
  }

  #if canImport(Compression)
    // @feature:search.by-meaning
    @Test func aGzipFileIsUnpackedUpToItsSize() throws {
      try Files.plain(files.packed)
      let (packed, out) = (
        files.packed.appendingPathComponent("a"), files.packed.appendingPathComponent("b")
      )
      // "hello hello hello hello\n", by gzip.
      let gzip = "H4sIAAAAAAAAA8tIzcnJV8hAJ7kAAIhZCxgAAAA="
      try #require(Data(base64Encoded: gzip)).write(to: packed)
      try Gunzip.file(packed, to: out, most: 24)
      #expect(try String(contentsOf: out, encoding: .utf8) == "hello hello hello hello\n")
      #expect(throws: Gunzip.Broken.self) { try Gunzip.file(packed, to: out, most: 23) }
    }
  #endif
}

/// Which download is whose, in every order iOS may say it.
struct ModelLandingTests {
  let landing = ModelLanding()
  let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
  let log = ModelDownloadTests.Log()
  var file: URL { folder.appendingPathComponent("0abc") }

  init() throws { try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true) }

  func key(_ task: Int) -> ModelLanding.Key { .init(session: ObjectIdentifier(Self.self), task: task) }
  func came(_ text: String = "model") throws -> URL {
    let at = folder.appendingPathComponent(UUID().uuidString)
    try Data(text.utf8).write(to: at)
    return at
  }
  var there: String? { try? String(contentsOf: file, encoding: .utf8) }

  /// Waits for a download, `then` once it's waited for.
  func wait(_ task: Int, most: UInt64 = 9, then: () -> Void = {}) async throws {
    try await landing.wait(
      for: key(task), file: file, most: most, got: { [log] in log.add("got \($0)") },
      stop: { [log] in log.add("stop \(task)") }, begin: then)
  }

  // @feature:search.by-meaning
  @Test func aFileGoesWhereItsWaitedFor() async throws {
    let at = try came()
    try await wait(1) {
      landing.landed(key(1), name: "0abc", at: at, status: 200)
      landing.ended(key(1), nil)
    }
    #expect(there == "model" && log.all.isEmpty)
  }

  // @feature:search.by-meaning
  @Test func oneThatEndedBeforeItWasWaitedForIsFoundAtOnce() async throws {
    landing.land(in: folder)
    landing.landed(key(1), name: "/old/place/0abc", at: try came(), status: 200)
    landing.ended(key(1), nil)
    try await wait(1) { Issue.record("begun again") }
    #expect(there == "model")
    // And one that failed is told so, not waited for.
    try FileManager.default.removeItem(at: file)
    landing.ended(key(2), URLError(.timedOut))
    await #expect(throws: URLError.self) { try await wait(2) }
  }

  // @feature:search.by-meaning
  @Test func oneHandedOverLateIsTakenInPlaceOfTheNewOne() async throws {
    let at = try came()
    landing.land(in: folder)
    try await wait(2) { landing.landed(key(1), name: "0abc", at: at, status: 200) }
    #expect(there == "model" && log.all == ["stop 2"])
    // What the stopped one still says is nobody's.
    landing.ended(key(2), URLError(.cancelled))
    landing.ended(key(1), nil)
  }

  // @feature:search.by-meaning
  @Test func tooLongOrRefusedIsNotKept() async throws {
    await #expect(throws: ModelDownloads.TooLong.self) {
      try await wait(1) {
        landing.progress(key(1), 10)
        landing.ended(key(1), URLError(.cancelled))
      }
    }
    #expect(log.all == ["stop 1"])
    let (long, no) = (try came("much too long"), try came("no"))
    await #expect(throws: ModelDownloads.TooLong.self) {
      try await wait(2) {
        landing.landed(key(2), name: nil, at: long, status: 200)
        landing.ended(key(2), nil)
      }
    }
    await #expect(throws: ModelDownloads.Refused.self) {
      try await wait(3) {
        landing.landed(key(3), name: nil, at: no, status: 404)
        landing.ended(key(3), nil)
      }
    }
    #expect(there == nil)
  }

  // @feature:search.by-meaning
  @Test func progressIsToldByTheMegabyte() async throws {
    try await wait(1, most: 1 << 30) {
      for now in [1, 1 << 20, (1 << 20) + 1, 3 << 20] { landing.progress(key(1), UInt64(now)) }
      landing.ended(key(1), nil)
    }
    #expect(log.all == ["got \(1 << 20)", "got \(3 << 20)"])
  }

  // @feature:search.by-meaning
  @Test(.timeLimit(.minutes(1))) func overTheNetworkAFileComesARefusalIsToldAndAStopEndsIt() async throws {
    let host = try TinyHost { path in
      switch path {
      case "/model": "HTTP/1.1 200 OK\r\nContent-Length: 5\r\n\r\nmodel"
      case "/silent": nil
      default: "HTTP/1.1 404 Not Found\r\nContent-Length: 2\r\n\r\nno"
      }
    }
    defer { host.stop() }
    let net = ModelHttp()
    let (file, url) = (file, host.url)
    let get: @Sendable (String) async throws -> Void = { path in
      try await net.get(URL(string: url + path)!, to: file, most: 9, auto: false) { _ in }
    }
    await #expect(throws: ModelDownloads.Refused.self) { try await get("/gone") }
    try await get("/model")
    #expect(there == "model")
    try FileManager.default.removeItem(at: file)
    let silent = Task { try await get("/silent") }
    try await Task.sleep(for: .milliseconds(200))
    await net.stop()
    await #expect(throws: (any Error).self) { try await silent.value }
  }
}

/// Search with the tasks related by meaning, on the real core.
extension SessionTests {
  // @feature:search.by-meaning
  @Test func relatedTasksComeAfterTheOnesTheWordsFind() async throws {
    let s = try await started()
    _ = try await screen(s, .browse, as: Browse.self) { $0.inbox != nil }
    let tax = try #require(await s.add("File the tax return", from: .other))
    let money = try #require(await s.add("Send receipts to the accountant", from: .other))
    let hits = JSON.array([
      ["id": .string(tax), "row": 0, "key": "k"], ["id": .string(money), "row": 0, "key": "k"],
    ])
    let found = try await screen(s, .related("tax", hits), as: SearchResults.self) {
      $0.related != nil
    }
    #expect(found.tasks.map(\.id) == [tax])
    #expect(found.related?.map(\.row.id) == [money])
    #expect(try await screen(s, .search("tax"), as: SearchResults.self).related == nil)
    s.close()
  }

  /// Search by meaning over a pretend index, `ready` to be asked. `during`: what a search waits for.
  func meaning(
    finds: String = "t1", during: @escaping @Sendable (String) -> Void = { _ in }
  ) async throws -> MeaningModel {
    let model = MeaningModel(kept: try #require(UserDefaults(suiteName: UUID().uuidString)))
    let (index, files) = (MeaningTests.Index(finds: finds, during: during), MeaningFiles(folder: folder))
    model.visible(true)
    model.attach { on, said in
      MeaningRunner(
        on: on, server: nil, files: files, downloads: MeaningTests.Downloads(),
        timing: .init(start: 0.02), open: { index }, said: said)
    }
    #expect(model.status == .off(present: false))
    model.offer(true)
    #expect(model.status == .starting && !model.searchable)
    await until { model.searchable }
    try #require(model.status == .ready)
    return model
  }

  // @feature:search.by-meaning
  @Test func aSearchShowsTheWordsFindsWhileTheModelTakesLongAndThenBoth() async throws {
    let s = try await started()
    defer { s.close() }
    _ = try await screen(s, .browse, as: Browse.self) { $0.inbox != nil }
    let tax = try #require(await s.add("File the tax return", from: .other))
    let money = try #require(await s.add("Send receipts to the accountant", from: .other))
    let go = DispatchSemaphore(value: 0)
    let meaning = try await meaning(finds: money) { if $0 == "search" { go.wait() } }
    let finder = Finder(s.hub)
    let running = Task { await finder.run("tax", opened: [], words: "tax", by: meaning) }
    // The model still thinks: what the words find is there without it.
    await until { finder.found != nil }
    #expect(finder.found?.tasks.map(\.id) == [tax] && finder.found?.related == nil)
    go.signal()
    await until { finder.found?.related != nil }
    #expect(finder.found?.related?.map(\.row.id) == [money] && finder.found?.tasks.map(\.id) == [tax])
    running.cancel()
    await running.value
    meaning.detach()
  }

  // @feature:search.by-meaning
  @Test func aSearchLeftBeforeItsTurnShowsNothing() async throws {
    let s = try await started()
    defer { s.close() }
    let meaning = try await meaning()
    let finder = Finder(s.hub)
    let running = Task { await finder.run("tax", opened: [], words: "tax", by: meaning) }
    running.cancel()
    await running.value
    try await Task.sleep(for: Finder.hold + .milliseconds(100))
    #expect(finder.found == nil)
    meaning.detach()
  }

  // @feature:search.by-meaning
  @Test func aLogOutsIndexGoesWithTheStore() throws {
    let s = session()
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    let files = MeaningFiles(folder: folder)
    let (gone, stays) = (files.index("one"), files.index("two"))
    let journal = URL(fileURLWithPath: gone.path + "-journal")
    for file in [gone, journal, stays] { try Data("x".utf8).write(to: file) }
    s.remove("one")
    #expect(!FileManager.default.fileExists(atPath: gone.path))
    #expect(!FileManager.default.fileExists(atPath: journal.path))
    #expect(FileManager.default.fileExists(atPath: stays.path))
  }
}
