import Observation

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

  public var wheel = ReminderWheel()
  public private(set) var answer: OtherReminder?
  private var answered: Ask?
  @ObservationIgnored private var asking: Ask?

  public init() {}

  /// `asked` is handed over, never read from the wheels here: they may already stand elsewhere.
  public func run(_ asked: Ask, _ core: @MainActor (Ask) async -> OtherReminder?) async {
    asking = asked
    guard let other = await core(asked), asking == asked, !Task.isCancelled else { return }
    (answer, answered) = (other, asked)
    // Fewer of a longer unit: 48 hours at most, of 60 minutes.
    if wheel == asked.wheel, other.amount != wheel.amount { wheel.amount = other.amount }
  }

  public func canAdd(_ ask: Ask) -> Bool { answer?.canAdd == true && answered == ask }
}
