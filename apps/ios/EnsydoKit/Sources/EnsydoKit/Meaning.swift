import EnsydoCore
import Foundation
import Observation

/// Where search by meaning stands on this phone (Settings › Assist).
public enum MeaningStatus: Equatable, Sendable {
  /// Turned off here; `present`: its model is still on this phone.
  case off(present: Bool)
  /// On, and not looked at yet: the app has just started.
  case starting
  /// This build has no runtime for the model, or the server offers none.
  case unavailable
  /// Not downloaded; `auto`: it downloads by itself on Wi-Fi while charging (not without a server).
  case absent(auto: Bool, bytes: UInt64)
  case downloading(percent: Int)
  /// Reading the tasks.
  case indexing(done: UInt64, of: UInt64)
  case ready
  case failed(Failure)

  public enum Failure: Equatable, Sendable {
    /// The download didn't get through.
    case download
    /// What was downloaded isn't the model, or it doesn't run.
    case model
  }
}

/// The core's index of what the tasks are about, as `MeaningRunner` uses it. Every call may take
/// long. `search` may come from another thread than the rest.
protocol MeaningIndex: Sendable {
  func state() throws -> MeaningState
  func changed() throws
  /// Reads the next few tasks; true once it's up to date.
  func round() throws -> Bool
  /// The related tasks as the search's key takes them.
  func search(_ text: String) throws -> String
  /// Frees the model.
  func release() throws
}

/// The core's, over one profile's core.
struct CoreMeaning: MeaningIndex {
  let meaning: Meaning
  let core: Core

  func state() throws -> MeaningState { try meaning.state() }
  func changed() throws { try meaning.changed() }
  func round() throws -> Bool { try meaning.indexRound(core: core).done }
  func search(_ text: String) throws -> String { try meaning.search(text: text) }
  func release() throws { try meaning.release() }
}

/// Where search by meaning keeps its files (docs/crypto-details.md): the model's, public and the
/// same for everyone, stay at a log-out; the index, sealed with the store's key, lies beside the
/// store and goes with it.
struct MeaningFiles: Sendable {
  let folder: URL

  var models: URL { folder.appendingPathComponent("meaning-model") }
  /// Downloaded and not unpacked yet. Not among the model's: the core deletes what isn't one there.
  var packed: URL { folder.appendingPathComponent("meaning-packed") }

  /// What the index of a store is called, and SQLite's files beside it.
  static let ends = ["", "-wal", "-shm", "-journal"].map { "db-meaning\($0)" }
  func index(_ store: String) -> URL { folder.appendingPathComponent("\(store).\(Self.ends[0])") }

  /// Whether the model is on this phone.
  var present: Bool { meaningDownloads(modelsDir: models.path, base: "").isEmpty }
}

/// How `MeaningRunner` waits, in seconds; a test's are shorter.
struct MeaningTiming: Sendable {
  /// After the profile opened: the start and the first lists come first.
  var start = 5.0
  /// After the last change, before the tasks are read again.
  var settle = 1.5
  /// The model is freed this long after its last use.
  var idle = 30.0
  /// After iOS asked for memory back while the app is in front: no reading for this long.
  var pause = 60.0
  /// Before a download that failed by itself is tried again; doubled each time, an hour at most.
  var again = 60.0
}

/// Search by meaning for the profile that's open: its index and the work around it, on a queue of
/// its own, never the main one, and not before the start is through. Decides only when: what's read
/// and found is the core's. After Android's `MeaningRunner`; an iPhone with iOS 18 has memory enough,
/// so there's no phone here that goes without.
final class MeaningRunner: @unchecked Sendable {
  /// One for all: a profile's index is closed, and then deleted, before the next one's opens.
  private static let queue = DispatchQueue(label: "ensydo.meaning", qos: .utility)

  private let open: @Sendable () throws -> any MeaningIndex
  private let files: MeaningFiles
  private let server: URL?
  private let downloads: any ModelDownloading
  private let timing: MeaningTiming
  private let said: @Sendable (MeaningStatus) -> Void

  /// Its own: a search doesn't wait for a round to end, and blocks no thread others share.
  private let searching = DispatchQueue(label: "ensydo.meaning.search", qos: .userInitiated)

  /// For what other threads look at too; all below is `queue`'s.
  private let lock = NSLock()
  private nonisolated(unsafe) var over = false
  private var closed: Bool { lock.withLock { over } }
  /// The search that counts: one more letter makes those before it pointless.
  private nonisolated(unsafe) var asked = 0
  private nonisolated(unsafe) var held: (any MeaningIndex)?
  private var index: (any MeaningIndex)? {
    get { lock.withLock { held } }
    set { lock.withLock { held = newValue } }
  }

  private var on: Bool
  private var begun = false
  /// The app is in front.
  private var shown = true
  private var paused = false
  /// A round waits on `queue`: one is enough, whoever asks.
  private var queued = false
  /// A change the index hasn't read yet.
  private var due = false
  private var settling: DispatchWorkItem?
  private var freeing: DispatchWorkItem?
  private var resuming: DispatchWorkItem?
  private var again: DispatchWorkItem?
  private var tries = 0
  /// `waiting`: one by itself, that iOS hasn't begun.
  private enum Download { case none, waiting, running(percent: Int), unavailable, failed(MeaningStatus.Failure) }
  private var download = Download.none
  /// Which download is meant: what a cancelled one still says is dropped.
  private var number = 0

  init(
    on: Bool, server: URL?, files: MeaningFiles, downloads: any ModelDownloading,
    timing: MeaningTiming = .init(), open: @escaping @Sendable () throws -> any MeaningIndex,
    said: @escaping @Sendable (MeaningStatus) -> Void
  ) {
    (self.on, self.server, self.files, self.downloads) = (on, server, files, downloads)
    (self.timing, self.open, self.said) = (timing, open, said)
    after(timing.start) {
      $0.begun = true
      $0.begin()
    }
  }

  /// The tasks changed: they're read once that settles.
  func changed() {
    after {
      $0.due = true
      $0.settling?.cancel()
      $0.settling = $0.after($0.timing.settle) { $0.settled() }
    }
  }

  /// Off closes the index and frees the model.
  func turn(_ on: Bool) {
    after {
      $0.on = on
      if on { return $0.begin() }
      $0.stopDownload()
      $0.shut()
      $0.said(.off(present: $0.files.present))
    }
  }

  /// On any network, now. Without an account it's `fallback`'s, the app's own server.
  func downloadNow(fallback: URL) { after { $0.fetch(from: $0.server ?? fallback, auto: false) } }

  /// Only while it's off: on, it would download the model again by itself.
  func removeModel() {
    after {
      guard !$0.on else { return }
      $0.stopDownload()
      let files = $0.files
      $0.downloads.remove(files)
      $0.said(.off(present: files.present))
    }
  }

  /// iOS asks for memory back: the model goes, and reading waits a while. A search still works, and
  /// loads it for itself.
  func trim() { after { $0.pause() } }

  /// The app came in front, or left it: then the model goes, and reading waits until it's back.
  func visible(_ shown: Bool) {
    after {
      $0.shown = shown
      if !shown { $0.pause() } else if $0.paused { $0.resume() }
    }
  }

  /// The tasks related to `text`, as the search's key takes them; nil: none to ask, or it's cancelled
  /// or replaced by a newer one before its turn came.
  func search(_ text: String) async -> String? {
    let mine = lock.withLock {
      asked += 1
      return asked
    }
    return await withTaskCancellationHandler {
      await withCheckedContinuation { answer in
        searching.async { [self] in
          guard let index = lock.withLock({ asked == mine ? held : nil }) else {
            return answer.resume(returning: nil)
          }
          let found = try? index.search(text)
          answer.resume(returning: found)
          after {
            $0.freeLater()
            // A file of the model's that wasn't right any more is gone now.
            if found == nil { _ = $0.refresh() }
          }
        }
      }
    } onCancel: {
      lock.withLock { if asked == mine { asked += 1 } }
    }
  }

  /// The profile closes. Nothing that waits runs after it.
  func close() {
    // At once: what waits on the queue by now doesn't run either.
    lock.withLock { over = true }
    Self.queue.async { [self] in
      downloads.cancel()
      for waits in [settling, freeing, resuming, again] { waits?.cancel() }
      shut()
    }
  }

  /// Deletes what a store's index is, once the one open is closed.
  static func delete(_ files: [URL]) {
    queue.async { for file in files { try? FileManager.default.removeItem(at: file) } }
  }

  /// Returns once what was asked before is through (tests).
  static func through() async {
    await withCheckedContinuation { done in queue.async { done.resume() } }
  }

  // MARK: On `queue`

  @discardableResult private func after(
    _ seconds: Double = 0, _ run: @escaping @Sendable (MeaningRunner) -> Void
  ) -> DispatchWorkItem {
    // A closed profile's runner isn't kept for what it was going to do.
    let item = DispatchWorkItem { [weak self] in if let self, !self.closed { run(self) } }
    if seconds > 0 {
      Self.queue.asyncAfter(deadline: .now() + seconds, execute: item)
    } else {
      Self.queue.async(execute: item)
    }
    return item
  }

  private func begin() {
    guard begun else { return }
    guard on else { return said(.off(present: files.present)) }
    if index == nil {
      do {
        try Files.plain(files.models)
        index = try open()
      } catch { return said(.failed(.model)) }
    }
    if refresh() { rounds() }
  }

  private func shut() {
    settling?.cancel()
    freeing?.cancel()
    guard let old = index else { return }
    index = nil
    // Written first; it closes once a search under way let go of it.
    try? old.release()
  }

  private func settled() {
    guard let index else { return }
    try? index.changed()
    if paused { return }
    due = false
    if refresh() { rounds() }
  }

  private func pause() {
    for waits in [settling, freeing, resuming] { waits?.cancel() }
    paused = true
    try? index?.release()
    if shown { resuming = after(timing.pause) { $0.resume() } }
  }

  private func resume() {
    resuming?.cancel()
    paused = false
    if due { settled() } else if refresh() { rounds() }
  }

  /// Says where it stands, and gets the model if it's missing; true: it's here and on.
  private func refresh() -> Bool {
    guard on, let index else { return false }
    guard let state = try? index.state() else {
      said(.failed(.model))
      return false
    }
    guard state.available else {
      said(.unavailable)
      return false
    }
    if state.present {
      said(state.done ? .ready : .indexing(done: min(state.indexed, state.total), of: state.total))
      return true
    }
    // By itself only with a server: without one nothing is sent unasked.
    if case .none = download, again == nil, let server { fetch(from: server, auto: true) }
    switch download {
    case .none, .waiting: said(.absent(auto: server != nil, bytes: meaningDownloadSize()))
    case .running(let percent): said(.downloading(percent: percent))
    case .unavailable: said(.unavailable)
    case .failed(let why): said(.failed(why))
    }
    return false
  }

  /// A few tasks at a time, each time anew on the queue: what else was asked goes in between.
  private func rounds() {
    if queued { return }
    queued = true
    after {
      $0.queued = false
      $0.round()
    }
  }

  private func round() {
    guard on, !paused, let index else { return }
    do {
      let done = try index.round()
      _ = refresh()
      freeLater()
      if !done { rounds() }
    } catch MeaningError.Absent { gone() } catch MeaningError.Mismatch { gone() } catch {
      said(.failed(.model))
    }
  }

  /// A file of the model's is missing, or wasn't right any more and the core deleted it: it's
  /// downloaded again, unless it's still there after all.
  private func gone() { if refresh() { said(.failed(.model)) } }

  private func freeLater() {
    freeing?.cancel()
    freeing = after(timing.idle) { try? $0.index?.release() }
  }

  // MARK: The model

  private func fetch(from server: URL, auto: Bool) {
    // `start` stops the one before. iOS' own of an earlier start of the app isn't: it goes on with it.
    forget()
    let mine = number
    // One by itself may wait for days for Wi-Fi and power: it's told of once something comes.
    download = auto ? .waiting : .running(percent: 0)
    if !auto { _ = refresh() }
    downloads.start(files, server: server, auto: auto) { [weak self] event in
      self?.after { if $0.number == mine { $0.downloaded(event, auto: auto) } }
    }
  }

  private func stopDownload() {
    forget()
    downloads.cancel()
  }

  private func forget() {
    number += 1
    again?.cancel()
    again = nil
    download = .none
  }

  private func downloaded(_ event: ModelDownloads.Event, auto: Bool) {
    switch event {
    case .progress(let done, let total):
      download = .running(percent: total == 0 ? 0 : Int(min(100, 100 * done / total)))
    case .done:
      (download, tries) = (.none, 0)
      if refresh() { rounds() }
      return
    case .unavailable: download = .unavailable
    // Not again by itself: it would be the same file.
    case .wrong: download = .failed(.model)
    case .lost:
      download = auto ? .none : .failed(.download)
      // Asked for by hand too: it says what happened until it's tried again by itself.
      if server != nil {
        let wait = min(3600, timing.again * pow(2, Double(tries)))
        tries += 1
        again = after(wait) {
          $0.again = nil
          $0.download = .none
          _ = $0.refresh()
        }
      }
    }
    _ = refresh()
  }
}

/// Search by meaning as the search and the settings see it.
@MainActor
@Observable
public final class MeaningModel {
  public private(set) var status = MeaningStatus.off(present: false)
  /// Turned on on this phone, as it is unless someone turned it off.
  public private(set) var on: Bool
  /// The app offers it (its developer switch).
  @ObservationIgnored private var offered = false
  /// The app is in front. Started in the background, it isn't.
  @ObservationIgnored private var shown = false
  @ObservationIgnored private let kept: UserDefaults
  @ObservationIgnored private var runner: MeaningRunner?
  @ObservationIgnored private var make: ((Bool, @escaping @Sendable (MeaningStatus) -> Void) -> MeaningRunner)?
  /// Counts the profiles opened: which one a status is of.
  @ObservationIgnored private var opened = 0

  private static let key = "meaning-off"
  /// Words shorter than this have no meaning to go by (the core's `MIN_QUERY`).
  static let least = 3

  init(kept: UserDefaults = .standard) {
    self.kept = kept
    on = !kept.bool(forKey: Self.key)
  }

  /// Whether the app has it at all: nothing of it runs otherwise.
  public func offer(_ offered: Bool) {
    guard offered != self.offered else { return }
    self.offered = offered
    if offered { run() } else { stop() }
  }

  public func turn(_ on: Bool) {
    self.on = on
    kept.set(!on, forKey: Self.key)
    // At once, not only when the runner gets to it.
    status = on ? .starting : .off(present: false)
    runner?.turn(on)
  }

  public func downloadNow() { runner?.downloadNow(fallback: Self.ours) }
  public func removeModel() { runner?.removeModel() }
  /// iOS asked for memory back.
  public func trim() { runner?.trim() }

  /// Where the model comes from without an account.
  static let ours = URL(string: "https://app.ensydo.com")!

  /// Made up, for how it looks: nothing runs.
  public func sample(_ status: MeaningStatus) {
    offer(false)
    self.status = status
  }

  func attach(_ make: @escaping (Bool, @escaping @Sendable (MeaningStatus) -> Void) -> MeaningRunner) {
    self.make = make
    if offered { run() }
  }

  func detach() {
    make = nil
    stop()
  }

  func changed() { runner?.changed() }
  func visible(_ shown: Bool) {
    self.shown = shown
    runner?.visible(shown)
  }

  private func run() {
    guard runner == nil, let make else { return }
    opened += 1
    let mine = opened
    if on { status = .starting }
    runner = make(on) { status in
      Task { @MainActor [weak self] in if self?.opened == mine { self?.told(status) } }
    }
    runner?.visible(shown)
  }

  private func stop() {
    opened += 1
    runner?.close()
    runner = nil
    status = .off(present: false)
  }

  private func told(_ new: MeaningStatus) {
    // Turned off or on meanwhile.
    if case .off = new { if on { return } } else if !on { return }
    if new != status { status = new }
  }

  /// Something may be found by meaning: the index has read some tasks at least.
  var searchable: Bool {
    switch status {
    case .ready, .indexing: true
    default: false
    }
  }

  func search(_ text: String) async -> JSON? {
    guard searchable, let found = await runner?.search(text), let hits = try? JSON(text: found),
      hits.array?.isEmpty == false
    else { return nil }
    return hits
  }
}
