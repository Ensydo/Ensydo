import Foundation
import Testing

@testable import EnsydoKit

private let now = Date(timeIntervalSince1970: 1_798_000_000)
/// One where sync is paid for (`PLANS=1 server.sh`, apps/ios/README.md).
private let paid = ProcessInfo.processInfo.environment["ENSYDO_TEST_PLANS_SERVER"].flatMap {
  URL(string: $0)
}

private func notice(_ key: String, offer: Bool) -> JSON {
  [
    "key": .string(key), "message": ["message": "m"], "detail": ["message": "d"],
    "offer": .bool(offer),
  ]
}

// @feature:billing.plan-notices
@Test func everyProblemWithThePlanIsShownButOneOfferAtATime() throws {
  let plan = try #require(
    Plan([
      "notices": [
        notice("trial", offer: true), notice("failed", offer: false), notice("later", offer: true),
        notice("shared", offer: false),
      ]
    ]))
  #expect(plan.shown.map(\.key) == ["trial", "failed", "shared"])
  #expect(plan.page == nil)
}

@Test func whatIsNoPlanReadsAsNone() {
  #expect(Plan(nil) == nil)
  #expect(Plan(["page": [:]]) == nil)
}

// @feature:billing.trial
@MainActor @Test func theMadeUpPlansReadAsTheCoresDo() async throws {
  let s = Session(keys: MemoryKeys(), folder: .temporaryDirectory, clock: { now })
  s.samplePlan("trial")
  let trial = try #require(s.plan?.page?.trial)
  #expect(trial.left == 3 && trial.share == 0.786)
  #expect(trial.last.timeIntervalSince(trial.first) == 14 * 86_400)
  #expect(s.plan?.shown.first?.startsTrial == false)
  s.samplePlan("offer")
  #expect(s.plan?.shown.first?.startsTrial == true && s.plan?.page?.offer?.go.days == 14)
  s.samplePlan("paused")
  #expect(s.plan?.page?.offer == nil && s.plan?.page?.status.first?.message == "plan_paused")
  // Without a server there's no trial to start and no button left busy.
  s.startTrial(fromNotice: false)
  #expect(s.trialStart == .idle)
}

@MainActor @Suite(.enabled(if: paid != nil)) struct PaidSyncTests {
  private func wait(_ what: String, _ there: () -> Bool) async throws {
    for _ in 0..<600 where !there() { try await Task.sleep(for: .milliseconds(50)) }
    try #require(there(), Comment(rawValue: what))
  }

  // @feature:billing.trial
  // @feature:billing.plan
  @Test func aTrialStartedFromItsNoticeBringsSync() async throws {
    let server = try #require(paid)
    let folder = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: folder) }
    let s = Session(keys: MemoryKeys(), folder: folder)
    await s.start()
    let email = "plan-\(UUID().uuidString.lowercased())@example.com"
    #expect(
      await s.signUp(server: server, email: email, password: "correct horse battery") == .signedIn)
    s.keptRecoveryKey()
    s.readPlan()
    try await wait("the offer") { s.plan?.shown.first?.startsTrial == true }
    #expect(s.plan?.page?.offer != nil && s.plan?.page?.trial == nil)

    s.startTrial(fromNotice: true)
    #expect(s.trialStart == .starting)
    try await wait("the trial") { s.plan?.page?.trial != nil }
    #expect(s.trialStart == .idle)
    #expect(s.plan?.page?.offer == nil)
    #expect(s.plan?.shown.contains { $0.startsTrial } == false)
    #expect(await s.sync())
    #expect(s.problem == nil)
    // Until then it counts from when the button was pressed, a moment before the trial began.
    try await wait("its 14 days") { s.plan?.page?.trial?.left == 14 }
    s.close()
    #expect(s.plan == nil)
  }
}
