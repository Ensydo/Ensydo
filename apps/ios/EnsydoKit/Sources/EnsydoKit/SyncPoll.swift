import Foundation

/// When the app syncs on its own, besides its own edits: the web's `SyncPoll`
/// (apps/web/src/lib/app/sync-poll.ts) with its timing, as Android's core/SyncPoll.kt. The server's
/// event stream (`SyncStream`) says `sync` when another device pushed, so while it's up nothing is
/// polled. Polling, with a growing pause, is the fallback: while the stream is down, and after a
/// sync that failed, off screen too, for as long as iOS lets the app run. Nothing may be missed
/// across a dropped stream, so every (re)connect syncs once, and so does coming back on screen or
/// online. After a short cut (a server's restart) that waits a random 0–30 s, and every pause is
/// spread by ±50 %, so apps cut off together don't all come back in the same second.
@MainActor
final class SyncPoll {
  /// Pauses between polls, and between tries after a failed sync.
  static let usual = [30.0, 60, 120]
  /// The server pings every 25 s: nothing heard for this long means the stream died silently.
  static let stale = 60.0
  /// Heard from up to this long before a reconnect: a short cut, whose catch-up is spread out.
  static let shortCut = 120.0
  static let catchUpSpread = 30.0
  /// Right after coming back online the first requests often still fail: a sync that fails in the
  /// first `onlineFor` seconds is tried again after this.
  static let onlineRetry = 3.0
  static let onlineFor = 30.0

  private let sync: () async -> Bool
  /// The stream went quiet: drop it and connect anew.
  private let reconnect: () -> Void
  private let random: () -> Double
  /// Seconds, from any start, on a clock nobody sets: a phone back online often corrects its own,
  /// which would move a retry.
  private let now: () -> Double
  private let pauses: [Double]
  /// The stream is connected and has been heard from lately.
  private(set) var live = false
  private var lastHeard: Double?
  /// When the catch-up after a short cut runs.
  private var catchUpAt: Double?
  private var visible = true
  /// Failed syncs in a row, without the quick tries right after coming back online: the next of
  /// the usual pauses.
  private var failures = 0
  /// When the sync after a failed one runs: set once, as the sync fails, so nothing puts it off.
  /// Nil: the last one worked.
  private var retryAt: Double?
  /// When the network last came back.
  private var onlineAt: Double?
  private var polls = 0
  private var running: Task<Void, Never>?
  private var again = false
  private var stopped = false
  private var timer: Task<Void, Never>?
  /// The pause that's running, for tests.
  private(set) var pause: Double?

  /// `sync` is false when it failed; `random` is in 0..<1.
  init(
    pauses: [Double] = SyncPoll.usual, sync: @escaping () async -> Bool,
    reconnect: @escaping () -> Void = {}, random: @escaping () -> Double = { .random(in: 0..<1) },
    now: @escaping () -> Double = SyncPoll.clock
  ) {
    self.pauses = pauses
    self.sync = sync
    self.reconnect = reconnect
    self.random = random
    self.now = now
  }

  /// Seconds since the first call, the device's sleep included; setting the time doesn't change it.
  private nonisolated static let start = ContinuousClock.now
  nonisolated static func clock() -> Double { (ContinuousClock.now - start) / .seconds(1) }

  /// The app came on screen, which syncs at once, or left it.
  func show(_ shown: Bool) {
    visible = shown
    guard shown else { return schedule() }
    polls = 0
    catchUp()
  }

  /// Back online: the stream may have died with the old network.
  func online() {
    onlineAt = now()
    failures = 0
    catchUp()
  }

  private func catchUp() {
    if live, silence >= Self.stale { drop() }
    run()
  }

  /// Something the stream sent: `ready` (it connected), `sync` (another device pushed) or `ping`.
  func heard(_ event: String) {
    let last = lastHeard
    lastHeard = now()
    if !live {
      live = true
      polls = 0
    }
    if event == "ready", let last, now() - last < Self.shortCut {
      if catchUpAt == nil { catchUpAt = now() + random() * Self.catchUpSpread }
      schedule()
    } else if event == "ready" || event == "sync" {
      run()
    } else {
      schedule()
    }
  }

  /// The stream dropped (it reconnects by itself), or the app closed it.
  func down() {
    guard live else { return }
    live = false
    schedule()
  }

  private var silence: Double { lastHeard.map { now() - $0 } ?? 0 }

  private func drop() {
    live = false
    reconnect()
  }

  /// Syncs now; asked for while one runs, another follows it, once.
  func run() {
    if stopped { return }
    if running != nil {
      again = true
      return
    }
    timer?.cancel()
    pause = nil
    // Cleared here, not in the task: what asks before it starts still gets a sync of its own.
    again = false
    catchUpAt = nil
    running = Task { [weak self] in
      while let self, !self.stopped {
        // This sync catches up too.
        self.catchUpAt = nil
        if await self.sync() { self.worked() } else { self.failed() }
        if !self.again || self.retryAt != nil { break }
        self.again = false
      }
      self?.running = nil
      self?.schedule()
    }
  }

  func stop() {
    stopped = true
    timer?.cancel()
    pause = nil
  }

  /// The one timer: the catch-up after a short cut, a retry, a poll while the stream is down, or
  /// the watch on a live one. Off screen only the first two.
  private func schedule() {
    timer?.cancel()
    pause = nil
    if stopped || running != nil { return }
    let wait: Double
    var watch = false
    // A failed sync's retry is a catch-up too: whichever comes first.
    if let next = [catchUpAt, retryAt].compactMap({ $0 }).min() { wait = max(0, next - now()) }
    else if !visible { return }
    else if !live { wait = step(polls) }
    else {
      wait = max(0, Self.stale - silence)
      watch = true
    }
    pause = wait
    timer = Task { [weak self, watch] in
      try? await Task.sleep(for: .seconds(wait))
      guard let self, !Task.isCancelled else { return }
      if watch {
        // Silence: polls from now on until the stream is heard from again.
        if self.silence >= Self.stale { self.drop() } else { return self.schedule() }
      } else if !self.live, self.visible {
        self.polls += 1
      }
      self.run()
    }
  }

  private func worked() {
    failures = 0
    retryAt = nil
  }

  private func failed() {
    if let onlineAt, now() - onlineAt < Self.onlineFor {
      retryAt = now() + spread(Self.onlineRetry)
    } else {
      retryAt = now() + step(failures)
      failures += 1
    }
  }

  private func step(_ n: Int) -> Double { spread(pauses[min(n, pauses.count - 1)]) }

  private func spread(_ seconds: Double) -> Double { seconds * (0.5 + random()) }
}
