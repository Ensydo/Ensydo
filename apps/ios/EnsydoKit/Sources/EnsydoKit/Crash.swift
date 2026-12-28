import Foundation
import Observation

// After a crash: iOS tells of it at the next start (MetricKit), the app says so once, and asks
// whether its report may go, or sends it where that's switched on. The core builds the report and
// sends it, to the app's server and without the account.

/// A crash as iOS told of it: what kind it was, and where in which binary. No message: iOS's can
/// hold what was written.
// @feature:feedback.crash-report
public struct Crash: Codable, Hashable, Sendable {
  public let name: String
  /// `at Ensydo +0x1a2b`, the crash's own place first.
  public let frames: [String]
  /// When, in ms.
  public let at: Int64
  /// The app's version then.
  public let version: String

  public init(name: String, frames: [String], at: Int64, version: String) {
    (self.name, self.frames, self.at, self.version) = (name, frames, at, version)
  }

  /// `json`: an `MXCrashDiagnostic`'s own; nil if it isn't one.
  public init?(diagnostic json: Data, at: Date, version: String) {
    // Each part on its own: Foundation refuses JSON as deep as an endless recursion's stack, and
    // that crash is told of without its frames.
    let text = String(decoding: json, as: UTF8.self)
    func part(_ name: String) -> JSON? {
      RawJSON.field(text, name).flatMap { try? JSONDecoder().decode(JSON.self, from: Data($0.utf8)) }
    }
    guard let about = part("diagnosticMetaData"),
      about["exceptionType"] != nil || about["signal"] != nil
    else { return nil }
    let kinds = [
      about["exceptionType"]?.int.map { Self.exceptions[$0] ?? "EXC \($0)" },
      about["signal"]?.int.map { Self.signals[$0] ?? "SIG \($0)" },
    ]
    name = kinds.compactMap { $0 }.joined(separator: " ")
    let stacks = part("callStackTree")?["callStacks"]?.array ?? []
    let stack = stacks.first { $0["threadAttributed"]?.bool == true } ?? stacks.first
    frames = Self.frames(stack?["callStackRootFrames"]?.array?.first)
    self.at = Int64(at.timeIntervalSince1970 * 1000)
    self.version = about["appVersion"]?.string ?? version
  }

  /// Told of only while it's fresh: a day later nobody knows what it was.
  public func fresh(_ now: Date) -> Bool {
    now.timeIntervalSince1970 * 1000 - Double(at) < 86_400_000
  }

  /// A crash's tree has one frame in each other: the first is where it was, the next what called it.
  private static func frames(_ first: JSON?) -> [String] {
    var (all, next) = ([String](), first)
    while let frame = next, all.count < 30 {
      let binary = frame["binaryName"]?.string ?? "?"
      let place = frame["offsetIntoBinaryTextSegment"]?.int ?? 0
      all.append("at \(binary) +0x\(String(place, radix: 16))")
      next = frame["subFrames"]?.array?.first
    }
    return all
  }

  private static let exceptions: [Int64: String] = [
    1: "EXC_BAD_ACCESS", 2: "EXC_BAD_INSTRUCTION", 3: "EXC_ARITHMETIC", 5: "EXC_SOFTWARE",
    6: "EXC_BREAKPOINT", 10: "EXC_CRASH", 11: "EXC_RESOURCE", 12: "EXC_GUARD",
  ]
  private static let signals: [Int64: String] = [
    4: "SIGILL", 5: "SIGTRAP", 6: "SIGABRT", 8: "SIGFPE", 9: "SIGKILL", 10: "SIGBUS",
    11: "SIGSEGV", 13: "SIGPIPE", 15: "SIGTERM",
  ]

  var json: JSON {
    [
      "place": "app", "name": .string(name), "frames": .array(frames.map(JSON.string)),
      "at": .int(at),
    ]
  }
}

/// A crash's report as the core built it: exactly what's sent.
// @feature:feedback.crash-report
@MainActor @Observable public final class CrashReport: Identifiable {
  public enum State: Sendable { case asking, sending, sent, failed }

  public let crash: Crash
  public internal(set) var state = State.asking
  let report: JSON

  init(crash: Crash, report: JSON) { (self.crash, self.report) = (crash, report) }

  public var message: String { word("message") }
  public var place: String { "\(word("source")) · \(word("where"))" }
  public var screen: String { word("screen") }
  public var version: String { "\(word("version")) · \(word("platform"))" }
  /// As its number says it, in UTC.
  public var at: String {
    Date(timeIntervalSince1970: Double(report["at"]?.int ?? 0) / 1000)
      .formatted(Date.ISO8601FormatStyle(includingFractionalSeconds: true))
  }
  public var uptime: String { "\((report["uptime"]?.int ?? 0) / 1000) s" }
  public var stack: [String] { report["stack"]?.array?.compactMap(\.string) ?? [] }

  private func word(_ field: String) -> String {
    let said = report[field]?.string ?? ""
    return said.isEmpty ? "-" : said
  }
}

/// What a crash's report does.
enum ReportPlan {
  case none, ask, send

  init(local: Bool, ask: Bool, always: Bool) {
    self = local ? .none : always ? .send : ask ? .ask : .none
  }
}

extension Session {
  /// iOS told of a crash; it's said once nothing else is.
  public func crashed(_ told: Crash) { if told.fresh(clock()) { crash = told } }

  /// Says that it crashed, and offers its report or sends it, as the settings have it.
  // @feature:feedback.crash-report
  /// `sample`: offered without an account too, for a made-up one; none of it can go then.
  public func tellCrash(ask: Bool, always: Bool, sample: Bool = false) async {
    guard let told = crash, !saying else { return }
    if crashReport?.crash != told {
      crashReport = nil
      switch ReportPlan(local: server == nil && !sample, ask: ask, always: always) {
      case .none: break
      case .ask:
        if let report = await report(of: told, send: false)?["report"] {
          crashReport = CrashReport(crash: told, report: report)
        }
      case .send:
        // Once, also when what it says is said again.
        if sentCrash != told {
          sentCrash = told
          crashSent()
          Task { _ = await report(of: told, send: true) }
        }
      }
    }
    if crash == told, !saying { say(Undoable(kind: "crashed")) }
  }

  /// After a yes. Refused for good counts as sent; without an answer it can be tried again.
  public func send(_ asked: CrashReport) async {
    guard asked.state != .sending, asked.state != .sent else { return }
    asked.state = .sending
    let end = await report(of: asked.crash, send: true)
    asked.state = end?["sent"]?.bool == true ? .sent : .failed
  }

  private func report(of crash: Crash, send: Bool) async -> JSON? {
    // Without an account nothing goes.
    guard server != nil || !send else { return nil }
    let event: JSON = [
      "feature": "report", "event": "report", "now": now, "local": .bool(server == nil),
      "version": .string(crash.version), "crash": crash.json, "send": .bool(send),
    ]
    // Built and sent are two answers.
    let end = await run(event, call: "report") { ($0["sent"]?.present != nil) == send }
    guard case .done(let call, nil) = end else { return nil }
    return call
  }
}
