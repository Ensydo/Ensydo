import EnsydoCore
import Foundation

/// What the core tells the app without expecting an answer.
public enum Note: Sendable {
  /// A call ended (`{"call":"batch",…}`), with its error if it failed.
  case done(call: JSON, error: String?)
  /// The sync's state: `idle`, `syncing`, `offline`, `error`, and the server's code for it.
  case status(String, error: String?, code: String?)
  /// This device's first sync: `on` until it's through, with the records it pulled so far.
  case firstSync(on: Bool, pulled: Int)
  /// A sync that got through left something out, for this reason (`SyncLimit`).
  case leftOut(String)
  /// Another device's changes arrived.
  case received
  /// Something was written that a sync should push soon.
  case pushSoon
  /// An import brought in so many of its tasks.
  case imported(Int, of: Int)
  /// An account call ended: its `outcome` and what came with it. Holds tokens: never logged.
  case account(call: String, result: JSON)
  /// A call of `files`, `sharing`, `groups`, `access` or `viewLinks` ended: its `outcome` and what
  /// came with it, which may be a file's name, a link's address or a new key. Never logged.
  case ended(feature: String, call: JSON, result: JSON)
  /// When the next calendar by link is due (ms): the core wants a `tick` then. Nil: none is.
  case calendarDue(at: Int64?)
  /// The core's own log line; it never holds content or keys.
  case warning(String)
}

/// The shell's driver loop (crates/docs/core-pattern.md, "The driver contract"), as Android's
/// core/Driver.kt: sends events to the core, carries out what it asks and answers under the
/// request's id, each exactly once and a failure as `failed`. The core runs on one queue, so it's
/// never entered twice at once; the store, computations and requests run beside it, and their
/// answers come back in any order. Notifications (no id) are never answered.
///
/// No app logic here: what a task is, how a list is sorted and what a sync does are the core's.
public final class Driver: @unchecked Sendable {
  private let core: Core
  private let store: SqliteStore
  private let transport: any Transport
  private let elsewhere: @Sendable (URL) -> any Transport
  private let transfers: Transfers
  private let calendars: any CalendarNet
  private let passkeys: @Sendable (JSON) async -> JSON
  private let models = ModelRequests()
  private let onNote: @Sendable (Note) -> Void
  private let onScreens: @Sendable ([JSON]) -> Void

  private let queue = DispatchQueue(label: "ensydo.core", qos: .userInitiated)
  /// The store's requests, in the order asked.
  let storing = DispatchQueue(label: "ensydo.store", qos: .userInitiated)
  /// One computation at a time: each takes the account's Argon2 memory (256 MiB by default).
  private let computing = DispatchQueue(label: "ensydo.compute", qos: .userInitiated)
  /// On `queue` only: no new events, server answers or computations; what's being written goes on.
  private var closing = false
  /// On `queue` only: what the store was asked and hasn't answered, and who waits for all of it.
  private var stores = 0
  private var whenWritten: [@Sendable () -> Void] = []

  init(
    core: Core, store: SqliteStore, transport: any Transport,
    elsewhere: @escaping @Sendable (URL) -> any Transport = { _ in NoServer() }, transfers: Transfers,
    calendars: any CalendarNet = CalendarHttp(),
    passkeys: @escaping @Sendable (JSON) async -> JSON = { _ in PasskeyAnswer.failed("none").json },
    onScreens: @escaping @Sendable ([JSON]) -> Void, onNote: @escaping @Sendable (Note) -> Void
  ) {
    self.core = core
    self.store = store
    self.transport = transport
    self.elsewhere = elsewhere
    self.transfers = transfers
    self.calendars = calendars
    self.passkeys = passkeys
    self.onScreens = onScreens
    self.onNote = onNote
  }

  /// Sends an event. A time in it is the tap's: taken by the caller, not when the core gets to it.
  /// `refused` is called when the core can't read it, or the driver is closed: no answer follows.
  public func send(_ event: JSON, refused: (@Sendable () -> Void)? = nil) {
    queue.async { [self] in
      if closing { refused?() } else {
        step(id: nil, refused: refused) { try $0.update(json: event.text, bytes: Data()) }
      }
    }
  }

  /// The model the core published for a screen's key, nil until it has one. Any thread may ask
  /// (the core publishes after each call), but decoding is too much for the main one.
  public func screen(_ key: String) -> String? { try? core.screen(key: key) }

  /// Search by meaning's index in the file `index`, sealed with the store's `key`.
  func meaning(_ index: URL, key: String, models: URL) throws -> CoreMeaning {
    CoreMeaning(
      meaning: try Meaning.open(
        path: index.path, key: key, seed: Session.random32(), modelsDir: models.path),
      core: core)
  }

  /// What quick add reads out of a title being typed. Not on the main thread either.
  func quickAdd(_ input: JSON) -> String? { try? core.quickAdd(input: input.text) }
  func draftCard(_ input: JSON) -> String? { try? core.draftCard(input: input.text) }
  func draftChecklist(_ input: JSON) -> String? { try? core.draftChecklist(input: input.text) }
  func link(_ input: JSON) -> String? { try? core.link(input: input.text) }
  func shareLink(_ input: JSON) -> String? { try? core.shareLink(input: input.text) }
  func taskCalendar(_ input: JSON) -> String? { try? core.taskCalendar(input: input.text) }
  func routineEditor(_ input: JSON) -> String? { try? core.routineEditor(input: input.text) }
  func filterEditor(_ input: JSON) -> String? { try? core.filterEditor(input: input.text) }
  func whenText(_ input: JSON) -> String? { try? core.whenText(input: input.text) }
  func reminderOther(_ input: JSON) -> String? { try? core.reminderOther(input: input.text) }

  func read(_ reader: Importer.Reader, _ input: JSON) -> String? {
    switch reader {
    case .file: try? core.importFile(input: input.text)
    case .pasted: try? core.importPasted(input: input.text)
    case .todoist: try? core.importTodoist(input: input.text)
    }
  }

  /// Returns once every event sent before is through the store: written, and the screens read again.
  /// Not what one waits for from a server.
  func written() async {
    await withCheckedContinuation { done in
      queue.async { [self] in
        if stores == 0 { done.resume() } else { whenWritten.append { done.resume() } }
      }
    }
  }

  /// Stops: what the server or a computation still answers is dropped. A write under way is
  /// finished: it's a read and then a write, so its answers go in until the store has none open.
  public func close() {
    queue.async { [self] in
      closing = true
      models.close()
    }
  }

  private struct Call {
    let id: UInt32?
    let run: (Core) throws -> Message
  }

  /// One core call and the answers that follow at once. A queue, not recursion: an answer goes in
  /// only after the call that asked has returned.
  private func step(
    id: UInt32?, refused: (@Sendable () -> Void)? = nil, _ first: @escaping (Core) throws -> Message
  ) {
    var calls = [Call(id: id, run: first)]
    while !calls.isEmpty {
      let call = calls.removeFirst()
      let batch: Message
      do {
        batch = try call.run(core)
      } catch CoreError.Decode {
        // Refused before the core read it: the request is still open, so it gets an answer it can
        // read. An event refused is a mistake of ours, and there's nothing to answer.
        if let id = call.id { calls.append(Call(id: nil) { try $0.fail(id, "decode") }) } else {
          onNote(.warning("the core can't read an event"))
          refused?()
        }
        continue
      } catch {
        if call.id == nil { refused?() }
        onNote(.warning("the core refused a call: \(type(of: error))"))
        continue
      }
      for request in RawJSON.elements(batch.json) {
        guard let effect = RawJSON.field(request, "effect") else { continue }
        let id = RawJSON.field(request, "id").flatMap { UInt32($0) }
        guard let kind = RawJSON.field(effect, "effect")?.trimmingCharacters(in: ["\""]) else {
          continue
        }
        guard let id else {
          notify(kind, effect)
          continue
        }
        switch kind {
        case "storage": carryOut(id, effect, batch.bytes)
        case "server": fetch(id, effect, batch.bytes)
        case "compute": compute(id, effect, batch.bytes)
        case "transfer": transfer(id, effect, batch.bytes)
        // `beforeMerge`, asked only when `open` said so: go ahead.
        case "sync":
          calls.append(
            Call(id: id) { try $0.resolve(id: id, json: #"{"answer":"done"}"#, bytes: Data()) })
        case "calendar": calendar(id, effect)
        case "passkey": passkey(id, effect)
        case "model":
          models.begin((try? JSON(text: effect)) ?? .null, batch.bytes) { [self] in resolve(id, $0) }
        default: calls.append(Call(id: nil) { try $0.fail(id, "not supported: \(kind)") })
        }
      }
    }
  }

  private func notify(_ kind: String, _ effect: String) {
    // The flat list view, which nothing here draws.
    if kind == "render" { return }
    guard let op = try? JSON(text: effect) else { return }
    switch (kind, op["op"]?.string) {
    case ("screens", _): onScreens(op["changed"]?.array ?? [])
    case ("sync", "done"):
      onNote(.done(call: op["call"] ?? .null, error: op["error"]?.string))
    case ("sync", "status"):
      onNote(
        .status(op["status"]?.string ?? "", error: op["error"]?.string, code: op["code"]?.string))
    case ("sync", "firstSync"):
      onNote(.firstSync(on: op["on"]?.bool == true, pulled: Int(op["pulled"]?.int ?? 0)))
    case ("sync", "leftOut"): onNote(.leftOut(op["code"]?.string ?? ""))
    case ("sync", "received"): onNote(.received)
    case ("sync", "pushSoon"): onNote(.pushSoon)
    case ("sync", "importProgress"):
      onNote(.imported(Int(op["count"]?.int ?? 0), of: Int(op["total"]?.int ?? 0)))
    case ("account", "done"):
      onNote(
        .account(call: op["call"]?["call"]?.string ?? "", result: op["result"] ?? .null))
    case ("files", "done"), ("sharing", "done"), ("viewLinks", "done"), ("groups", "done"),
      ("access", "done"):
      onNote(.ended(feature: kind, call: op["call"] ?? .null, result: op["result"] ?? .null))
    case ("calendar", "wakeAt"): onNote(.calendarDue(at: op["at"]?.int))
    case ("model", "cancel"): if let number = op["request"]?.int { models.cancel(number) }
    case (_, "warn"): onNote(.warning(op["message"]?.string ?? ""))
    default: break
    }
  }

  private func resolve(_ id: UInt32, _ answer: Message) {
    queue.async { [self] in
      if closing { return }
      step(id: id) { try $0.resolve(id: id, json: answer.json, bytes: answer.bytes) }
    }
  }

  /// The store reads the request as the core wrote it and keeps the answer in Rust.
  private func carryOut(_ id: UInt32, _ effect: String, _ bytes: Data) {
    stores += 1
    storing.async { [self] in
      let answer = try? store.carryOut(json: effect, bytes: bytes)
      queue.async { [self] in
        step(id: id) {
          if let answer { try $0.resolveStored(id: id, answer: answer) } else { try $0.fail(id, "store") }
        }
        // What the core asked next is counted by now.
        stores -= 1
        guard stores == 0 else { return }
        let waiting = whenWritten
        whenWritten = []
        for done in waiting { done() }
      }
    }
  }

  /// A request of the shell's own (CardLines.swift), on `storing`; nil: the store can't.
  func stored(_ op: [String: JSON]) -> String? {
    let effect = JSON.object(op.merging(["effect": "storage"]) { $1 })
    return try? store.answer(json: effect.text, bytes: Data()).json
  }

  /// Writes how the store opens again without its key (LostStores.swift), if what `file` has isn't
  /// right any more. Not worth failing for: the next start does it again.
  func keepWay(_ file: URL, key: String, userId: String, server: String, local: Bool) {
    storing.async { [store] in
      let kept = try? String(contentsOf: file, encoding: .utf8)
      guard
        let text = try? store.wayBack(key: key, userId: userId, server: server, local: local, kept: kept)
      else { return }
      try? Data(text.utf8).write(to: file, options: .atomic)
    }
  }

  private func fetch(_ id: UInt32, _ effect: String, _ bytes: Data) {
    guard let request = Self.request(effect, bytes) else {
      return resolve(id, Self.failed("server: unreadable"))
    }
    let way: any Transport
    if let server = request.server {
      guard let url = URL(string: server) else { return resolve(id, Self.failed("server: unreadable")) }
      way = elsewhere(url)
    } else {
      way = transport
    }
    Task { [self] in
      do {
        let (status, body) = try await way.send(request)
        let json = #"{"answer":"response","status":\#(status),"body":{"$bytes":[0,\#(body.count)]}}"#
        resolve(id, Message(json: json, bytes: body))
      } catch {
        resolve(id, Self.failed("offline"))
      }
    }
  }

  /// A calendar's file by its link, straight from its host. The kept copy is the store's.
  private func calendar(_ id: UInt32, _ effect: String) {
    guard let op = try? JSON(text: effect), op["op"] == "fetch", let url = op["url"]?.string else {
      return resolve(id, Self.failed("calendar: unreadable"))
    }
    Task { [self] in
      let result = await CalendarFetch.fetch(
        url, etag: op["etag"]?.string, modified: op["lastModified"]?.string, over: calendars)
      guard let (answer, body) = CalendarFetch.answer(result) else {
        return resolve(id, Self.failed("offline"))
      }
      resolve(id, Message(json: answer.text, bytes: body))
    }
  }

  /// The system's passkey sheet. The answer holds the secrets that open the data: never logged.
  private func passkey(_ id: UInt32, _ effect: String) {
    guard let op = try? JSON(text: effect) else {
      return resolve(id, Self.failed("passkey: unreadable"))
    }
    Task { [self] in resolve(id, Message(json: await passkeys(op).text, bytes: Data())) }
  }

  /// An attachment's files, on the disk and to the server.
  private func transfer(_ id: UInt32, _ effect: String, _ bytes: Data) {
    guard let op = try? JSON(text: effect) else {
      return resolve(id, Self.failed("transfer: unreadable"))
    }
    Task { [self] in resolve(id, await transfers.carryOut(op, bytes)) }
  }

  static func request(_ effect: String, _ bytes: Data) -> ServerRequest? {
    guard let op = try? JSON(text: effect), op["op"] == "fetch",
      let method = op["method"]?.string, let path = op["path"]?.string,
      let body = try? body(op, bytes)
    else { return nil }
    return ServerRequest(
      method: method, path: path, headers: headers(op), body: body,
      anonymous: op["anonymous"]?.bool == true, server: op["server"]?.string)
  }

  private struct Unreadable: Error {}

  /// A request's body out of the batch's bytes; nil: it has none.
  static func body(_ op: JSON, _ bytes: Data) throws -> Data? {
    guard let at = op["body"]?["$bytes"]?.array else { return nil }
    guard at.count == 2, let from = at[0].int, let count = at[1].int, from >= 0, count >= 0,
      from + count <= bytes.count
    else { throw Unreadable() }
    let start = bytes.startIndex + Int(from)
    return bytes.subdata(in: start..<start + Int(count))
  }

  static func headers(_ op: JSON) -> [(String, String)] {
    (op["headers"]?.array ?? []).compactMap { pair in
      guard let p = pair.array, p.count == 2, let name = p[0].string, let value = p[1].string
      else { return nil }
      return (name, value)
    }
  }

  /// The login keys. Neither the effect (it holds the password) nor the answer is logged.
  private func compute(_ id: UInt32, _ effect: String, _ bytes: Data) {
    computing.async { [self] in
      resolve(
        id, (try? EnsydoCore.compute(json: effect, bytes: bytes)) ?? Self.failed("compute"))
    }
  }

  static func failed(_ message: String) -> Message {
    let answer: JSON = ["answer": "failed", "message": .string(message)]
    return Message(json: answer.text, bytes: Data())
  }
}

extension Core {
  fileprivate func fail(_ id: UInt32, _ message: String) throws -> Message {
    let answer = Driver.failed(message)
    return try resolve(id: id, json: answer.json, bytes: answer.bytes)
  }
}
