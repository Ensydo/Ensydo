import Foundation

/// When the app syncs on its own, besides its own edits: the web's `SyncPoll`
/// (apps/web/src/lib/app/sync-poll.ts) with its timing, as Android's core/SyncPoll.kt. On screen
/// it polls with a growing pause; a sync that failed is tried again with the same pauses, off
/// screen too, for as long as iOS lets the app run. Every pause is spread by ±50 %, so apps cut off
/// by a server's restart don't all come back in the same second.
@MainActor
final class SyncPoll {
  /// Pauses between polls, and between tries after a failed sync.
  static let usual = [30.0, 60, 120]

  private let sync: () async -> Bool
  private let random: () -> Double
  private let pauses: [Double]
  private var visible = true
  private var failures = 0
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
    random: @escaping () -> Double = { .random(in: 0..<1) }
  ) {
    self.pauses = pauses
    self.sync = sync
    self.random = random
  }

  /// The app came on screen, which syncs at once, or left it.
  func show(_ shown: Bool) {
    visible = shown
    if shown { polls = 0; run() } else { schedule() }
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
    running = Task { [weak self] in
      while let self, !self.stopped {
        self.again = false
        self.failures = await self.sync() ? 0 : self.failures + 1
        if !self.again || self.failures > 0 { break }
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

  private func schedule() {
    timer?.cancel()
    pause = nil
    if stopped || running != nil { return }
    guard failures > 0 || visible else { return }
    let n = failures > 0 ? failures - 1 : polls
    let wait = pauses[min(n, pauses.count - 1)] * (0.5 + random())
    pause = wait
    timer = Task { [weak self] in
      try? await Task.sleep(for: .seconds(wait))
      guard let self, !Task.isCancelled else { return }
      if self.visible { self.polls += 1 }
      self.run()
    }
  }
}
