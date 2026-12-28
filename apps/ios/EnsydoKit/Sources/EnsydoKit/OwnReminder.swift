import Observation
import os

private let probe = Logger(subsystem: "probe", category: "wheels")

/// A reminder of one's own on its wheels: what the core says to where they stand. It can be added
/// only with the answer to exactly that, and an older answer never comes after a newer one.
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
    didSet { probe.notice("set \(self.wheel.amount) x \(self.wheel.unit)") }
  }
  public private(set) var answer: OtherReminder?
  private var answered: Ask?
  @ObservationIgnored private var asking: Ask?

  public init() {}

  /// `asked` is handed over, never read from the wheels here: they may already stand elsewhere.
  public func run(_ asked: Ask, _ core: @MainActor (Ask) async -> OtherReminder?) async {
    let what = "\(asked.wheel.amount) x \(asked.wheel.unit)"
    probe.notice("start \(what, privacy: .public), cancelled \(Task.isCancelled)")
    asking = asked
    let said = await core(asked)
    probe.notice(
      "back \(what, privacy: .public), none \(said == nil), newest \(self.asking == asked), cancelled \(Task.isCancelled)")
    guard let other = said, asking == asked, !Task.isCancelled else { return }
    (answer, answered) = (other, asked)
    // Fewer of a longer unit: 48 hours at most, of 60 minutes.
    if wheel == asked.wheel, other.amount != wheel.amount { wheel.amount = other.amount }
  }

  public func canAdd(_ ask: Ask) -> Bool {
    let can = answer?.canAdd == true && answered == ask
    probe.notice(
      "drawn \(ask.wheel.amount) x \(ask.wheel.unit), answered \(self.answered?.wheel.amount ?? 0) x \(self.answered?.wheel.unit ?? 0), core \(self.answer?.canAdd == true), can \(can)")
    return can
  }
}
