import Observation
import os

private let probe = Logger(subsystem: "probe", category: "wheels")

/// A reminder of one's own on its wheels: what the core says to where they stand. It can be added
/// only with the answer to exactly that.
@MainActor @Observable
public final class OwnReminder {
  /// What the core is asked: the wheels, before what, with which set already.
  public struct Ask: Hashable, Sendable {
    public let due: DateFact
    public let wheel: ReminderWheel
    public let set: [Double]

    public init(due: DateFact, wheel: ReminderWheel, set: [Double]) {
      (self.due, self.wheel, self.set) = (due, wheel, set)
    }
  }

  public var wheel = ReminderWheel() {
    didSet {
      probe.notice("set \(self.wheel.amount) x \(self.wheel.unit)")
      if wheel != oldValue { turned?.yield() }
    }
  }
  public private(set) var answer: OtherReminder?
  private var answered: Ask?
  @ObservationIgnored private var turned: AsyncStream<Void>.Continuation?

  public init() {}

  /// Asks again until the answer is the one to where the wheels stand, and whenever they're turned,
  /// for as long as the page is there. A view's task for each turn isn't enough: turned past a few
  /// numbers at once, the last one's could be missing, and nothing could be added.
  public func run(
    before due: DateFact, set: [Double], _ core: @MainActor (Ask) async -> OtherReminder?
  ) async {
    let (turns, turned) = AsyncStream.makeStream(
      of: Void.self, bufferingPolicy: .bufferingNewest(1))
    self.turned = turned
    turned.yield()
    for await _ in turns {
      let ask = Ask(due: due, wheel: wheel, set: set)
      let what = "\(ask.wheel.amount) x \(ask.wheel.unit)"
      probe.notice("start \(what, privacy: .public), cancelled \(Task.isCancelled)")
      let said = await core(ask)
      probe.notice(
        "back \(what, privacy: .public), none \(said == nil), newest \(self.wheel == ask.wheel), cancelled \(Task.isCancelled)")
      guard let other = said else { continue }
      if Task.isCancelled { return }
      // Turned on meanwhile: that's the next question already.
      guard wheel == ask.wheel else { continue }
      (answer, answered) = (other, ask)
      // Fewer of a longer unit: 48 hours at most, of 60 minutes.
      if other.amount != wheel.amount { wheel.amount = other.amount }
    }
  }

  public func canAdd(before due: DateFact, set: [Double]) -> Bool {
    let can = answer?.canAdd == true && answered == Ask(due: due, wheel: wheel, set: set)
    probe.notice(
      "drawn \(self.wheel.amount) x \(self.wheel.unit), answered \(self.answered?.wheel.amount ?? 0) x \(self.answered?.wheel.unit ?? 0), core \(self.answer?.canAdd == true), can \(can)")
    return can
  }
}
