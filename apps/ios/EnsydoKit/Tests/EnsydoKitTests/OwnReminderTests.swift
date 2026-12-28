import Foundation
import Testing

@testable import EnsydoKit

@MainActor struct OwnReminderTests {
  private let model = OwnReminder()
  private let due: DateFact

  init() throws {
    due = try JSONDecoder().decode(
      DateFact.self,
      from: Data(#"{"date": "2026-12-29", "time": "08:00", "days": 1, "word": "tomorrow"}"#.utf8))
  }

  private func hours(_ amount: Int) -> ReminderWheel {
    var wheel = ReminderWheel()
    (wheel.amount, wheel.unit) = (amount, 60)
    return wheel
  }

  private func answer(_ amount: Int) -> OtherReminder? {
    let json = """
      {"timed": true, "days": [], "units": [1, 60], "most": 48, "amount": \(amount),
      "minutes": \(amount * 60), "canAdd": true}
      """
    return try? JSONDecoder().decode(OtherReminder.self, from: Data(json.utf8))
  }

  private var canAdd: Bool { model.canAdd(before: due, set: []) }

  private func until(_ there: () -> Bool) async {
    for _ in 0..<2000 where !there() { try? await Task.sleep(for: .milliseconds(1)) }
  }

  @Test func theLastOfManyTurnsIsAnswered() async {
    var asked: [Int] = []
    let running = Task {
      await model.run(before: due, set: []) { ask in
        asked.append(ask.wheel.amount)
        // Turned on while the core is busy, and again right after.
        try? await Task.sleep(for: .milliseconds(2))
        return answer(ask.wheel.amount)
      }
    }
    defer { running.cancel() }
    await until { canAdd }
    for round in 0..<20 {
      for amount in (2...11).reversed() {
        model.wheel = hours(amount)
        // Back at two the last round's answer is still the right one.
        #expect(!canAdd || amount == 2)
        if (amount + round) % 3 == 0 { try? await Task.sleep(for: .milliseconds(1)) }
      }
      await until { canAdd }
      #expect(canAdd)
      #expect(model.answer?.minutes == 120)
    }
    // Not each number the wheels only passed.
    #expect(asked.count < 200)
  }

  @Test func anAnswerHeldBackDoesntCountOnceTheWheelsMovedOn() async {
    model.wheel = hours(3)
    let (held, release) = AsyncStream.makeStream(of: Void.self)
    let (began, begin) = AsyncStream.makeStream(of: Void.self)
    let running = Task {
      await model.run(before: due, set: []) { ask in
        if ask.wheel.amount == 3 {
          begin.finish()
          for await _ in held {}
        }
        return answer(ask.wheel.amount)
      }
    }
    defer { running.cancel() }
    for await _ in began {}
    model.wheel = hours(2)
    #expect(!canAdd)
    release.finish()
    await until { canAdd }
    #expect(canAdd)
    #expect(model.answer?.minutes == 120)
    #expect(model.wheel == hours(2))
  }

  @Test func withoutAnAnswerNothingCanBeAddedUntilTheNextTurnHasOne() async {
    var asked = 0
    let running = Task {
      await model.run(before: due, set: []) { ask in
        asked += 1
        return ask.wheel.amount == 2 ? nil : answer(ask.wheel.amount)
      }
    }
    defer { running.cancel() }
    await until { canAdd }
    let before = asked
    model.wheel = hours(2)
    await until { asked > before }
    #expect(!canAdd)
    model.wheel = hours(4)
    await until { canAdd }
    #expect(canAdd)
  }

  @Test func theAmountGoesNoFurtherThanItsUnit() async {
    model.wheel = hours(60)
    let running = Task {
      await model.run(before: due, set: []) { answer(min($0.wheel.amount, 48)) }
    }
    defer { running.cancel() }
    await until { canAdd }
    #expect(model.wheel.amount == 48)
    #expect(canAdd)
    // With another set already it's another question.
    #expect(!model.canAdd(before: due, set: [60]))
  }
}
