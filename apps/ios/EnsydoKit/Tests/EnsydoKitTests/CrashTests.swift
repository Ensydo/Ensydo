import Foundation
import Testing

@testable import EnsydoKit

// @feature:feedback.crash-report
@Suite struct CrashTests {
  private let at = Date(timeIntervalSince1970: 1_800_000_000)

  /// As MetricKit writes one: a tree, each frame in the one it called.
  private let told = #"""
    {"version":"1.0.0","callStackTree":{"callStackPerThread":true,"callStacks":[
      {"threadAttributed":false,"callStackRootFrames":[{"binaryName":"other","offsetIntoBinaryTextSegment":1}]},
      {"threadAttributed":true,"callStackRootFrames":[
        {"binaryUUID":"70B89F27-1634-3580-A695-57CDB41D7743","offsetIntoBinaryTextSegment":6699,
         "sampleCount":1,"binaryName":"Ensydo","address":4369248256,"subFrames":[
          {"offsetIntoBinaryTextSegment":16,"binaryName":"UIKitCore","address":7170766264}]}]}]},
     "diagnosticMetaData":{"appVersion":"0.2.0","exceptionType":6,"signal":5,"exceptionCode":1,
      "terminationReason":"Buy milk","osVersion":"iPhone OS 26.0"}}
    """#

  @Test func readsWhatIosTellsAndNoWordsOfAnyone() throws {
    let crash = try #require(Crash(diagnostic: Data(told.utf8), at: at, version: "0.3.0"))
    #expect(
      crash
        == Crash(
          name: "EXC_BREAKPOINT SIGTRAP", frames: ["at Ensydo +0x1a2b", "at UIKitCore +0x10"],
          at: 1_800_000_000_000, version: "0.2.0"))
    #expect(!crash.json.text.contains("milk"))
  }

  @Test func readsOneWithoutAStackAndNothingElse() throws {
    let bare = #"{"diagnosticMetaData":{"signal":99},"callStackTree":{"callStacks":[{"threadAttributed":true,"callStackRootFrames":[]}]}}"#
    #expect(
      Crash(diagnostic: Data(bare.utf8), at: at, version: "1")
        == Crash(name: "SIG 99", frames: [], at: 1_800_000_000_000, version: "1"))
    #expect(Crash(diagnostic: Data("{}".utf8), at: at, version: "1") == nil)
    #expect(Crash(diagnostic: Data("no".utf8), at: at, version: "1") == nil)
  }

  @Test func anEndlessRecursionIsToldWithoutItsStack() throws {
    let deep = 2_000
    let frame = #"{"binaryName":"Ensydo","subFrames":["#
    let json =
      #"{"callStackTree":{"callStacks":[{"callStackRootFrames":["#
      + String(repeating: frame, count: deep) + String(repeating: "]}", count: deep)
      + #"]}]},"diagnosticMetaData":{"signal":11}}"#
    let crash = try #require(Crash(diagnostic: Data(json.utf8), at: at, version: "1"))
    #expect(crash.name == "SIGSEGV")
  }

  @Test func isToldOfForADay() {
    let crash = Crash(name: "x", frames: [], at: 1_800_000_000_000, version: "1")
    #expect(crash.fresh(at.addingTimeInterval(86_399)))
    #expect(!crash.fresh(at.addingTimeInterval(86_401)))
  }

  @Test func theSettingsSayWhetherItAsksOrSends() {
    #expect(ReportPlan(local: true, ask: true, always: true) == .none)
    #expect(ReportPlan(local: false, ask: true, always: true) == .send)
    #expect(ReportPlan(local: false, ask: true, always: false) == .ask)
    #expect(ReportPlan(local: false, ask: false, always: false) == .none)
  }
}
