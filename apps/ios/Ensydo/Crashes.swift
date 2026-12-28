import EnsydoKit
import MetricKit

/// What iOS says of a crash at the next start: kept until it was told of, then forgotten.
// @feature:feedback.crash-report
@MainActor enum Crashes {
  private static let key = "crash"
  /// iOS holds its subscriber weakly.
  private static var listener: Listener?

  /// A throwaway profile takes none: the crash wasn't its own.
  static func begin(_ session: Session) {
    if Launch.crash {
      session.crashed(
        Crash(
          name: "EXC_BREAKPOINT SIGTRAP",
          frames: ["at Ensydo +0x2f41c", "at Ensydo +0x2e9a0", "at SwiftUICore +0x81b34"],
          at: Int64(Date.now.timeIntervalSince1970 * 1000), version: version))
      return
    }
    session.crashSent = told
    guard listener == nil, !Launch.demo, !Launch.fresh else { return }
    if let data = UserDefaults.standard.data(forKey: key),
      let kept = try? JSONDecoder().decode(Crash.self, from: data)
    {
      session.crashed(kept)
      if session.crash == nil { told() }
    }
    let listener = Listener { [weak session] crash in
      UserDefaults.standard.set(try? JSONEncoder().encode(crash), forKey: key)
      session?.crashed(crash)
      if session?.crash == nil { told() }
    }
    self.listener = listener
    MXMetricManager.shared.add(listener)
  }

  static func told() { UserDefaults.standard.removeObject(forKey: key) }

  fileprivate nonisolated static var version: String {
    Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? ""
  }
}

/// iOS calls it on a thread of its own.
private nonisolated final class Listener: NSObject, MXMetricManagerSubscriber {
  private let heard: @MainActor @Sendable (Crash) -> Void

  init(_ heard: @escaping @MainActor @Sendable (Crash) -> Void) { self.heard = heard }

  func didReceive(_ payloads: [MXMetricPayload]) {}

  func didReceive(_ payloads: [MXDiagnosticPayload]) {
    let crashes = payloads.flatMap { payload in
      (payload.crashDiagnostics ?? []).compactMap {
        Crash(
          diagnostic: $0.jsonRepresentation(), at: payload.timeStampEnd, version: Crashes.version)
      }
    }
    // One is told of: the newest.
    guard let newest = crashes.max(by: { $0.at < $1.at }) else { return }
    let heard = heard
    Task { @MainActor in heard(newest) }
  }
}
