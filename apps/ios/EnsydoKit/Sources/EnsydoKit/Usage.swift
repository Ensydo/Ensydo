import Foundation

// Anonymous usage statistics, for a server that takes them. The core counts and sends them after a
// yes, under a random ID of this device and without the account.

extension Session {
  /// After a sync: the core counts today and sends what's unsent, or says that it's time to ask.
  func usageSynced() {
    guard server != nil else { return }
    Task { _ = await usage("synced") }
  }

  /// What this device chose; not asked yet is a no.
  func usageShared() async -> Bool { await usage("read") ?? false }

  /// Yes or no, from the question or the Settings switch; what's chosen afterwards.
  // @feature:onboarding.usage-stats-offer
  // @feature:settings.privacy-security
  @discardableResult public func shareUsage(_ yes: Bool) async -> Bool {
    if usageOffered {
      usageOffered = false
      undoable = Undoable(kind: yes ? "usageThanks" : "usageClosed")
    }
    // Not kept: what it still is, or the switch would say no while the counting goes on.
    if let now = await usage("choose", ["yes": .bool(yes)]) { return now }
    return await usageShared()
  }

  private func usage(_ event: String, _ more: [String: JSON] = [:]) async -> Bool? {
    let all = more.merging(["feature": "usage", "event": .string(event), "now": now]) { $1 }
    guard case .done(let call, nil) = await run(.object(all), call: "usage") else { return nil }
    return call["choice"]?.bool == true
  }
}
