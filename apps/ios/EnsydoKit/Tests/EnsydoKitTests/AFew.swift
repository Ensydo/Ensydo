import Testing

/// Only a few of the tests that sign in run at once: the server checks two passwords at a time,
/// with 16 more in line, and answers any beyond that `too_many_attempts`.
struct AFew: SuiteTrait, TestTrait, TestScoping {
  private static let gate = Gate(places: 5)
  var isRecursive: Bool { true }

  func provideScope(
    for test: Test, testCase: Test.Case?, performing function: @Sendable () async throws -> Void
  ) async throws {
    // The suite itself holds no place: its tests would wait for it.
    guard testCase != nil else { return try await function() }
    await Self.gate.enter()
    do { try await function() } catch {
      await Self.gate.leave()
      throw error
    }
    await Self.gate.leave()
  }

  private actor Gate {
    private var free: Int
    private var line: [CheckedContinuation<Void, Never>] = []
    init(places: Int) { free = places }

    func enter() async {
      if free > 0 { free -= 1 } else { await withCheckedContinuation { line.append($0) } }
    }
    func leave() {
      if line.isEmpty { free += 1 } else { line.removeFirst().resume() }
    }
  }
}

extension Trait where Self == AFew {
  static var aFew: Self { Self() }
}
