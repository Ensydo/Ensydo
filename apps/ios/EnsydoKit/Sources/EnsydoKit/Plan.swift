import Foundation

// Paid sync's plan, on a server that has one: what the core says of it after a sync. The app shows
// where the account stands and starts the free trial; it names no prices and no way to pay.

/// The plan as the app shows it now.
// @feature:billing.plan
public struct Plan: Hashable, Sendable, Decodable {
  /// One of the core's sentences by its name, with the day or the number of days in it.
  public struct Said: Hashable, Sendable, Decodable {
    public let message: String
    let date: Int64?
    public let days: Int?

    public var on: Date? { date.map(day) }
  }

  /// Said under a tab's name.
  // @feature:billing.plan-notices
  public struct Notice: Hashable, Sendable, Decodable, Identifiable {
    public let key: String
    public let message: Said
    public let detail: Said
    public let offer: Bool
    let action: String?

    public var id: String { key }
    /// Its button leads to the free trial.
    public var startsTrial: Bool { action == "trial" }
  }

  // @feature:billing.trial
  public struct Trial: Hashable, Sendable, Decodable {
    public let left: Int
    let since: Int64
    let until: Int64
    let progress: Double

    public var first: Date { day(since) }
    public var last: Date { day(until) }
    /// How far through it is, 0 to 1.
    public var share: Double { min(max(progress / 1000, 0), 1) }
  }

  public struct Offer: Hashable, Sendable, Decodable {
    public let go: Said
    public let note: Said
  }

  public struct Page: Hashable, Sendable, Decodable {
    public let status: [Said]
    public let desc: Said?
    public let trial: Trial?
    /// What happens when the trial ends.
    public let after: Said?
    public let offer: Offer?
  }

  public internal(set) var notices: [Notice]
  /// Nil: the server has no plans, and Settings leaves the page out.
  public let page: Page?
  /// How a start of the trial ended: `started`, `refused`, `failed`.
  let trial: String?
  /// The trial ended, and the server's copy of the user's lists goes then.
  let deletes: String?

  /// Every problem, but one offer at a time.
  public var shown: [Notice] {
    let offer = notices.first(where: \.offer)
    return notices.filter { !$0.offer || $0 == offer }
  }

  init?(_ view: JSON?) {
    guard let view, let read = try? JSONDecoder().decode(Self.self, from: Data(view.text.utf8))
    else { return nil }
    self = read
  }
}

private func day(_ ms: Int64) -> Date { Date(timeIntervalSince1970: Double(ms) / 1000) }

/// The free trial being started.
public enum TrialStart: Sendable { case idle, starting, failed }

extension Session {
  /// After a sync: the core asks the server when what it knows is old.
  func planSynced() { tellPlan("synced") }

  /// As the server has it now.
  func readPlan() { tellPlan("read") }

  // @feature:billing.plan-notices
  public func close(_ notice: Plan.Notice) {
    plan?.notices.removeAll { $0.key == notice.key }
    tellPlan("close", ["key": .string(notice.key)])
  }

  /// `banner`: its notice led there, not Settings.
  // @feature:billing.trial
  public func startTrial(fromNotice banner: Bool) {
    guard server != nil, trialStart != .starting else { return }
    trialStart = .starting
    tellPlan(
      "startTrial",
      [
        "entry": banner ? "banner" : "settings", "locale": .string(Locality.current.language),
      ])
  }

  /// The page opens: a start that failed before isn't told of again.
  public func openPlan() {
    if trialStart == .failed { trialStart = .idle }
    readPlan()
  }

  private func tellPlan(_ event: String, _ more: [String: JSON] = [:]) {
    if server == nil || server?.absoluteString.contains(":8081") == true {
      print("PROBE \(SyncPoll.clock()) tell \(event) server \(server?.absoluteString ?? "none")")
    }
    guard server != nil else { return }
    let all = more.merging(["feature": "plan", "event": .string(event), "now": now]) { $1 }
    let starts = event == "startTrial"
    Task {
      let end = await run(.object(all), call: "plan") { starts == ($0["view"]?["trial"] != nil) }
      // Not taken by the core: the button would stay busy.
      if starts, case .done(_, .some) = end, trialStart == .starting { trialStart = .failed }
    }
  }

  /// What the core says of the plan.
  func planned(_ call: JSON) {
    if server?.absoluteString.contains(":8081") == true {
      print("PROBE \(SyncPoll.clock()) planned \(call["view"]?.text ?? "none")")
    }
    guard server != nil, let told = Plan(call["view"]) else { return }
    plan = told
    if let end = told.trial {
      trialStart = end == "failed" ? .failed : .idle
      if end == "started" { Task { await sync() } }
    }
    if let day = told.deletes { holdFiles(before: day) }
  }

  /// The server's copy of the user's lists goes on `day`: until then the files this device lacks
  /// are fetched, so that a plan taken later brings them back from here (`filesAgain`). Once a
  /// start; what couldn't be had is tried again after an hour.
  private func holdFiles(before day: String) {
    guard filesHeld != day, !holding, clock() >= holdAgain else { return }
    holding = true
    let of = opened
    Task {
      let end = await files.run(
        UUID().uuidString.lowercased(),
        ["event": "backupFiles", "now": now, "fetch": true, "own": true])
      guard of == opened else { return }
      holding = false
      holdAgain = clock().addingTimeInterval(3600)
      if end["outcome"] == "backupFiles", end["missing"]?.int ?? 0 == 0 { filesHeld = day }
    }
  }

  /// After a sync: files the server lacks go up again from this device's copies. The core knows
  /// which, and usually has none.
  func filesAgain() {
    guard server != nil, !filesGoAgain else { return }
    filesGoAgain = true
    Task {
      _ = await files.run(UUID().uuidString.lowercased(), ["event": "restoreFiles", "now": now])
      filesGoAgain = false
    }
  }

  /// The one on show in a throwaway profile, for its pictures: `trial`, `offer` or `paused`.
  public func samplePlan(_ kind: String) {
    let now = Int64(clock().timeIntervalSince1970 * 1000)
    let day: Int64 = 86_400_000
    let samples: [String: JSON] = [
      "trial": [
        "notices": [
          [
            "key": "plan-trial-ends",
            "message": ["message": "notice_trial_ends", "date": .int(now + 3 * day)],
            "detail": ["message": "notice_trial_ends_play"], "offer": true,
          ]
        ],
        "page": [
          "status": [["message": "plan_free_until", "date": .int(now + 3 * day)]],
          "desc": ["message": "plan_trial_play"],
          "trial": [
            "left": 3, "since": .int(now - 11 * day), "until": .int(now + 3 * day), "progress": 786,
          ],
          "after": ["message": "plan_trial_after", "date": .int(now + 10 * day)],
        ],
      ],
      "offer": [
        "notices": [
          [
            "key": "plan-sync", "message": ["message": "notice_sync_offer"],
            "detail": ["message": "notice_sync_offer_detail", "days": 14], "offer": true,
            "action": "trial",
          ]
        ],
        "page": [
          "status": [["message": "plan_none"]], "desc": ["message": "plan_none_desc"],
          "offer": [
            "go": ["message": "sync_trial_go", "days": 14],
            "note": ["message": "sync_trial_note_play", "date": .int(now + 14 * day)],
          ],
        ],
      ],
      "paused": [
        "notices": [
          [
            "key": "plan-sync", "message": ["message": "notice_sync_paused"],
            "detail": ["message": "notice_trial_paused_play", "date": .int(now + 7 * day)],
            "offer": true,
          ]
        ],
        "page": [
          "status": [["message": "plan_paused"]], "desc": ["message": "plan_paused_desc"],
        ],
      ],
    ]
    plan = Plan(samples[kind])
  }
}
