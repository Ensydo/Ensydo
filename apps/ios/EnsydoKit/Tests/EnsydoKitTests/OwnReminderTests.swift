import Foundation
import Testing

@testable import EnsydoKit

@MainActor struct OwnReminderTests {
  private let model = OwnReminder()
  private static let due =
    #"{"date": "2026-12-29", "time": "08:00", "days": 1, "word": "tomorrow"}"#

  private func ask(_ amount: Int) throws -> OwnReminder.Ask {
    var wheel = ReminderWheel()
    (wheel.amount, wheel.unit) = (amount, 60)
    let due = try JSONDecoder().decode(DateFact.self, from: Data(Self.due.utf8))
    return .init(due: due, wheel: wheel, set: [])
  }

  private func answer(_ amount: Int) throws -> OtherReminder {
    let json = """
      {"timed": true, "days": [], "units": [1, 60], "most": 48, "amount": \(amount),
      "minutes": \(amount * 60), "canAdd": true}
      """
    return try JSONDecoder().decode(OtherReminder.self, from: Data(json.utf8))
  }

  @Test func anAnswerHeldBackDoesntCountOnceTheWheelsMovedOn() async throws {
    let (three, two) = (try ask(3), try ask(2))
    let (late, right) = (try answer(3), try answer(2))
    let (held, release) = AsyncStream.makeStream(of: Void.self)
    let (began, begin) = AsyncStream.makeStream(of: Void.self)
    let first = Task {
      await model.run(three) { _ in
        begin.finish()
        for await _ in held {}
        return late
      }
    }
    for await _ in began {}
    model.wheel = two.wheel
    #expect(!model.canAdd(two))
    await model.run(two) { asked in
      #expect(asked == two)
      return right
    }
    #expect(model.canAdd(two))
    release.finish()
    await first.value
    #expect(model.answer == right)
    #expect(model.canAdd(two))
    #expect(!model.canAdd(three))
    #expect(model.wheel == two.wheel)
  }

  @Test func withoutAnAnswerNothingCanBeAdded() async throws {
    let two = try ask(2)
    await model.run(two) { _ in nil }
    #expect(model.answer == nil)
    #expect(!model.canAdd(two))
  }

  @Test func theAmountGoesNoFurtherThanItsUnit() async throws {
    let far = try ask(60)
    model.wheel = far.wheel
    let most = try answer(48)
    await model.run(far) { _ in most }
    #expect(model.wheel.amount == 48)
    // That's another question, and its answer isn't there yet.
    #expect(!model.canAdd(try ask(48)))
  }
}
